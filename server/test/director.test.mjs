import assert from 'node:assert/strict';
import { test } from 'node:test';
import { direct } from '../director.mjs';
import { jobQueues } from '../jobs.mjs';
import { conversation } from '../state.mjs';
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
    if (call.mode === 'sourceReview') return JSON.stringify({
      status: 'enough', assessment: 'Mô tả chuyển động của sóng.', question: '',
      sources: [{ id: 1, reliability: 'primary', reason: 'Có quan sát trực tiếp.' }],
    });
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
  assert.deepEqual(modes, ['profile', 'research', 'sourceReview', 'specialist', 'specialist']);
  assert.equal(job.advice[0].advice, 'Keep camera flat');
  assert.equal(job.advice[1].unavailable, true);
  assert.equal(task.direction.narration, 'silent');
  assert.equal(task.profile, 'custom');
  assert.equal(task.sources, job.sources);
  assert.deepEqual(job.evidence, [{ url: 'https://example.org/waves', summary: 'Water motion',
    reliability: 'primary', reason: 'Có quan sát trực tiếp.' }]);
  assert.equal(job.direction.style, '3D');
  job.runtime = runtimeFromEnv({ VIDEO_RESEARCH: 'off', VIDEO_SPECIALISTS: 'false' });
  await run(assert.fail);
  assert.deepEqual(job.advice, []);
  assert.match(job.sources, /Water motion/);
  assert.deepEqual(job.evidence, task.evidence);
});

test('only structured research flows through projects, including when new searches are disabled', async () => {
  const { job, task, plan, run } = scenario({ VIDEO_RESEARCH: 'off', VIDEO_SPECIALISTS: 'false' });
  task.direction = plan;
  task.previousSources = 'Nguồn gốc\nhttps://example.org/unassessed\nKết quả chưa xem.';
  await run(assert.fail);
  assert.deepEqual(job.evidence, []);
  const evidence = [{ url: 'https://example.org/one', summary: 'Điểm quan trắc.',
    reliability: 'independent', reason: 'Đã đối chiếu.' }];
  task.evidence = evidence;
  await run(assert.fail);
  assert.deepEqual(job.evidence, evidence);
  task.recovery = { round: 2, constraints: {}, failures: [{ needsResearch: true }] };
  await run(assert.fail);
  assert.deepEqual(job.evidence, []);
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

test('replanning passes pinned inputs, changes approach and keeps external calls independent of criticism', async () => {
  const { job, task, plan, run } = scenario({ VIDEO_RESEARCH: 'web' });
  job.hasImage = true;
  job.text = 'Đổi ánh sáng';
  job.quality = { minFps: 30, timeoutMinutes: 20 };
  task.storyText = 'Kịch bản giữ nguyên.';
  task.previousBrief = 'Đài phun nước';
  task.editId = 3;
  task.sources = 'Nguồn đã xác minh';
  const constraints = { format: 'walkthrough', motion: 'animated', narration: 'required',
    referenceSummary: 'Ánh sáng xanh', assets: ['water texture'] };
  task.recovery = { round: 2, constraints, failures: [
    { code: 'VIDEO_QUALITY', phase: 'draft', issues: ['private-critique'], strategy: plan },
  ] };
  const proposal = { ...plan, profile: 'cinematic', style: '2D', camera: 'Nhìn qua mặt nước.',
    format: 'abstract', motion: 'still', narration: 'silent', referenceSummary: 'Bỏ ảnh',
    research: 'private-critique', assets: ['private-critique'], specialists: ['private-critique'] };
  const calls = [];
  await run(call => {
    calls.push(call);
    return call.mode === 'profile' ? JSON.stringify(proposal) : '{}';
  });
  assert.deepEqual(calls.map(c => c.mode), ['profile']);
  assert.equal(calls[0].recovery, task.recovery);
  assert.equal(calls[0].profile, 'auto');
  assert.equal(calls[0].sources, task.sources);
  assert.equal(calls[0].quality, job.quality);
  assert.equal(calls[0].storyText, task.storyText);
  assert.equal(calls[0].previousBrief, task.previousBrief);
  assert.match(job.assets, /cục bộ/);
  assert.equal(job.recovery, task.recovery);
  assert.equal(job.profile, 'cinematic');
  assert.equal(job.direction.camera, proposal.camera);
  assert.equal(job.direction.research, '');
  assert.deepEqual(job.direction.specialists, []);
  for (const [key, value] of Object.entries(constraints)) assert.deepEqual(job.direction[key], value);
  assert.equal(job.referenceSummary, constraints.referenceSummary);
  assert.equal(job.editId, 3);
  assert.equal(job.sources, task.sources);
});

test('cosmetic rewrites and broken selectors trigger different concrete approaches within a fixed profile', async () => {
  const { job, task, plan } = scenario({ VIDEO_RESEARCH: 'web' });
  task.sources = '';
  task.profile = 'editorial';
  const original = { ...plan, profile: task.profile, camera: 'Góc nhìn ngang.' };
  const cosmetic = { ...original, camera: 'GÓC   NHÌN ngang!'.normalize('NFD'), brief: 'Đổi tên',
    review: 'Bỏ kiểm tra', effort: 'low', research: 'Search again' };
  const constraints = { format: 'explainer', motion: 'animated', narration: 'silent', referenceSummary: '' };
  const failures = [{ code: 'VIDEO_FILE', phase: 'final', strategy: original }];
  const calls = [], logs = [], directions = [];
  for (let round = 2; round <= 7; round++) {
    task.recovery = { round, constraints, failures: failures.slice(-4) };
    delete task.direction;
    await direct(job, task, call => {
      calls.push(call.mode);
      return round === 2 ? JSON.stringify(cosmetic) : 'malformed';
    }, () => {}, msg => logs.push(msg));
    assert.equal(task.profileFallback, true);
    assert.equal(task.profile, 'editorial');
    assert.equal(job.sources, '');
    assert.equal(job.direction.motion, 'animated');
    assert.equal(job.direction.narration, 'silent');
    assert.equal(job.direction.format, 'explainer');
    assert.match(job.direction.artDirection, /H\.264/);
    assert.match(job.direction.artDirection, /chất lượng xuất cuối/);
    assert.ok(!directions.slice(-4).includes(job.direction.artDirection));
    directions.push(job.direction.artDirection);
    failures.push({ code: 'VIDEO_FILE', phase: 'final', strategy: job.direction });
  }
  assert.deepEqual(calls, Array(6).fill('profile'));
  assert.equal(logs.length, 6);
});

test('a queued replan cannot remove or replace the original cast, even on selector failure', async () => {
  const { job, plan } = scenario({ VIDEO_RESEARCH: 'off', VIDEO_SPECIALISTS: 'false' });
  const cast = ['Mai đeo kính, leo cầu thang.', 'Chó lông xám chạy theo Mai.'];
  const proposals = [{ ...plan, cast }, { ...plan, cast: [], camera: 'Low angle' }];
  const seen = [];
  const jobs = jobQueues({
    state: { data: conversation(), save() {} }, config: { video: true }, signal: job.signal,
    activity: { set() {} }, fatal: assert.fail,
    async perform(task, signal, stage) {
      task.requestedProfile ??= task.profile;
      await direct(job, task, () => JSON.stringify(proposals.shift()) ?? 'malformed', stage, () => {});
      seen.push({ cast: job.direction.cast, pinned: task.recovery?.constraints.cast, fallback: task.profileFallback });
      if (seen.length < 3) return { replan: { code: 'VIDEO_QUALITY', phase: 'draft', issues: ['Sửa chân trụ.'] } };
      return 'OK';
    },
  });
  jobs.enqueue({ mode: 'video', text: job.text });
  jobs.schedule();
  await jobs.idle();
  assert.deepEqual(seen.map(item => item.cast), [cast, cast, cast]);
  assert.deepEqual(seen.map(item => item.pinned), [undefined, cast, cast]);
  assert.deepEqual(seen.map(item => item.fallback), [undefined, undefined, true]);
});

test('cancelling a new plan never starts a fallback render', async () => {
  const { job, task, controller, run } = scenario();
  task.recovery = { round: 2, constraints: {}, failures: [{ code: 'VIDEO_TIMEOUT', phase: 'render' }] };
  await assert.rejects(run(() => {
    controller.abort();
    return 'malformed';
  }), { name: 'AbortError' });
  assert.equal(task.direction, undefined);
  assert.equal(job.direction, undefined);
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

test('the video planner can change the technique of one rejected shot while retaining its visual style', async () => {
  const { job, task, plan, run } = scenario({});
  job.renderers = { blender: true, three: false, forma: true, bonedry: true };
  job.quality = { timeoutMinutes: 25 };
  task.recovery = { round: 2, constraints: { narration: 'silent', motion: 'animated', format: 'narrative' },
    failures: [{ code: 'VIDEO_QUALITY', phase: 'draft', issues: ['Bàn tay đi xuyên vật.'],
      strategy: { ...plan, scenes: [{ mode: '2D', tools: [] }] } }] };
  const scenes = [{ shot: 'Cầm bình', mode: '3D', tools: ['forma','bonedry','blender'], reason: 'Kiểm tra tiếp xúc' }];
  let capabilities;
  await run(call => {
    capabilities = call.capabilities;
    return JSON.stringify({ ...plan, scenes });
  });
  assert.deepEqual(capabilities.renderers, job.renderers);
  assert.deepEqual(task.direction.scenes, scenes);
  assert.equal(task.profileFallback, undefined);
});

test('documentary direction signals the need for evidence without enabling new research access', async () => {
  const { task, plan, run } = scenario({VIDEO_RESEARCH:'off', VIDEO_SPECIALISTS:'false'});
  task.documentary = true;
  const calls = [];
  await run(call => {
    calls.push(call);
    return JSON.stringify({...plan, research:'', specialists:[]});
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0].capabilities.documentary,true);
  assert.equal(calls[0].capabilities.research,'off');
});
