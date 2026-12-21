import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { alignment, viewer } from '../fixtures/replies.mjs';
import { openState } from '../state.mjs';
import { createTelegram } from '../telegram.mjs';

const owner = 42, guest = 4_500_000_123, other = 8129;
const privateChat = id => ({ chat: { type: 'private', id }, from: { id, is_bot: false } });
const photo = file_id => ({ photo: [{ file_id, width: 320, height: 240 }] });

// Exercise Telegram serialization as well as the bot, keeping menus scoped by chat.
async function harness(t, { video = true, hold, render, repairs = 0, holdId = false, menuError = false } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'telegram-members-'));
  const config = { owner, dataDir, models: ['first', 'second'], video,
    quality: { minShortSide: 180, minFps: 24, repairs, timeoutMinutes: 5 } };
  const menus = new Map(), messages = [], actions = [], downloads = [], uploads = [], calls = [], unexpected = [];
  const selections = [];
  const gate = Promise.withResolvers();
  const api = createTelegram('123:test', { fetchImpl: async (url, init) => {
    const method = url.split('/').at(-1);
    const body = init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body);
    const ok = result => Response.json({ ok: true, result });
    switch (method) {
      case 'setMyCommands':
        if (menuError && body.scope.chat_id !== owner) return Response.json({ ok: false, error_code: 400 });
        menus.set(body.scope.chat_id, body.commands);
        return ok(true);
      case 'getMyCommands': return ok(menus.get(body.scope.chat_id) ?? []);
      case 'deleteMyCommands': menus.delete(body.scope.chat_id); return ok(true);
      case 'setChatMenuButton': return ok(true);
      case 'getChatMenuButton': return ok({ type: 'commands' });
      case 'sendMessage':
        messages.push(body);
        if (holdId && body.text.startsWith('ID Telegram')) await gate.promise;
        return ok({ message_id: messages.length });
      case 'sendVideo': uploads.push(body); return ok({ message_id: uploads.length });
      case 'sendChatAction': actions.push(body.chat_id); return ok(true);
      case 'getFile':
        downloads.push(body.file_id);
        return Response.json({ ok: false, error_code: 400 });
      default: unexpected.push(method); return Response.json({ ok: false });
    }
  } });
  async function agent(job) {
    if (job.mode === 'profile') {
      selections.push(job.text);
      return JSON.stringify({ profile: 'slice-of-life' });
    }
    calls.push(job);
    if (hold && job.text === hold) await gate.promise;
    if (job.mode === 'chat' || job.mode === 'story') return 'Answer ' + job.text;
    return render ? render(job) : 'VOICE_UNSUPPORTED';
  }
  let bot, controller, update = 0;
  async function stop() {
    controller.abort();
    await bot.idle();
  }
  async function boot() {
    if (bot) await stop();
    controller = new AbortController();
    bot = createBot({ api, agent, config, state: openState(dataDir), username: 'film_bot',
      signal: controller.signal, log() {}, fatal: assert.fail });
    await bot.start();
  }
  t.after(async () => {
    gate.resolve();
    if (bot) await stop();
    await rm(dataDir, { recursive: true, force: true });
    assert.deepEqual(unexpected, []);
  });
  await boot();
  return {
    calls, selections, actions, downloads, uploads, messages, boot, release: gate.resolve,
    idle: () => bot.idle(),
    menu: id => (menus.get(id) ?? []).map(item => item.command),
    texts: id => messages.filter(item => item.chat_id === id).map(item => item.text),
    send: (id, text, fields = {}, update_id = ++update) => bot.accept({
      update_id, message: { ...privateChat(id), text, ...fields },
    }),
    started: text => t.waitFor(() => assert.ok(calls.some(job => job.text === text)), { timeout: 5000 }),
  };
}

test('unknown users can learn their ID privately, but cannot start work or spoof an owner grant', async t => {
  const h = await harness(t);
  await h.send(guest, '/start');
  await h.idle();
  assert.ok(h.texts(guest).at(-1)?.includes(String(guest)));
  await h.send(guest, '/id');
  await h.idle();
  assert.equal(h.texts(guest).length, 2);
  assert.ok(h.texts(guest).at(-1)?.includes(String(guest)));
  const count = h.messages.length;
  for (const fields of [
    { chat: { type: 'group', id: owner } }, { chat: { type: 'private', id: guest } },
    { from: { id: guest, is_bot: false } }, { from: { id: owner, is_bot: true } },
    { via_bot: {} }, { forward_origin: {} }, { business_connection_id: 'business' },
  ]) await h.send(owner, '/adduser ' + guest, fields);
  await h.send(owner, '/adduser@another_bot ' + guest);
  await h.send(guest, '/adduser ' + guest);
  await h.send(guest, '/id', { chat: { type: 'group', id: -guest } });
  await h.send(guest, '/id', { forward_origin: {} });
  await h.send(guest, '/users');
  await h.send(guest, 'unknown message');
  await h.send(guest, '/story blocked');
  await h.send(guest, undefined, { ...photo('unknown'), caption: '/video secret' });
  await h.idle();
  assert.equal(h.messages.length, count);
  await h.send(owner, '/users');
  const before = h.texts(owner).at(-1);
  await h.send(owner, undefined, { ...photo('caption'), caption: '/adduser ' + guest });
  for (const arg of ['@name', '-' + guest, '0', '1e3', '9007199254740993', guest + ' admin', guest + ' chat extra']) {
    await h.send(owner, '/adduser ' + arg);
  }
  await h.send(owner, '/users');
  assert.equal(h.texts(owner).at(-1), before);
  await h.send(guest, 'still blocked');
  await h.idle();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.selections, []);
  assert.deepEqual(h.downloads, []);
});

test('slow public ID replies are bounded and do not block revocation', { timeout: 5000 }, async t => {
  const h = await harness(t, { holdId: true });
  await h.send(owner, '/adduser ' + guest);
  await h.send(other, '/start');
  for (let i = 0; i < 10; i++) await h.send(other + i, '/id');
  assert.equal(h.texts(other).length, 1);
  assert.equal(h.messages.filter(m => m.chat_id !== owner).length, 4);
  await h.send(owner, '/removeuser ' + guest);
  await h.send(guest, 'blocked');
  assert.deepEqual(h.menu(guest), []);
  h.release();
  await h.idle();
  assert.deepEqual(h.calls, []);
});

test('menu failures do not undo grants, reset roles or prevent a fresh session after rejoining', async t => {
  const h = await harness(t, { menuError: true });
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/model second');
  await h.send(guest, 'first session');
  await h.idle();
  await h.boot();
  await h.send(guest, '/video still allowed');
  await h.idle();
  assert.equal(h.calls.at(-1).mode, 'video');
  assert.equal(h.calls.at(-1).model, 'second');
  await h.send(owner, '/removeuser');
  await h.send(owner, String(guest), { reply_to_message: { message_id: h.messages.length } });
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/video no longer allowed');
  await h.send(guest, 'rejoined');
  await h.idle();
  assert.deepEqual(h.calls.map(j => j.text), ['first session', 'still allowed', 'rejoined']);
  assert.deepEqual(h.calls.at(-1).history, []);
  assert.equal(h.calls.at(-1).model, 'first');
});

test('only the owner can list, grant and revoke members; chat menus omit administrative commands', async t => {
  const h = await harness(t);
  await h.send(owner, '/adduser@film_bot ' + guest);
  await h.send(owner, '/adduser ' + other);
  await h.send(guest, '/start');
  assert.ok(h.menu(guest).includes('story'));
  assert.ok(h.menu(guest).includes('model'));
  assert.ok(!h.menu(guest).includes('video'));
  for (const name of ['users', 'adduser', 'removeuser']) {
    assert.ok(h.menu(owner).includes(name));
    assert.ok(!h.menu(guest).includes(name));
  }
  await h.send(guest, '/users');
  assert.ok(!h.texts(guest).join('\n').includes(String(other)));
  await h.send(guest, '/adduser ' + guest + ' video');
  await h.send(guest, '/video forbidden');
  await h.send(guest, '/removeuser ' + other);
  await h.send(owner, '/removeuser ' + owner);
  await h.send(owner, '/users');
  const list = h.texts(owner).at(-1);
  assert.ok(list.includes(String(guest)) && list.includes(String(other)));
  await h.send(other, 'still here');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['still here']);
});

test('membership, selected model and history survive restart without crossing chats', async t => {
  const h = await harness(t);
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/model second');
  await h.send(owner, 'private-owner');
  await h.send(guest, '/story private-guest');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.mode), ['chat', 'story']);
  await h.boot();
  for (const [id, text, model, prev] of [
    [guest, 'guest-next', 'second', 'private-guest'], [owner, 'owner-next', 'first', 'private-owner'],
  ]) {
    await h.send(id, text);
    await h.idle();
    const job = h.calls.at(-1);
    assert.equal(job.text, text);
    assert.equal(job.model, model);
    assert.deepEqual(job.history, [{ user: prev, assistant: 'Answer ' + prev }]);
    assert.equal(h.texts(id).at(-1), 'Answer ' + text);
  }
  await h.send(guest, '/new');
  await h.send(guest, 'fresh');
  await h.send(owner, 'continued');
  await h.idle();
  assert.deepEqual(h.calls.at(-2).history, []);
  assert.equal(h.calls.at(-1).history.length, 2);
  assert.doesNotMatch(h.texts(owner).join('\n'), /private-guest|guest-next/);
  assert.doesNotMatch(h.texts(guest).join('\n'), /private-owner|owner-next/);
});

test('identical job numbers are local to /queue, /cancel and /retry even with a shared chat worker', async t => {
  const h = await harness(t, { hold: 'owner-job' });
  await h.send(owner, '/adduser ' + guest);
  await h.send(owner, 'owner-job');
  await h.started('owner-job');
  await h.send(guest, 'guest-job');
  await h.send(guest, '/queue');
  await h.send(owner, '/queue');
  assert.match(h.texts(guest).at(-1), /#1 .*guest-job/);
  assert.doesNotMatch(h.texts(guest).at(-1), /owner-job/);
  assert.match(h.texts(owner).at(-1), /#1 .*owner-job/);
  assert.doesNotMatch(h.texts(owner).at(-1), /guest-job/);
  await h.send(guest, '/cancel 1');
  await h.send(owner, '/retry 1');
  await h.send(guest, '/retry 1');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].signal.aborted, false);
  h.release();
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['owner-job', 'guest-job']);
  assert.equal(h.texts(guest).at(-1), 'Answer guest-job');
});

test('revocation aborts running work, discards queued work and suppresses late replies across restarts', async t => {
  const h = await harness(t, { hold: 'running' });
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, 'running');
  await h.started('running');
  await h.send(guest, 'pending');
  const removed = h.send(owner, '/removeuser ' + guest);
  await t.waitFor(() => assert.ok(h.calls[0].signal.aborted));
  h.release();
  await removed;
  assert.deepEqual(h.menu(guest), []);
  await h.idle();
  await h.boot();
  await h.send(owner, '/adduser ' + guest, {}, 1); // Telegram replayed an old grant.
  await h.send(guest, 'blocked');
  await h.send(owner, 'unaffected');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['running', 'unaffected']);
  assert.ok(!h.messages.some(m => m.text === 'Answer running'));
});

test('video permission controls downloads, renders, retries and activity in the requesting chat', async t => {
  const h = await harness(t);
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/video denied');
  await h.send(guest, undefined, { ...photo('denied'), caption: '/video denied' });
  await h.idle();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.selections, []);
  assert.deepEqual(h.downloads, []);
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(guest, '/start');
  assert.ok(h.menu(guest).includes('video'));
  const count = h.texts(owner).length;
  await h.send(guest, '/video allowed');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['allowed']);
  assert.ok(h.actions.includes(guest) && !h.actions.includes(owner));
  await h.send(guest, '/video foreign', { reply_to_message: { ...privateChat(owner), ...photo('foreign') } });
  await h.send(guest, undefined, { ...photo('own'), caption: '/video mine' });
  await h.idle();
  assert.deepEqual(h.downloads, ['own']);
  assert.equal(h.texts(owner).length, count);
  await h.send(owner, '/adduser ' + guest + ' chat');
  await h.send(guest, '/retry 1');
  await h.send(guest, '/retry 2');
  await h.idle();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.downloads, ['own']);
});

test('a video grant cannot override the server-wide video switch', async t => {
  const h = await harness(t, { video: false });
  await h.send(owner, '/adduser ' + guest);
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(guest, '/video disabled');
  await h.send(guest, undefined, { ...photo('disabled'), caption: '/video disabled' });
  await h.send(guest, 'chat works');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['chat works']);
  assert.deepEqual(h.downloads, []);
});

test('downgrading during a render cancels active and queued films, blocks retries and keeps chat', async t => {
  const h = await harness(t, { hold: 'rendering' });
  await h.send(owner, '/adduser');
  assert.equal(h.messages.at(-1).reply_markup.force_reply, true);
  const reply_to_message = { message_id: h.messages.length };
  await h.send(owner, undefined, { ...photo('caption'), caption: guest + ' video', reply_to_message });
  assert.deepEqual(h.menu(guest), []);
  await h.send(owner, guest + ' video', { reply_to_message });
  await h.send(guest, '/video rendering');
  await h.started('rendering');
  await h.send(guest, undefined, { ...photo('queued'), caption: '/video waiting' });
  await h.send(guest, '/story retained');
  await h.started('retained');
  await h.send(owner, '/adduser ' + guest + ' chat');
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.calls[1].signal.aborted, false);
  assert.ok(!h.menu(guest).includes('video'));
  h.release();
  await h.idle();
  await h.boot();
  await h.send(guest, '/retry 1');
  await h.send(guest, '/retry 2');
  await h.send(guest, 'continue');
  await h.idle();
  assert.deepEqual(h.calls.map(job => job.text), ['rendering', 'retained', 'continue']);
  assert.deepEqual(h.calls.at(-1).history, [{ user: 'retained', assistant: 'Answer retained' }]);
  assert.deepEqual(h.downloads, []);
  assert.deepEqual(h.uploads, []);
});

const filmOptions = { timeout: 20000, skip: !['ffprobe', 'ffmpeg'].every(name =>
  /^\s*fd\s*$/m.test(spawnSync(name, ['-protocols'], { encoding: 'utf8' }).stdout)) ||
  !spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout?.includes('libx264 ') };

async function memberFilm(t, rejectedDrafts) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=1',
    '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  assert.equal(result.status, 0);
  const reviews = [];
  const h = await harness(t, { repairs: 1, async render(job) {
    if (job.mode === 'review') {
      reviews.push(job.phase);
      if (reviews.length <= rejectedDrafts) return JSON.stringify({
        ...JSON.parse(viewer()), verdict: 'repair', issues: ['Làm rõ chuyển động của vật.'],
      });
      return viewer();
    }
    if (job.mode === 'alignment') return alignment;
    await writeFile(join(job.jobDir, 'film.md'), job.text);
    await writeFile(join(job.jobDir, job.phase + '.mp4'), result.stdout);
    return 'Member film ready';
  } });
  await h.send(owner, '/adduser ' + guest + ' video');
  const count = h.texts(owner).length;
  await h.send(guest, '/video --silent personal');
  await h.idle();
  assert.deepEqual(h.texts(guest), []);
  assert.equal(h.texts(owner).length, count);
  return { h, reviews, expected: result.stdout };
}

test('a repaired film sends only the approved MP4 without a caption to the requesting member', filmOptions, async t => {
  const { h, reviews, expected } = await memberFilm(t, 1);
  assert.deepEqual(reviews, ['draft', 'draft', 'final']);
  assert.deepEqual(h.uploads.map(item => item.chat_id), [String(guest)]);
  assert.deepEqual(Buffer.from(await h.uploads[0].video.arrayBuffer()), expected);
  assert.ok(!Object.hasOwn(h.uploads[0], 'caption'));
});

test('exhausted quality checks send nothing and only the requesting member can query the failure', filmOptions, async t => {
  const { h, reviews } = await memberFilm(t, 2);
  assert.deepEqual(reviews, ['draft', 'draft']);
  assert.deepEqual(h.uploads, []);
  await h.send(guest, '/queue');
  const listing = h.texts(guest).at(-1);
  assert.match(listing, /#1 Video .*lỗi.*chưa đạt.*\/retry 1/);
  assert.doesNotMatch(listing, /film-|qa-|\.json|máy chủ|Làm rõ chuyển động/);
  await h.send(owner, '/queue');
  assert.doesNotMatch(h.texts(owner).at(-1), /#1 Video|chưa đạt|\/retry 1/);
});
