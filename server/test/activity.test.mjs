import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatActivity } from '../activity.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('one Telegram heartbeat covers simultaneous jobs and restarts after messages', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const controller = new AbortController();
  const actions = [];
  const state = chatActivity({
    async sendChatAction(owner, action) { assert.equal(owner, 42); actions.push(action); },
  }, 42, controller.signal);
  state.set(1, 'typing');
  state.set(2, 'typing');
  await flush();
  t.mock.timers.tick(3800);
  await flush();
  assert.deepEqual(actions, ['typing', 'typing']);
  state.messageSent();
  t.mock.timers.tick(700);
  await flush();
  assert.equal(actions.length, 3);
  state.set(1, 'upload_video');
  await flush();
  state.set(2, 'typing');
  state.set(1, null);
  await flush();
  assert.deepEqual(actions.slice(-2), ['upload_video', 'typing']);
  state.set(2, null);
  t.mock.timers.tick(15000);
  await flush();
  assert.equal(actions.length, 5);
  state.set(3, 'typing');
  await flush();
  controller.abort();
  t.mock.timers.tick(15000);
  assert.equal(actions.length, 6);
});

test('an action in flight is cancelled with the last job and never blocks other work', async () => {
  const stop = new AbortController();
  const signals = [];
  const activity = chatActivity({ sendChatAction(owner, action, signal) {
    signals.push(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  } }, 42, stop.signal);
  activity.set(1, 'typing');
  activity.set(2, 'typing');
  activity.set(1, null);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  activity.set(2, null);
  assert.equal(signals[0].aborted, true);
  activity.set(3, 'typing');
  await flush();
  assert.equal(signals.length, 2);
  stop.abort();
  assert.equal(signals[1].aborted, true);
});

test('Telegram rate limits apply across workers and phase changes', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const stop = new AbortController();
  let sent = 0;
  const activity = chatActivity({
    async sendChatAction() { sent++; throw Object.assign(new Error('busy'), { retryAfter: 9 }); },
  }, 42, stop.signal);
  activity.set(1, 'typing');
  await flush();
  activity.set(1, 'upload_video');
  activity.messageSent();
  t.mock.timers.tick(8500);
  assert.equal(sent, 1);
  t.mock.timers.tick(501);
  await flush();
  assert.equal(sent, 2);
  stop.abort();
});
