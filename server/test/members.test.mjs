import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { alignment, viewer } from '../fixtures/replies.mjs';
import { fallbackDirection } from '../profile.mjs';
import { openState } from '../state.mjs';
import { createTelegram } from '../telegram.mjs';

const owner = 42, guest = 4_500_000_123, other = 8129;
const privateChat = id => ({ chat: { type: 'private', id }, from: { id, is_bot: false } });
const photo = file_id => ({ photo: [{ file_id, width: 320, height: 240 }] });

// Exercise Telegram serialization as well as the bot, keeping menus scoped by chat.
async function harness(t, { video = true, hold, plan, render, repairs = 0, holdId = false, menuError = false } = {}) {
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
      return plan ? plan(job) : JSON.stringify({ profile: 'slice-of-life' });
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

function clip(hue) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=1,hue=h=' + hue,
    '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  assert.equal(result.status, 0);
  return result.stdout;
}

const motionIssue = 'Làm rõ chuyển động của vật.';
const endingIssue = 'Cảnh cuối thiếu kết quả hành động.';
const rejected = (response, issue) => JSON.stringify({ ...JSON.parse(response), verdict: 'repair', issues: [issue] });

async function renderClip(job, bytes) {
  if (!bytes) return 'VOICE_UNSUPPORTED'; // Fail the test promptly if the bot exceeds the scripted renders.
  await writeFile(join(job.jobDir, 'film.md'), job.text);
  await writeFile(join(job.jobDir, job.phase + '.mp4'), bytes);
  return 'Member film ready';
}

async function memberFilm(t, options) {
  const h = await harness(t, options);
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(guest, '/video --silent personal');
  return h;
}

async function assertDelivery(h, expected, earlierReplies = []) {
  assert.deepEqual(h.texts(guest), earlierReplies);
  assert.equal(h.texts(owner).length, 1);
  assert.deepEqual(h.uploads.map(item => item.chat_id), [String(guest)]);
  assert.deepEqual(Buffer.from(await h.uploads[0].video.arrayBuffer()), expected);
  assert.ok(!Object.hasOwn(h.uploads[0], 'caption'));
}

const railTopic = 'Lịch sử đường sắt';
const railDate = 'Lịch sử đường sắt năm khánh thành';
const archives = [
  { url: 'https://museum.example.org/railway', summary: 'Tư liệu trưng bày mô hình tuyến đường.' },
  { url: 'https://archive.example.org/opening', summary: 'Biên bản khánh thành ghi năm mở tuyến.' },
];

function archiveSearch(job) {
  const { question } = JSON.parse(job.text);
  return JSON.stringify([archives[question === railDate ? 1 : 0]]);
}

function assess(job, question = '') {
  const { records } = JSON.parse(job.text);
  return JSON.stringify({
    status: question ? 'more' : 'enough', question,
    assessment: question ? 'Cần đối chiếu năm mở tuyến.' : 'Đã đối chiếu hồ sơ công khai.',
    sources: records.map(({ id }) => ({ id, reliability: 'primary', reason: 'Hồ sơ lưu trữ gốc.' })),
  });
}

test('a story can request additional public evidence before writing and replies only with the script', async t => {
  const h = await harness(t, {
    plan: () => JSON.stringify({ ...fallbackDirection(), research: railTopic }),
    render(job) {
      if (job.mode === 'research') return archiveSearch(job);
      if (job.mode === 'sourceReview') {
        return assess(job, job.text.includes(archives[1].summary) ? '' : railDate);
      }
    },
  });
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/story ' + railTopic);
  await h.idle();
  assert.deepEqual(h.calls.map(c => c.mode), ['research', 'sourceReview', 'research', 'sourceReview', 'story']);
  const story = h.calls.at(-1);
  for (const { url, summary } of archives) {
    assert.ok(story.sources.includes(url));
    assert.ok(story.sources.includes(summary));
  }
  assert.deepEqual(h.texts(guest), ['Answer ' + railTopic]);
  assert.deepEqual(h.uploads, []);
});

test('factual QA triggers new research and a fresh reviewed film before the only delivery', filmOptions, async t => {
  const clips = [0, 45, 90].map(clip);
  let rendered = 0;
  const h = await harness(t, {
    repairs: 2,
    plan(job) {
      const profile = job.recovery ? 'cinematic' : 'editorial';
      return JSON.stringify({ ...fallbackDirection({ profile, text: job.text }),
        research: job.recovery ? railDate : railTopic });
    },
    render(job) {
      if (job.mode === 'research') return archiveSearch(job);
      if (job.mode === 'sourceReview') return assess(job);
      if (job.mode === 'review') return viewer();
      if (job.mode === 'alignment') {
        if (rendered !== 1) return alignment;
        return JSON.stringify({ ...JSON.parse(alignment), outcome: 'unclear', verdict: 'repair',
          issues: ['qa-private Chưa xác minh được năm mở tuyến.'], needsResearch: true });
      }
      return renderClip(job, clips[rendered++]);
    },
  });
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(guest, 'private-history API_KEY=private-token');
  await h.idle();
  const earlierReplies = h.texts(guest);
  await h.send(guest, '/video --silent ' + railTopic);
  await h.idle();

  const online = h.calls.filter(c => c.mode === 'research');
  assert.deepEqual(online.map(c => JSON.parse(c.text)),
    [railTopic, railDate].map(question => ({ urls: [], question })));
  assert.doesNotMatch(JSON.stringify(online), /private-history|API_KEY|private-token|qa-private|123:test|film-|khánh thành ghi/);
  for (const call of online) {
    assert.equal(call.history, undefined);
    assert.equal(call.recovery, undefined);
    assert.equal(call.jobDir, undefined);
  }
  const assessments = h.calls.filter(c => c.mode === 'sourceReview').map(c => JSON.parse(c.text));
  assert.deepEqual(assessments.map(a => a.factCheck), [false, true]);
  const renders = h.calls.filter(c => c.mode === 'video');
  assert.deepEqual(renders.map(c => [c.recovery?.round ?? 1, c.phase, c.resume]),
    [[1, 'draft', false], [2, 'draft', false], [2, 'final', true]]);
  assert.notEqual(renders[0].jobDir, renders[1].jobDir);
  assert.equal(renders[1].recovery.failures[0].needsResearch, true);
  const comparisons = h.calls.filter(c => c.mode === 'alignment');
  assert.equal(comparisons.length, renders.length);
  for (const [i, render] of renders.entries()) {
    assert.ok(render.sources.includes(archives[i ? 1 : 0].summary));
    assert.equal(comparisons[i].comparison.sources, render.sources);
  }
  const viewers = h.calls.filter(c => c.mode === 'review');
  assert.equal(viewers.length, 3);
  for (const { sheet, ...input } of viewers) {
    assert.ok(sheet.length > 0);
    assert.doesNotMatch(JSON.stringify(input), /example\.org|Tư liệu trưng bày|Biên bản khánh thành|qa-private|private-history/);
  }
  await assertDelivery(h, clips.at(-1), earlierReplies);
});

test('a repaired film sends only the approved MP4 without a caption to the requesting member', filmOptions, async t => {
  const clips = [0, 30, 60].map(clip);
  let rendered = 0;
  const h = await memberFilm(t, { repairs: 1, render(job) {
    if (job.mode === 'review') return rendered === 1 ? rejected(viewer(), motionIssue) : viewer();
    if (job.mode === 'alignment') return alignment;
    return renderClip(job, clips[rendered++]);
  } });
  await h.idle();
  assert.deepEqual(h.calls.filter(c => c.mode === 'review').map(c => c.phase), ['draft', 'draft', 'final']);
  assert.equal(h.selections.length, 1);
  await assertDelivery(h, clips.at(-1));
});

test('draft and final failures trigger fresh plans for the same job until a verified video is sent', filmOptions, async t => {
  const clips = [0, 30, 60, 90, 120, 150, 180].map(clip);
  const profiles = ['slice-of-life', 'cinematic', 'paper-cutout'];
  const plans = [];
  let rendered = 0;
  const h = await memberFilm(t, {
    repairs: 1,
    plan(job) {
      const profile = profiles[plans.length];
      plans.push(structuredClone(job.recovery));
      return JSON.stringify(fallbackDirection({ profile, text: job.text }));
    },
    render(job) {
      if (job.mode === 'review') return rendered <= 2 ? rejected(viewer(), motionIssue) : viewer();
      if (job.mode === 'alignment') {
        return [4, 5].includes(rendered) ? rejected(alignment, endingIssue) : alignment;
      }
      return renderClip(job, clips[rendered++]);
    },
  });
  await h.idle();
  const renders = h.calls.filter(c => c.mode === 'video');
  assert.deepEqual(renders.map(c => [c.recovery?.round ?? 1, c.phase, c.resume]), [
    [1, 'draft', false], [1, 'draft', true],
    [2, 'draft', false], [2, 'final', true], [2, 'final', true],
    [3, 'draft', false], [3, 'final', true],
  ]);
  assert.equal(new Set(renders.map(c => c.jobDir)).size, 3);
  assert.deepEqual(renders.filter(c => !c.resume).map(c => c.profile), profiles);
  assert.deepEqual(h.selections, Array(3).fill('--silent personal'));
  assert.deepEqual(plans.map(p => p?.round), [undefined, 2, 3]);
  assert.ok(plans[1].failures[0].issues.includes(motionIssue));
  assert.ok(plans[2].failures[1].issues.includes(endingIssue));
  assert.deepEqual(plans[2].failures.map(f => [f.phase, f.strategy.profile]), [
    ['draft', profiles[0]], ['final', profiles[1]],
  ]);
  assert.ok(h.calls.filter(c => c.mode === 'review').every(c => !c.recovery));
  assert.deepEqual(h.calls.slice(-2).map(c => [c.mode, c.phase]), [['review', 'final'], ['alignment', 'final']]);
  await assertDelivery(h, clips.at(-1));
  await h.send(guest, '/queue');
  assert.match(h.texts(guest)[0], /#1 Video .*xong/);
  assert.doesNotMatch(h.texts(guest)[0], /#2 Video|\/retry 1|film-|qa-|Làm rõ chuyển động|Cảnh cuối thiếu/);
});

test('the requesting member can inspect and cancel the same job during an automatic replan', filmOptions, async t => {
  const first = clip(0);
  let planning;
  const h = await memberFilm(t, {
    plan(job) {
      if (!job.recovery) return JSON.stringify({ profile: 'slice-of-life' });
      planning = job;
      return new Promise(resolve => job.signal.addEventListener('abort', () => resolve('late'), { once: true }));
    },
    render(job) {
      if (job.mode === 'review') return rejected(viewer(), motionIssue);
      return renderClip(job, first);
    },
  });
  await t.waitFor(() => assert.equal(planning?.recovery.round, 2), { timeout: 10000 });
  assert.deepEqual(h.texts(guest), []);
  assert.deepEqual(h.uploads, []);
  await h.send(guest, '/queue');
  const listing = h.texts(guest).at(-1);
  assert.match(listing, /#1 Video .*phương án 2/);
  assert.doesNotMatch(listing, /film-|qa-|\.json|máy chủ|Làm rõ chuyển động|\/retry 1/);
  await h.send(owner, '/queue');
  assert.doesNotMatch(h.texts(owner).at(-1), /#1 Video|personal|Làm rõ chuyển động/);
  await h.send(guest, '/cancel 1');
  await h.idle();
  assert.ok(planning.signal.aborted);
  await h.boot();
  await h.idle();
  assert.deepEqual(h.texts(guest), [listing, 'Đã hủy #1.']);
  assert.equal(h.selections.length, 2);
  assert.deepEqual(h.calls.map(c => c.mode), ['video', 'review']);
  assert.deepEqual(h.uploads, []);
});
