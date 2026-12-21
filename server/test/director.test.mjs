import assert from 'node:assert/strict';
import { test } from 'node:test';
import { direct } from '../director.mjs';
import { runtimeFromEnv, reasoningEffort } from '../runtime.mjs';
import { fallbackDirection } from '../profile.mjs';

function scenario(env) {
  const controller = new AbortController();
  const job = { mode: 'video', signal: controller.signal, model: 'renderer', history: [{ user: 'private' }],
    text: 'Làm phim không lời về nước', runtime: runtimeFromEnv(env), hasImage: false };
  const task = { profile: 'auto', id: 5 };
  const plan = { ...fallbackDirection({ profile: 'custom' }), brief: 'Sóng và ánh sáng.',
    style: '3D', format: 'atmosphere', research: 'Biển', specialists: ['camera', 'animation'], effort: 'high' };
  const stage = () => {};
  return { job, task, plan, controller, run: agent => direct(job, task, agent, stage, assert.fail) };
}

test('source, specialist and renderer are separated, one failed advisor does not cancel production', async () => {
  const { job, task, plan, run } = scenario({ VIDEO_RESEARCH: 'web' });
  const modes = [], gate = Promise.withResolvers();
  await run(async call => {
    modes.push(call.mode);
    if (call.mode === 'profile') return JSON.stringify(plan);
    if (call.mode === 'research') {
      assert.deepEqual(JSON.parse(call.text), { urls: [], question: 'Biển' });
      return JSON.stringify([{ url: 'https://example.org/waves', summary: 'Water motion' }]);
    }
    assert.equal(call.mode, 'specialist');
    assert.equal(call.model, job.model);
    assert.equal(call.effort, 'high');
    assert.equal(call.history, undefined);
    assert.doesNotMatch(call.text, /private/);
    const context = JSON.parse(call.text);
    assert.match(context.sources, /Water motion/);
    if (context.assignment === 'camera') return gate.promise;
    gate.resolve('Keep camera flat');
    throw Error('not logged');
  });
  assert.deepEqual(modes, ['profile', 'research', 'specialist', 'specialist']);
  assert.equal(job.advice[0].advice, 'Keep camera flat');
  assert.equal(job.advice[1].unavailable, true);
  assert.equal(task.direction.narration, 'silent');
  assert.equal(task.profile, 'custom');
  assert.equal(task.sources, job.sources);
  assert.equal(job.direction.style, '3D');
  job.runtime = runtimeFromEnv({ VIDEO_RESEARCH: 'off', VIDEO_SPECIALISTS: 'false' });
  await run(assert.fail);
  assert.deepEqual(job.advice, []);
  assert.match(job.sources, /Water motion/);
});

test('a plan cannot enable disabled tools and a story never opens an image generation session', async () => {
  for (const mode of ['video', 'story']) {
    const { job, plan, run } = scenario({ VIDEO_RESEARCH: 'off', VIDEO_SPECIALISTS: 'false',
      VIDEO_IMAGE_GENERATION: String(mode === 'story') });
    job.mode = mode;
    const calls = [];
    await run(call => {
      calls.push(call.mode);
      assert.equal(call.capabilities.imageGeneration, false);
      return JSON.stringify({ ...plan, assets: ['paint'] });
    });
    assert.deepEqual(calls, ['profile']);
    assert.equal(job.assets, '');
  }
});

test('cancellation of a parallel consultation stops the job', async () => {
  const { plan, run, controller } = scenario();
  await assert.rejects(run(call => {
    if (call.mode === 'profile') return JSON.stringify(plan);
    controller.abort();
    return 'incomplete';
  }), { name: 'AbortError' });
});

test('effort can follow direction, respect advertised capabilities or use independent operator policies', () => {
  const call = { mode: 'video', model: 'renderer', direction: { effort: 'xhigh' }, runtime: runtimeFromEnv() };
  assert.equal(reasoningEffort(call), 'high');
  const models = new Map([['renderer', { efforts: ['low', 'medium'] }], ['viewer', { efforts: ['high', 'xhigh'] }]]);
  call.runtime.models = models;
  assert.equal(reasoningEffort(call), 'medium');
  assert.equal(reasoningEffort({ ...call, mode: 'review', model: 'viewer' }), 'xhigh');
  call.runtime = { ...runtimeFromEnv({ VIDEO_REASONING_EFFORT: 'low', VIDEO_REVIEW_EFFORT: 'default' }), models };
  assert.equal(reasoningEffort(call), 'low');
  assert.equal(reasoningEffort({ ...call, mode: 'alignment' }), undefined);
  assert.equal(reasoningEffort({ ...call, mode: 'chat' }), undefined);
  for (const key of ['VIDEO_RESEARCH', 'VIDEO_MULTI_AGENT', 'VIDEO_SPECIALISTS', 'VIDEO_IMAGE_GENERATION',
    'VIDEO_REASONING_EFFORT', 'VIDEO_REVIEW_EFFORT']) {
    assert.throws(() => runtimeFromEnv({ [key]: 'untrusted' }), { message: key });
  }
});
