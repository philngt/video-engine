import assert from 'node:assert/strict';
import test from 'node:test';
import { createScheduler, jobQueues } from '../jobs.mjs';

function fixture(options = {}) {
  const config = { video: true, ...options };
  const scheduler = createScheduler(config);
  const seen = [];
  function chat(perform = () => 'OK') {
    const data = { nextId: 1, history: [], queues: { chat: [], video: [] }, running: [], recent: [] };
    const stop = new AbortController();
    const jobs = jobQueues({
      state: { data, save() {} }, config, scheduler, signal: stop.signal, fatal: assert.fail,
      activity: { set() {} }, permitted: () => true,
      perform(task, signal) {
        seen.push(task.text);
        return perform(task, signal);
      },
    });
    return {
      ...jobs, data, stop,
      add(text, mode = 'chat') { return jobs.enqueue({ mode, text, model: '' }); },
    };
  }
  return { chat, scheduler, seen };
}

test('one shared backlog rotates between ready chats while conversation IDs stay local', async () => {
  const { chat, scheduler, seen } = fixture({ chatQueueLimit: 3 });
  const gate = Promise.withResolvers();
  const a = chat(() => gate.promise);
  a.add('A1');
  scheduler.schedule();
  const b = chat();
  a.add('A2');
  b.add('B1');
  b.add('B2');
  assert.match(a.add('A3'), /đầy/);
  assert.equal(a.data.nextId, 3);
  scheduler.schedule();
  assert.deepEqual(seen, ['A1']);
  assert.doesNotMatch(a.listing(), /B1|B2/);
  assert.doesNotMatch(b.listing(), /A1|A2/);
  gate.resolve('OK');
  await scheduler.idle();
  assert.deepEqual(seen, ['A1', 'B1', 'A2', 'B2']);
  for (const [session, letter] of [[a, 'A'], [b, 'B']]) {
    assert.deepEqual(session.data.history.map(turn => [turn.id, turn.user]), [[1, letter + '1'], [2, letter + '2']]);
  }
});

test('detaching a revoked chat releases its backlog but keeps its worker until cleanup', async () => {
  const { chat, scheduler, seen } = fixture({ videoWorkers: 2, videoQueueLimit: 1 });
  const cleanup = Promise.withResolvers();
  let revoked, other;
  const a = chat((task, signal) => { revoked = signal; return cleanup.promise; });
  const b = chat((task, signal) => { other = signal; return cleanup.promise; });
  a.add('A1', 'video');
  scheduler.schedule();
  b.add('B1', 'video');
  scheduler.schedule();
  a.add('A2', 'video');
  assert.match(b.add('B2', 'video'), /đầy/);
  a.cancel(undefined, true);
  a.stop.abort();
  a.detach();
  assert.equal(revoked.aborted, true);
  assert.equal(other.aborted, false);
  const c = chat();
  c.add('C1', 'video');
  scheduler.schedule();
  assert.deepEqual(seen, ['A1', 'B1']);
  cleanup.resolve('OK');
  await scheduler.idle();
  assert.deepEqual(seen, ['A1', 'B1', 'C1']);
  assert.deepEqual(a.data.history, []);
  assert.equal(c.data.history[0].id, 1);
});

test('registration and recovery wait for schedule, and a blocked film does not occupy another chat’s slot', async () => {
  const { chat, scheduler, seen } = fixture();
  const gate = Promise.withResolvers();
  const a = chat(task => task.mode === 'story' ? gate.promise : 'OK');
  a.add('A story', 'story');
  a.add('Theo kịch bản trên', 'video');
  const b = chat();
  b.add('B film', 'video');
  a.recover();
  b.recover();
  assert.deepEqual(seen, []);
  scheduler.schedule();
  assert.deepEqual(seen, ['A story', 'B film']);
  assert.deepEqual(b.data.running[0].context, []);
  gate.resolve('Private script');
  await scheduler.idle();
  assert.deepEqual(seen, ['A story', 'B film', 'Theo kịch bản trên']);
});
