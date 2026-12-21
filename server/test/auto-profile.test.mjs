import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { openState } from '../state.mjs';

const owner = 42;
const choice = profile => JSON.stringify({ profile });

async function fixture(t, select, image) {
  const dataDir = await mkdtemp(join(tmpdir(), 'auto-profile-'));
  const config = { owner, dataDir, video: true, models: ['first', 'second'] };
  const selections = [], work = [], messages = [], menus = new Map();
  const api = {
    setMyCommands(id, items) { menus.set(id, items); },
    getMyCommands(id) { return menus.get(id); },
    setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
    sendMessage(id, text) { messages.push(text); return { message_id: messages.length }; },
    downloadImage() { return image; },
  };
  async function agent(job) {
    if (job.mode === 'profile') {
      selections.push(job);
      return select(job);
    }
    work.push(job);
    return job.mode === 'video' ? 'VOICE_UNSUPPORTED' : 'Answer ' + job.text;
  }
  let bot, controller, update = 0;
  async function stop() {
    controller.abort();
    await bot.idle();
  }
  async function boot() {
    if (bot) await stop();
    controller = new AbortController();
    bot = createBot({ config, api, agent, state: openState(dataDir), username: 'test_bot',
      signal: controller.signal, fatal: assert.fail, log() {} });
    await bot.start();
  }
  async function send(text, id = owner, fields = {}) {
    await bot.accept({ update_id: ++update, message: {
      chat: { type: 'private', id }, from: { id, is_bot: false }, text, ...fields,
    } });
  }
  t.after(async () => {
    await stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  await boot();
  return { selections, work, messages, send, boot, idle: () => bot.idle(),
    async run(...args) { await send(...args); await bot.idle(); } };
}

test('default selection uses only the requesting member’s model, brief and own context', async t => {
  const guest = 73;
  const h = await fixture(t, () => choice('editorial'));
  await h.run('private');
  await h.run('/story denied', guest);
  await h.run('/adduser ' + guest);
  await h.run('/model second', guest);
  await h.run('guest idea', guest);
  await h.run('/video forbidden', guest);
  await h.run('/story Viết tiếp về AI', guest);
  assert.equal(h.selections.length, 1);
  const [selection] = h.selections;
  assert.equal(selection.text, 'Viết tiếp về AI');
  assert.equal(selection.model, 'second');
  assert.deepEqual(selection.history, [{ user: 'guest idea', assistant: 'Answer guest idea' }]);
  assert.deepEqual(h.work.map(job => job.mode), ['chat', 'chat', 'story']);
  assert.equal(h.work.at(-1).profile, 'editorial');
});

test('the plan respects fixed styles, one-off choices and both resets', async t => {
  const h = await fixture(t, () => choice('paper-cutout'));
  for (const command of ['/profile cinematic', '/story manual', '/video --profile storytime special',
    '/video --profile auto once', '/story still manual', '/profile auto', '/story automatic',
    '/profile editorial', '/profile default', '/story reset']) await h.run(command);
  assert.deepEqual(h.selections.map(job => job.profile),
    ['cinematic', 'storytime', 'auto', 'cinematic', 'auto', 'auto']);
  assert.deepEqual(h.work.map(job => job.profile), [
    'cinematic', 'storytime', 'paper-cutout', 'cinematic', 'paper-cutout', 'paper-cutout',
  ]);
});

test('the resolved style survives a failed render, restart, change of preference and /retry', async t => {
  const h = await fixture(t, () => choice('storytime'));
  await h.run('/video Một chuyện hài');
  await h.boot();
  await h.run('/profile cinematic');
  await h.run('/queue');
  assert.match(h.messages.at(-1), /#1 .*storytime/);
  await h.run('/retry 1');
  assert.equal(h.selections.length, 1);
  assert.deepEqual(h.work.map(job => job.profile), ['storytime', 'storytime']);
});

test('a linked film sees the script and its selected style while queued and after restart', async t => {
  const gate = Promise.withResolvers();
  const h = await fixture(t, job => job.targetMode === 'story' ? gate.promise : 'invalid');
  const brief = '/video Dựng theo kịch bản trên';
  try {
    await h.send('/story bản tin');
    await h.send(brief);
  } finally {
    gate.resolve(choice('editorial'));
  }
  await h.idle();
  await h.boot();
  await h.run(brief);
  await h.run('/video Một đề tài khác');
  const [, queued, resumed, unrelated] = h.selections;
  for (const selection of [queued, resumed]) {
    assert.equal(selection.storyProfile, 'editorial');
    assert.deepEqual(selection.history, [{ user: 'bản tin', assistant: 'Answer bản tin' }]);
  }
  assert.equal(unrelated.storyProfile, undefined);
  assert.deepEqual(h.work.map(job => job.profile), ['editorial', 'editorial', 'editorial', 'slice-of-life']);
});

test('malformed and unknown choices fall back without changing the next request', async t => {
  const replies = ['invalid JSON', choice('constructor'), choice('auto'), choice('cinematic')];
  const h = await fixture(t, () => replies.shift());
  for (let n = 0; n < 4; n++) await h.run('/story script ' + n);
  assert.deepEqual(h.work.map(job => job.profile), ['slice-of-life', 'slice-of-life', 'slice-of-life', 'cinematic']);
});

test('cancellation during selection prevents a late decision from starting production', async t => {
  const gate = Promise.withResolvers();
  const h = await fixture(t, () => gate.promise);
  try {
    await h.send('/video cancel me');
    await t.waitFor(() => assert.equal(h.selections.length, 1), { timeout: 5000 });
    await h.send('/cancel 1');
    assert.equal(h.selections[0].signal.aborted, true);
  } finally {
    gate.resolve(choice('cinematic'));
  }
  await h.idle();
  assert.deepEqual(h.work, []);
});

test('a photo-only request reaches the selector after normalization', async t => {
  const png = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=96x64',
    '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', '-']);
  if (png.status !== 0) return t.skip('Requires FFmpeg with PNG support');
  let prepared;
  const h = await fixture(t, async job => {
    prepared = await readFile(join(job.jobDir, 'reference.png'));
    return choice('editorial');
  }, png.stdout);
  await h.run(undefined, owner, { caption: '/video', photo: [{ file_id: 'img123', width: 96, height: 64 }] });
  assert.equal(h.selections[0]?.hasImage, true);
  assert.ok(prepared?.length);
  assert.equal(h.work[0]?.profile, 'editorial');
});
