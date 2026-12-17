import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { openState } from '../state.mjs';

async function fixture(t, answer = ({ text }) => 'OK ' + text) {
  const dataDir = await mkdtemp(join(tmpdir(), 'video-bot-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const config = { dataDir, owner: 42, video: false };
  const messages = [], videos = [], calls = [], logs = [];
  let id = 0;
  function boot() {
    const controller = new AbortController();
    const state = openState(dataDir);
    const bot = createBot({
      config, state, username: 'film_bot', signal: controller.signal,
      agent(request) { calls.push(request); return answer(request); },
      log: (...args) => logs.push(args.join(' ')), fatal: assert.fail,
      api: {
        sendMessage(chat, text) { assert.equal(chat, 42); messages.push(text); },
        sendVideo(...args) { videos.push(args); },
      },
    });
    const send = (text, fields = {}, update_id = ++id) => bot.accept({
      update_id, message: { from: { id: 42, is_bot: false },
        chat: { id: 42, type: 'private' }, text, ...fields },
    });
    return { ...bot, send, state, stop: () => controller.abort() };
  }
  return { boot, config, messages, videos, calls, logs };
}

test('only direct messages from the owner reach the bot', async t => {
  const { boot, calls, messages } = await fixture(t);
  const bot = boot();
  for (const fields of [
    { from: { id: 12, is_bot: false } }, { from: { id: 42, is_bot: true } },
    { chat: { id: 42, type: 'group' } }, { chat: { id: 99, type: 'private' } },
    { via_bot: {} }, { forward_origin: {} }, { business_connection_id: 'x' },
  ]) await bot.send('private', fields);
  await bot.send('/story@other_bot hi');
  await bot.idle();
  assert.deepEqual([calls, messages], [[], []]);
  await bot.send('/story@FILM_BOT Chú cá');
  await bot.idle();
  assert.deepEqual(messages, ['OK Chú cá']);
  assert.equal(calls[0].mode, 'story');
});

test('jobs run in order and only six completed turns survive a restart', async t => {
  const { boot, calls, messages } = await fixture(t);
  const bot = boot();
  for (let i = 1; i <= 7; i++) {
    await bot.send(String(i));
    if (i % 3 === 0) await bot.idle();
  }
  await bot.idle();
  const next = boot();
  await next.start();
  await next.send('duplicate', {}, 7);
  await next.send('8');
  await next.idle();
  assert.deepEqual(messages, Array.from({ length: 8 }, (_, i) => 'OK ' + (i + 1)));
  assert.deepEqual(calls[1].history, [{ user: '1', assistant: 'OK 1' }]);
  assert.deepEqual(calls.at(-1).history.map(turn => turn.user), ['2', '3', '4', '5', '6', '7']);
});

for (const command of ['/cancel', '/new', 'shutdown']) {
  test(command + ' interrupts a busy agent and ignores late results', async t => {
    const { boot, calls, messages } = await fixture(t, ({ text, signal }) => {
      if (text !== 'busy') return text;
      return new Promise(resolve => signal.addEventListener('abort', () => resolve('late')));
    });
    const bot = boot();
    await bot.send('saved');
    await bot.idle();
    await bot.send('busy');
    await t.waitFor(() => assert.equal(calls.length, 2));
    await bot.send('queued');
    await bot.send('/status');
    assert.match(messages.at(-1), /Đang trả lời.*chờ 1/);
    if (command === 'shutdown') bot.stop();
    else await bot.send(command);
    await bot.idle();
    assert.ok(calls[1].signal.aborted);
    assert.ok(!messages.includes('late'));
    const next = boot();
    await next.start();
    await next.idle();
    if (command === 'shutdown') {
      assert.match(messages.at(-2), /gián đoạn/);
      assert.equal(messages.at(-1), 'queued');
    } else await next.send('next');
    await next.idle();
    assert.deepEqual(calls.map(c => c.text), ['saved', 'busy', command === 'shutdown' ? 'queued' : 'next']);
    assert.deepEqual(calls.at(-1).history.map(turn => turn.user), command === '/new' ? [] : ['saved']);
  });
}

test('disabled renders never run and missing artifacts never upload', async t => {
  const { boot, calls, config, messages, videos } = await fixture(t);
  const bot = boot();
  await bot.send('/video demo');
  await bot.idle();
  assert.match(messages.at(-1), /đang tắt/);
  assert.equal(calls.length, 0);
  config.video = true;
  await bot.send('/video demo');
  await bot.idle();
  assert.equal(calls.at(-1).mode, 'video');
  assert.match(messages.at(-1), /MP4/);
  assert.deepEqual(videos, []);
});

test('agent errors stay out of messages, logs and conversation history', async t => {
  const { boot, messages, logs } = await fixture(t, () => { throw new Error('sensitive'); });
  const bot = boot();
  await bot.send('confidential');
  await bot.idle();
  assert.equal(messages.length, 1);
  assert.doesNotMatch([...logs, ...messages].join(' '), /sensitive|confidential/);
  assert.deepEqual(bot.state.data.history, []);
});
