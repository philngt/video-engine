import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viewer, alignment } from '../fixtures/replies.mjs';
import { createBot } from '../bot.mjs';
import { openState } from '../state.mjs';

const ids = jobs => jobs.map(job => job.id);

test('existing v2 data starts owner-only and malformed membership fails closed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'membership-upgrade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const prior = { version: 2, offset: 24, selectedModel: 'previous', nextId: 7,
    queues: { chat: [], video: [] }, running: [], history: [{ id: 6, user: 'a', assistant: 'b' }], recent: [] };
  const path = join(dir, 'session.json');
  await writeFile(path, JSON.stringify(prior));
  assert.deepEqual(openState(dir).data, { ...prior, members: {} });
  const member = { ...prior, access: 'chat' };
  for (const members of [null, [], { '0': member }, { '1': { ...member, access: 'admin' } },
    { '4503599627370496': member }, { '001': member }, { '7': { access: 'video' } }]) {
    await writeFile(path, JSON.stringify({ ...prior, members }));
    assert.throws(() => openState(dir), /Unknown state format/);
  }
});

test('upgrading v1 splits the old FIFO without losing its cursor, model, image ID or conversation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'queue-upgrade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const prior = { version: 1, updatedAt: Date.now(), offset: 55, selectedModel: 'next',
    current: 'video', history: [{ user: 'hello', assistant: 'world' }], queue: [
      { mode: 'video', text: 'A', model: 'first', fileId: 'photo' },
      { mode: 'story', text: 'B', model: 'second' },
      { mode: 'video', text: 'C', model: 'first' },
      { mode: 'chat', text: 'D', model: 'second' },
    ] };
  await writeFile(join(dir, 'session.json'), JSON.stringify(prior));
  const state = openState(dir);
  assert.equal(state.data.offset, prior.offset);
  assert.equal(state.data.selectedModel, prior.selectedModel);
  assert.equal(state.data.interruptedLegacy, prior.current);
  assert.deepEqual(state.data.history, prior.history);
  assert.deepEqual(state.data.running, []);
  assert.deepEqual(ids(state.data.queues.video), [1, 3]);
  assert.deepEqual(ids(state.data.queues.chat), [2, 4]);
  assert.deepEqual(state.data.queues.video[0], { ...prior.queue[0], id: 1 });
  assert.equal(state.data.nextId, 5);
  state.save();
  assert.deepEqual(openState(dir).data, state.data);
});

// Hold each agent independently. No sleeps, model calls, uploads or video encoding.
async function harness(t, limits = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'queue-bot-'));
  const config = { dataDir, owner: 42, models: ['first', 'second'], video: true, ...limits };
  const calls = [], messages = [], instances = [];
  let update = 0, menu;
  const api = {
    setMyCommands(_, items) { menu = items; },
    getMyCommands() { return menu; },
    setChatMenuButton() {},
    getChatMenuButton() { return { type: 'commands' }; },
    sendMessage(_, text) { messages.push(text); return { message_id: messages.length }; },
  };
  t.after(async () => {
    for (const instance of instances) await instance.stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  function agent({ mode, text, model, signal, history }) {
    if (mode === 'profile') return JSON.stringify({ profile: 'slice-of-life' });
    const gate = Promise.withResolvers();
    const saved = openState(dataDir).data.running.find(job => job.text === text);
    calls.push({ text, model, signal, history, saved, finish: gate.resolve });
    if (signal.aborted) gate.resolve();
    else signal.addEventListener('abort', () => gate.resolve(), { once: true });
    return gate.promise.then(() => mode === 'video' ? 'VOICE_UNSUPPORTED' : 'Done ' + text);
  }
  async function boot() {
    const state = openState(dataDir);
    const controller = new AbortController();
    const bot = createBot({ api, agent, config, state, username: 'test_bot',
      signal: controller.signal, log() {}, fatal: assert.fail });
    const instance = {
      ...bot, data: state.data,
      async stop() { controller.abort(); await bot.idle(); },
      async send(text, update_id = ++update) {
        await bot.accept({ update_id, message: { text, chat: { type: 'private', id: 42 },
          from: { id: 42, is_bot: false } } });
      },
    };
    instances.push(instance);
    await bot.start();
    return instance;
  }
  async function started(text, occurrence = 1) {
    const find = () => calls.filter(call => call.text === text)[occurrence - 1];
    await t.waitFor(() => assert.ok(find(), 'Agent never received ' + text), { timeout: 5000 });
    const call = find();
    assert.ok(call.saved, 'The job must be on disk before the agent starts');
    return call;
  }
  return { boot, started, calls, messages, dataDir };
}

test('legacy startup stays silent for interrupted videos and still reports interrupted stories', async t => {
  for (const current of ['video', 'story']) {
    const { dataDir, boot, messages } = await harness(t);
    await writeFile(join(dataDir, 'session.json'), JSON.stringify({
      version: 1, offset: 55, current, history: [], queue: [],
    }));
    const bot = await boot();
    if (current === 'video') assert.deepEqual(messages, []);
    else assert.match(messages[0], /gián đoạn/);
    await bot.stop();
    await boot();
    assert.equal(messages.length, current === 'video' ? 0 : 1);
  }
});

test('interrupted video recovery is persisted even when no jobs or notices remain', async t => {
  const { boot, started, messages, dataDir } = await harness(t);
  const bot = await boot();
  await bot.send('/video interrupted');
  await started('interrupted');
  await bot.stop();
  const next = await boot();
  assert.deepEqual(messages, []);
  const { running, recent } = openState(dataDir).data;
  assert.deepEqual(running, []);
  assert.equal(recent[0].status, 'interrupted');
  await next.send('/queue');
  assert.match(messages[0], /#1 Video .*gián đoạn.*\/retry 1/);
});

test('two busy video workers leave a serial chat/story lane available; each backlog has its own limit', async t => {
  const { boot, started, calls, messages } = await harness(t, {
    videoWorkers: 2, videoQueueLimit: 2, chatQueueLimit: 1,
  });
  const bot = await boot();
  await bot.send('/video alpha');
  const alpha = await started('alpha');
  await bot.send('/video beta');
  const beta = await started('beta');
  await bot.send('/video gamma');
  await bot.send('/video delta');
  assert.deepEqual(messages, []);
  await bot.send('/video overflow');
  assert.match(messages.at(-1), /đầy/);
  await bot.send('question');
  const chat = await started('question');
  await bot.send('/story script');
  await bot.send('overflow');
  assert.deepEqual(ids(bot.data.queues.video), [3, 4]);
  assert.deepEqual(bot.data.queues.chat.map(job => job.text), ['script']);
  assert.equal(calls.length, 3);
  await bot.send('/queue');
  const listing = messages.at(-1);
  for (const job of [...bot.data.running, ...bot.data.queues.chat, ...bot.data.queues.video]) {
    assert.match(listing, new RegExp('#' + job.id + '\\b'));
  }
  chat.finish();
  const story = await started('script');
  assert.equal(story.history.at(-1).user, 'question');
  await bot.send('/cancel ' + beta.saved.id);
  const gamma = await started('gamma');
  assert.equal(beta.signal.aborted, true);
  assert.deepEqual(gamma.history, [], 'Later chat must not change a queued film');
  assert.equal(story.signal.aborted, false);
  story.finish();
  assert.deepEqual(ids(bot.data.queues.video), [4]);
  gamma.finish();
  const delta = await started('delta');
  assert.equal(alpha.signal.aborted, false);
  delta.finish();
  alpha.finish();
  await bot.idle();
  assert.deepEqual(calls.map(c => c.text), ['alpha', 'beta', 'question', 'script', 'gamma', 'delta']);
});

test('targeted cancel covers waiting and active jobs; invalid IDs never cancel everything', async t => {
  const { boot, started, calls } = await harness(t);
  const bot = await boot();
  for (const name of ['A', 'B', 'C']) await bot.send('/video ' + name);
  const a = await started('A');
  for (const arg of ['1 extra', '0', '-1', '1x', 'unknown', '999']) await bot.send('/cancel ' + arg);
  assert.equal(a.signal.aborted, false);
  assert.deepEqual(ids(bot.data.queues.video), [2, 3]);
  await bot.send('/cancel 2');
  assert.deepEqual(ids(bot.data.queues.video), [3]);
  await bot.send('/cancel #1');
  const c = await started('C');
  assert.equal(a.signal.aborted, true);
  assert.deepEqual(calls.map(call => call.text), ['A', 'C']);
  await bot.send('/retry 2');
  assert.deepEqual(bot.data.queues.video.map(job => job.text), ['B']);
  await bot.send('chat');
  const chat = await started('chat');
  await bot.send('/cancel');
  await bot.idle();
  assert.ok(c.signal.aborted && chat.signal.aborted);
  assert.deepEqual(bot.data.queues, { chat: [], video: [] });
  assert.deepEqual(calls.map(call => call.text), ['A', 'C', 'chat']);
});

test('a video referring to an unfinished story waits for it, then receives the completed script', async t => {
  const { boot, started, messages } = await harness(t);
  const bot = await boot();
  await bot.send('/story Mèo con');
  const story = await started('Mèo con');
  await bot.send('/video Dựng theo kịch bản trên');
  assert.deepEqual(ids(bot.data.queues.video), [2]);
  assert.deepEqual(messages, []);
  story.finish();
  const video = await started('Dựng theo kịch bản trên');
  assert.deepEqual(video.history, [{ user: 'Mèo con', assistant: 'Done Mèo con' }]);
  video.finish();
  await bot.idle();
  assert.deepEqual(messages, ['Done Mèo con']);
});

test('failed video and retry stay silent while /queue retains the reason across restart', async t => {
  const { boot, started, messages } = await harness(t);
  const bot = await boot();
  await bot.send('/video original');
  (await started('original')).finish();
  await bot.idle();
  await bot.stop();
  const next = await boot();
  assert.deepEqual(messages, []);
  await next.send('/queue');
  assert.match(messages[0], /#1 Video .*lỗi.*(?:giọng|ngôn ngữ).*\/retry 1/i);
  assert.doesNotMatch(messages[0], /film-|qa-\*|\.json/);
  await next.send('/retry 1');
  (await started('original', 2)).finish();
  await next.idle();
  assert.equal(messages.length, 1);
  await next.send('/queue');
  assert.match(messages[1], /#2 Video .*lỗi.*\/retry 2/);
});

test('retry preserves the failed job model and brief; live, successful and already retried jobs cannot duplicate', async t => {
  const { boot, started, calls, messages } = await harness(t);
  const bot = await boot();
  await bot.send('/video original');
  const original = await started('original');
  await bot.send('/retry 1');
  assert.deepEqual(bot.data.queues.video, []);
  original.finish();
  await bot.idle();
  await bot.send('/queue');
  assert.match(messages.at(-1), /\/retry 1\b/);
  await bot.send('/model second');
  await bot.send('/retry 1');
  const retry = await started('original', 2);
  assert.equal(retry.model, 'first');
  assert.equal(retry.saved.id, 2);
  await bot.send('/retry 1');
  await bot.send('/retry 2');
  assert.deepEqual(bot.data.queues.video, []);
  retry.finish();
  await bot.idle();
  await bot.send('complete');
  const chat = await started('complete');
  assert.equal(chat.model, 'second');
  chat.finish();
  await bot.idle();
  await bot.send('/retry ' + chat.saved.id);
  assert.deepEqual(bot.data.running, []);
  assert.equal(calls.length, 3);
});

test('restart resumes only pending video jobs; interruption needs explicit retry and /new forgets it', async t => {
  const { boot, started, calls, messages } = await harness(t);
  const bot = await boot();
  await bot.send('/video interrupted');
  const first = await started('interrupted');
  await bot.send('/video pending');
  await bot.stop();
  assert.ok(first.signal.aborted);
  const next = await boot();
  const pending = await started('pending');
  assert.equal(pending.saved.id, 2);
  await next.send('/video duplicate', 2);
  assert.deepEqual(next.data.queues.video, []);
  await next.send('/retry 1');
  assert.deepEqual(ids(next.data.queues.video), [3]);
  pending.finish();
  const retried = await started('interrupted', 2);
  assert.equal(retried.saved.id, 3);
  assert.deepEqual(messages, []);
  await next.send('/new');
  await next.idle();
  assert.ok(retried.signal.aborted);
  assert.deepEqual(next.data.recent, []);
  assert.deepEqual(next.data.history, []);
  await next.send('/retry 1');
  assert.deepEqual(next.data.running, []);
  assert.deepEqual(calls.map(c => c.text), ['interrupted', 'pending', 'interrupted']);
});

test('v1 pending films referring to a script keep their dependency through migration', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'queue-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const video = { mode: 'video', text: 'Dựng theo kịch bản trên', model: 'first' };
  const prior = { version: 1, offset: 7, current: 'story', history: [], queue: [
    video, { mode: 'story', text: 'Kịch bản mới', model: 'second' }, video,
  ] };
  await writeFile(join(dir, 'session.json'), JSON.stringify(prior));
  const { data } = openState(dir);
  assert.ok(data.queues.video[0].missingStory);
  assert.equal(data.queues.video[1].waitFor, 2);
});

test('a missing story cannot silently become an unrelated video on retry', async t => {
  const { boot, started, calls, messages } = await harness(t);
  const bot = await boot();
  await bot.send('/story Phim');
  await started('Phim');
  await bot.send('/video Dựng theo kịch bản trên');
  await bot.send('/video Tác vụ độc lập');
  const video = await started('Tác vụ độc lập');
  await bot.send('/cancel 1');
  video.finish();
  await bot.idle();
  await bot.send('/retry 2');
  assert.match(messages.at(-1), /\/story/);
  assert.equal(calls.length, 2);
  await bot.send('/retry 1');
  const replacement = await started('Phim', 2);
  await bot.send('/retry 2');
  assert.equal(bot.data.queues.video[0].waitFor, replacement.saved.id);
  replacement.finish();
  const rendered = await started('Dựng theo kịch bản trên');
  assert.equal(rendered.history.at(-1).assistant, 'Done Phim');
  rendered.finish();
  await bot.idle();
});

test('a full queue does not consume an ID, a retry right or the original job', async t => {
  const { boot, started, messages } = await harness(t, {videoQueueLimit: 1});
  const bot = await boot();
  await bot.send('/video A');
  (await started('A')).finish();
  await bot.idle();
  await bot.send('/video B');
  const busy = await started('B');
  await bot.send('/video C');
  await bot.send('/retry 1');
  assert.match(messages.at(-1), /đầy/);
  assert.equal(bot.data.nextId, 4);
  await bot.send('/cancel 3');
  await bot.send('/retry 1');
  assert.deepEqual(ids(bot.data.queues.video), [4]);
  assert.equal(busy.signal.aborted, false);
  await bot.send('/cancel');
  await bot.idle();
});

test('a later film can finish before an earlier review without mixing up bytes, IDs or history',
  { timeout: 20000 }, async t => {
    const { spawnSync } = await import('node:child_process');
    const { readFile } = await import('node:fs/promises');
    if (!['ffprobe', 'ffmpeg'].every(name =>
      /^\s*fd\s*$/m.test(spawnSync(name, ['-protocols'], {encoding: 'utf8'}).stdout)) ||
      !spawnSync('ffmpeg', ['-encoders'], {encoding: 'utf8'}).stdout?.includes('libx264 ')) {
      return t.skip('Requires libx264 and FFmpeg/FFprobe fd support');
    }
    const dir = await mkdtemp(join(tmpdir(), 'parallel-films-'));
    const controller = new AbortController();
    const gate = Promise.withResolvers();
    const uploads = [], notices = [], actions = [], folders = new Set();
    const state = openState(dir);
    let menu;
    const api = {
      setMyCommands(_, items) { menu = items; },
      getMyCommands() { return menu; },
      setChatMenuButton() {},
      getChatMenuButton() { return { type: 'commands' }; },
      sendChatAction(_, action) { actions.push(action); },
      sendMessage(_, text) { notices.push(text); },
      async sendVideo(_, clip, signal, caption) {
        signal.throwIfAborted();
        uploads.push([caption, Buffer.from(await clip.arrayBuffer())]);
      },
    };
    const movies = new Map();
    for (const size of ['320x180', '180x320']) {
      const path = join(dir, size + '.mp4');
      const result = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=s=' + size + ':r=24:d=1',
        '-threads','1','-c:v','libx264','-preset','ultrafast',path]);
      assert.equal(result.status, 0);
      movies.set('--silent ' + size, await readFile(path));
    }
    const bot = createBot({
      config: { owner: 42, dataDir: dir, video: true, videoWorkers: 2,
        quality: { minShortSide: 180, minFps: 24, repairs: 0, timeoutMinutes: 5 } },
      api, state, signal: controller.signal, fatal: assert.fail,
      agent: async job => {
        if (job.mode === 'profile') return JSON.stringify({ profile: 'slice-of-life' });
        if (job.mode === 'chat') return 'OK';
        if (job.mode === 'alignment') return alignment;
        if (job.mode === 'review') {
          if (job.metrics.width === 320 && job.phase === 'draft') await gate.promise;
          return viewer();
        }
        folders.add(job.jobDir);
        await writeFile(join(job.jobDir, 'film.md'), job.text);
        await writeFile(join(job.jobDir, job.phase + '.mp4'), movies.get(job.text));
        return job.text;
      },
    });
    t.after(async () => {
      gate.resolve();
      controller.abort();
      await bot.idle();
      await rm(dir, { recursive: true, force: true });
    });
    const send = text => bot.accept({ update_id: state.data.offset,
      message: { text, chat: { type: 'private', id: 42 }, from: { id: 42, is_bot: false } } });
    await bot.start();
    await send('/video --silent 320x180');
    await send('/video --silent 180x320');
    await send('Hello');
    await t.waitFor(() => {
      assert.equal(state.data.running.length, 1);
      assert.equal(state.data.running[0].stage, 'duyệt hình bản nháp');
      assert.equal(uploads.length, 1);
    }, {timeout: 12000});
    assert.deepEqual(notices, ['OK']);
    await send('/queue');
    assert.match(notices.at(-1), /#1 Video .*duyệt hình bản nháp/);
    gate.resolve();
    await bot.idle();
    assert.equal(folders.size, 2);
    assert.equal(notices.length, 2);
    assert.deepEqual(uploads, [
      [undefined, movies.get('--silent 180x320')], [undefined, movies.get('--silent 320x180')],
    ]);
    assert.deepEqual(ids(state.data.history), [1, 2, 3]);
    assert.ok(actions.includes('typing') && actions.includes('upload_video'));
  });
