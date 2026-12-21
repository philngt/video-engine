import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { openState } from '../state.mjs';

const owner = 42, guest = 12345;
const ids = ['slice-of-life', 'editorial', 'storytime', 'paper-cutout', 'cinematic'];

async function fixture(t, image) {
  const dataDir = await mkdtemp(join(tmpdir(), 'visual-profiles-'));
  const config = { dataDir, owner, video: true, models: ['first', 'second'] };
  const calls = [], downloads = [], menus = new Map(), replies = new Map();
  const selections = [];
  const gate = Promise.withResolvers();
  let messageId = 0;
  const api = {
    setMyCommands(id, menu) { menus.set(id, menu); },
    getMyCommands(id) { return menus.get(id); },
    setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
    deleteMyCommands(id) { menus.delete(id); },
    sendMessage(id, text, signal, markup) {
      const message = { message_id: ++messageId, text, markup };
      replies.set(id, message);
      return message;
    },
    downloadImage(id) { downloads.push(id); return image; },
  };
  async function agent(job) {
    if (job.mode === 'profile') {
      selections.push(job.text);
      return JSON.stringify({ profile: 'storytime' });
    }
    calls.push(job);
    if (job.text === 'hold') await gate.promise;
    return job.mode === 'video' ? 'VOICE_UNSUPPORTED' : 'Done';
  }
  let bot, controller, offset = 0;
  async function stop() {
    controller.abort();
    await bot.idle();
  }
  async function boot() {
    if (bot) await stop();
    controller = new AbortController();
    bot = createBot({ config, api, agent, state: openState(dataDir), username: 'film_bot',
      signal: controller.signal, log() {}, fatal: assert.fail });
    await bot.start();
  }
  async function send(id, text, fields = {}) {
    replies.delete(id);
    await bot.accept({ update_id: ++offset, message: {
      chat: { type: 'private', id }, from: { id, is_bot: false }, text, ...fields,
    } });
    return replies.get(id);
  }
  t.after(async () => {
    gate.resolve();
    if (bot) await stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  await boot();
  return { send, calls, selections, downloads, boot, release: gate.resolve, idle: () => bot.idle(),
    menu: id => menus.get(id).map(c => c.command) };
}

test('only permitted users get the profile keyboard, including story-only members', async t => {
  const h = await fixture(t);
  assert.equal(await h.send(guest, '/profile'), undefined);
  assert.equal(await h.send(guest, '/profile cinematic'), undefined);
  await h.send(owner, '/adduser ' + guest);
  for (const id of [owner, guest]) {
    assert.ok(h.menu(id).includes('profile'));
    const { markup } = await h.send(id, '/profile@film_bot');
    const commands = markup.keyboard.flat().map(button => button.text ?? button);
    assert.deepEqual(commands.sort(), [...ids, 'auto', 'custom'].map(key => '/profile ' + key).sort());
  }
  assert.ok(!h.menu(guest).includes('video'));
  assert.match((await h.send(guest, '/status')).text, /\bauto\b/i);
  for (const key of ids) {
    await h.send(guest, '/profile ' + key);
    assert.ok((await h.send(guest, '/status')).text.includes(key));
    assert.ok((await h.send(guest, '/help')).text.includes(key));
  }
  for (const value of ['unknown', '__proto__', 'constructor', 'editorial other']) {
    await h.send(guest, '/profile ' + value);
    assert.match((await h.send(guest, '/status')).text, /cinematic/);
  }
  await h.send(guest, '/profile slice-of-life');
  await h.send(guest, '/story manual');
  await h.idle();
  await h.send(guest, '/profile default');
  await h.send(guest, '/video blocked');
  await h.send(guest, '/story allowed');
  await h.idle();
  assert.deepEqual(h.selections, ['manual', 'allowed']);
  assert.deepEqual(h.calls.map(job => [job.text, job.profile]), [
    ['manual', 'slice-of-life'], ['allowed', 'storytime'],
  ]);
});

test('profiles and models survive /new and restart independently, revocation clears only the guest', async t => {
  const h = await fixture(t);
  await h.send(owner, '/profile editorial');
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/model second');
  await h.send(guest, '/profile paper-cutout');
  await h.send(guest, '/new');
  await h.boot();
  await h.send(guest, '/story first session');
  await h.idle();
  await h.send(owner, '/removeuser ' + guest);
  await h.send(owner, '/adduser ' + guest);
  await h.send(guest, '/story fresh session');
  await h.idle();
  await h.send(owner, '/story owner');
  await h.idle();
  assert.deepEqual(h.calls.map(job => [job.text, job.model, job.profile]), [
    ['first session', 'second', 'paper-cutout'],
    ['fresh session', 'first', 'storytime'],
    ['owner', 'first', 'editorial'],
  ]);
  assert.deepEqual(h.selections, ['first session', 'fresh session', 'owner']);
  assert.ok(h.calls.every(job => job.history.length === 0));
});

test('queued stories, dependent videos and /retry keep the profile chosen at submission', async t => {
  const h = await fixture(t);
  await h.send(owner, 'hold');
  await h.send(owner, '/profile storytime');
  await h.send(owner, '/story draft');
  await h.send(owner, '/profile cinematic');
  await h.send(owner, '/video Dựng theo kịch bản trên');
  await h.send(owner, '/profile editorial');
  const queue = (await h.send(owner, '/queue')).text;
  assert.match(queue, /#2 .*storytime/);
  assert.match(queue, /#3 .*cinematic/);
  assert.doesNotMatch(queue, /slice-of-life|editorial/);
  h.release();
  await h.idle();
  await h.boot();
  await h.send(owner, '/retry 3');
  await h.idle();
  await h.send(owner, '/video next');
  await h.idle();
  assert.deepEqual(h.selections, ['draft', 'Dựng theo kịch bản trên', 'next']);
  assert.deepEqual(h.calls.slice(1).map(job => [job.mode, job.profile]), [
    ['story', 'storytime'], ['video', 'cinematic'], ['video', 'cinematic'], ['video', 'editorial'],
  ]);
});

test('a one-off profile works on the same line or a forced reply without changing the chat preference', async t => {
  const h = await fixture(t);
  await h.send(owner, '/profile editorial');
  await h.send(owner, '/story --profile unknown blocked');
  await h.send(owner, '/story --profile cinematic script');
  await h.idle();
  const prompt = await h.send(owner, '/video --profile storytime');
  assert.equal(prompt.markup.force_reply, true);
  await h.boot();
  await h.send(owner, 'brief', { reply_to_message: { message_id: prompt.message_id } });
  await h.idle();
  await h.send(owner, '/video next');
  await h.idle();
  assert.deepEqual(h.calls.map(job => [job.mode, job.text, job.profile]), [
    ['story', 'script', 'cinematic'], ['video', 'brief', 'storytime'], ['video', 'next', 'editorial'],
  ]);
});

test('photo caption /video keeps the member profile through image processing and retry', async t => {
  const png = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=96x64',
    '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', '-']);
  if (png.status !== 0) return t.skip('Requires FFmpeg with PNG support');
  const h = await fixture(t, png.stdout);
  await h.send(owner, '/adduser ' + guest + ' video');
  await h.send(guest, '/profile paper-cutout');
  await h.send(guest, undefined, { caption: '/video photo', photo: [{ file_id: 'img123', width: 96, height: 64 }] });
  await h.send(guest, '/profile default');
  await h.idle();
  await h.send(guest, '/retry 1');
  await h.idle();
  assert.deepEqual(h.downloads, ['img123', 'img123']);
  assert.deepEqual(h.calls.map(job => [job.text, job.profile, job.hasImage]), [
    ['photo', 'paper-cutout', true], ['photo', 'paper-cutout', true],
  ]);
});
