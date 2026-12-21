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

const rejection = { replan: { phase: 'draft', code: 'VIDEO_QUALITY', issues: ['Cần thấy chuyển động.'] } };
function rejected(task) {
  task.requestedProfile ??= task.profile;
  task.direction = { profile: 'custom', style: 'plan ' + (task.recovery?.round ?? 1),
    narration: 'required', motion: 'animated', format: 'narrative' };
  task.profile = task.direction.profile;
  return rejection;
}

test('an accepted replan yields to the full backlog and retains its original ID and context', async () => {
  const { chat, scheduler, seen } = fixture({ videoQueueLimit: 1 });
  const gate = Promise.withResolvers();
  const a = chat(async task => {
    if (task.text !== 'first') return 'second';
    if (!task.recovery) {
      await gate.promise;
      return rejected(task);
    }
    assert.equal(task.id, 1);
    assert.equal(task.profile, 'auto');
    assert.deepEqual(task.context, []);
    assert.equal(task.recovery.round, 2);
    return 'approved';
  });
  a.add('first', 'video');
  scheduler.schedule();
  a.add('second', 'video');
  assert.match(a.add('overflow', 'video'), /đầy/);
  gate.resolve();
  await scheduler.idle();
  assert.deepEqual(seen, ['first', 'second', 'first']);
  assert.equal(a.data.nextId, 3);
  assert.deepEqual(a.data.history.map(h => h.assistant), ['approved', 'second']);
  assert.deepEqual(a.data.recent.map(h => h.id), [1, 2]);
  assert.equal(a.data.recent[0].recovery, undefined);
});

test('persistent QA failures yield workers, pause longer and automatically resume without a plan count ceiling', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const { chat, scheduler, seen } = fixture({ videoQueueLimit: 1 });
  const a = chat(task => task.recovery?.round === 11 ? 'approved' : rejected(task));
  a.add('A', 'video');
  scheduler.schedule();
  await scheduler.idle();
  assert.equal(a.data.queues.video[0].recovery.round, 4);
  assert.match(a.listing(), /phương án 4.*15s/);
  assert.deepEqual(a.data.recent, []);
  assert.equal(scheduler.busy('video'), 0);
  const b = chat();
  assert.equal(b.add('B', 'video'), undefined);
  scheduler.schedule();
  assert.match(b.add('overflow', 'video'), /đầy/);
  await scheduler.idle();
  assert.deepEqual(seen, ['A', 'A', 'A', 'B']);
  for (const seconds of [15, 30, 60, 120, 240, 300, 300, 300]) {
    const waiting = a.data.queues.video[0];
    assert.equal(waiting.id, 1);
    assert.equal(waiting.readyAt - Date.now(), seconds * 1000);
    assert.equal(waiting.recovery.failures.length, Math.min(4, waiting.recovery.round - 1));
    const n = seen.length;
    t.mock.timers.tick(seconds * 1000 - 1);
    assert.equal(seen.length, n);
    t.mock.timers.tick(1);
    await scheduler.idle();
    assert.equal(seen.length, n + 1);
  }
  assert.equal(a.data.recent[0].status, 'done');
  assert.equal(a.data.history.length, 1);
  assert.equal(a.data.queues.video.length, 0);
});

test('scheduled retries survive restart, respect cancellation and never replay a possible upload', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const { chat, scheduler, seen } = fixture();
  const a = chat(rejected);
  a.add('delayed', 'video');
  scheduler.schedule();
  await scheduler.idle();
  const [copy] = structuredClone(a.data.queues.video);
  assert.ok(copy.readyAt);
  a.cancel(1);
  const b = chat();
  b.data.queues.video.push(copy);
  b.data.running.push({ ...copy, id: 2, text: 'interrupted', readyAt: undefined });
  b.data.running.push({ ...copy, id: 3, text: 'sending', readyAt: undefined, uploadStarted: true });
  b.data.nextId = 4;
  b.recover();
  scheduler.schedule();
  await scheduler.idle();
  assert.equal(seen.at(-1), 'interrupted');
  t.mock.timers.tick(15000);
  await scheduler.idle();
  assert.deepEqual(seen, ['delayed', 'delayed', 'delayed', 'interrupted', 'delayed']);
  assert.deepEqual(b.data.recent.map(job => [job.id, job.status]), [[1, 'done'], [2, 'done'], [3, 'interrupted']]);
  assert.equal(a.data.recent[0].status, 'cancelled');
});
