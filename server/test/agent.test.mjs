import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runAgent } from '../agent.mjs';

const posix = { skip: process.platform === 'win32' };

async function fixture(t, behavior = 'ok') {
  const dir = await mkdtemp(join(tmpdir(), 'agent-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'mock codex.mjs');
  const jobDir = join(dir, 'job');
  const trace = join(dir, 'trace.json');
  await mkdir(jobDir);
  await writeFile(bin, `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8');
const leaked = Object.keys(process.env).filter(key => key.startsWith('TELEGRAM_'));
const schema = args.includes('--output-schema') ? JSON.parse(readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8')) : null;
writeFileSync(${JSON.stringify(trace)}, JSON.stringify({ args, input, schema, leaked, pid: process.pid }));
console.log('private stdout');
console.error('private stderr');
const behavior = ${JSON.stringify(behavior)};
if (behavior === 'wait') setTimeout(() => process.exit(2), 10_000);
else if (behavior === 'long') writeFileSync(args[args.indexOf('-o') + 1], 'x'.repeat(150_000));
else if (behavior !== 'missing') writeFileSync(args[args.indexOf('-o') + 1], 'Trả lời cuối');
if (behavior === 'failed') process.exitCode = 1;
`, { mode: 0o700 });
  const controller = new AbortController();
  const options = {
    bin, model: 'test-model', jobDir, mode: 'chat', signal: controller.signal,
    voiceDir: join(dir, 'test voice'),
    text: '--model unexpected $(echo hello) 🤖',
    history: [{ user: 'old-question', assistant: 'old-reply' }],
  };
  return { options, controller, readTrace: async () => JSON.parse(await readFile(trace, 'utf8')) };
}

test('automatic selection uses a read-only job, a catalog-derived schema and the requested model', posix, async t => {
  const { options, readTrace } = await fixture(t);
  await runAgent({ ...options, mode: 'profile', targetMode: 'story', hasImage: false });
  const { args, input, schema, leaked } = await readTrace();
  const data = JSON.parse(input.split('\n').at(-1));
  assert.equal(data.targetMode, 'story');
  assert.equal(data.request, options.text);
  assert.deepEqual(data.history, options.history);
  assert.equal(data.fallbackStyle, 'slice-of-life');
  assert.deepEqual(schema.properties.profile.enum, Object.keys(data.choices));
  assert.equal(schema.properties.profile.enum.length, 6);
  assert.ok(!schema.properties.profile.enum.includes('auto'));
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, Object.keys(schema.properties));
  assert.ok(schema.properties.profile.enum.includes('custom'));
  for (const key of ['artDirection', 'style', 'motion', 'narration', 'brief', 'format', 'research', 'assets', 'specialists', 'effort']) {
    assert.ok(schema.required.includes(key));
  }
  assert.equal(args[args.indexOf('--model') + 1], options.model);
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.notEqual(args[args.indexOf('-C') + 1], options.jobDir);
  assert.ok(!args.includes('--image') && !args.includes(options.text));
  for (const tool of ['shell_tool', 'unified_exec', 'apps', 'view_image', 'browser_use']) {
    assert.ok(args.some((arg, i) => arg === '--disable' && args[i + 1] === tool), tool);
  }
  assert.deepEqual(leaked, []);
  await assert.rejects(readFile(args[args.indexOf('--output-schema') + 1]), { code: 'ENOENT' });
});

test('source assessment has a closed schema and only the supplied evidence in an isolated read-only session', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const data = { topic: 'Đèn giao thông', factCheck: true, round: 2, incomplete: false, canSearch: true,
    asked: ['Lịch sử đèn giao thông'], priorEvidence: 'Earlier sources',
    records: [{ id: 1, url: 'https://example.org/light', summary: 'Tư liệu minh họa' }] };
  await runAgent({ ...options, mode: 'sourceReview', text: JSON.stringify(data), hasImage: true,
    runtime: { research: 'web', multiAgent: true, specialists: true, imageGeneration: true },
    storyText: 'private-script-marker', sheet: Buffer.from('image'), recovery: { issues: ['private-qa-marker'] } });
  const { args, input, schema, leaked } = await readTrace();
  assert.deepEqual(JSON.parse(input.split('\n').at(-1)), data);
  assert.match(input, /Đánh giá nguồn/);
  assert.doesNotMatch(input, /private-script-marker|private-qa-marker|old-question|old-reply/);
  assert.doesNotMatch(args.join(' '), /example\.org|Earlier sources/);
  assert.deepEqual(leaked, []);
  assert.ok(args.includes('web_search="disabled"') && args.includes('agents.enabled=false'));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(!args.includes('--image'));
  for (const tool of ['shell_tool', 'unified_exec', 'apps', 'view_image', 'browser_use', 'image_generation']) {
    assert.equal(args[args.indexOf(tool) - 1], '--disable');
  }
  const cwd = args[args.indexOf('-C') + 1];
  assert.notEqual(cwd, options.jobDir);
  await assert.rejects(readFile(cwd), { code: 'ENOENT' });
  assert.deepEqual(schema.required, ['status', 'assessment', 'question', 'sources']);
  assert.deepEqual(schema.properties.status.enum, ['enough', 'more', 'limited']);
  const row = schema.properties.sources.items;
  assert.deepEqual(row.required, ['id', 'reliability', 'reason']);
  assert.equal(row.properties.id.type, 'integer');
  assert.deepEqual(row.properties.reliability.enum, ['primary', 'independent', 'uncertain', 'discard']);
  for (const shape of [schema, row]) {
    assert.equal(shape.additionalProperties, false);
    assert.deepEqual(shape.required, Object.keys(shape.properties));
  }
});

for (const mode of ['chat', 'story', 'video']) {
  test(`${mode} receives text and history via stdin and returns only the final message`, posix, async t => {
    const { options, readTrace } = await fixture(t);
    const old = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = 'test-secret';
    t.after(() => {
      if (old === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = old;
    });
    const sources = mode === 'chat' ? undefined : 'Nguồn kiểm chứng. Chưa xác nhận thời điểm.';
    assert.equal(await runAgent({ ...options, mode, sources, voiceBackend: 'rust' }), 'Trả lời cuối');
    const { args, input, leaked } = await readTrace();
    assert.deepEqual(leaked, []);
    assert.equal(args[0], 'exec');
    assert.equal(args.at(-1), '-');
    for (const flag of ['--ephemeral', '--ignore-user-config', '-o']) assert.ok(args.includes(flag));
    assert.ok(args.some((arg, i) => arg === '--model' && args[i + 1] === options.model));
    for (const value of [options.text, ...Object.values(options.history[0])]) {
      assert.ok(input.includes(value));
      assert.ok(!args.join(' ').includes(value));
    }
    assert.ok(!input.includes('test-secret'));
    if (mode === 'story' || mode === 'video') {
      assert.equal(JSON.parse(input.split('\n').at(-1)).sources, sources);
      assert.ok(!args.join(' ').includes(sources));
      assert.match(input, /Khi nguồn mâu thuẫn hoặc chưa đủ/);
      assert.ok(input.includes('"style":"2.5D"'));
      assert.ok(input.includes('"characterStyle":"slice-of-life"'));
      assert.match(input, /tay chân đầy đặn/u);
      assert.match(input, /Không dùng người que/u);
      assert.ok(input.includes('"tone":"light-teasing"'));
      assert.match(input, /cà khịa nhẹ/iu);
    }
    if (mode === 'video') {
      assert.ok(!args.includes('--sandbox'));
      assert.ok(args.some(arg => arg.startsWith('default_permissions=')));
      assert.ok(args.some(arg => arg.includes(':workspace_roots')));
      assert.ok(args.some(arg => arg.includes('network={enabled=false}')));
      const policy = args.find(arg => arg.startsWith('permissions.video='));
      for (const dir of ['venv', 'models']) {
        assert.ok(policy.includes(JSON.stringify(join(options.voiceDir, dir)) + '="read"'));
      }
      assert.ok(args.includes('shell_environment_policy.set.VIDEO_ENGINE_TTS_BACKEND="rust"'));
      assert.ok(args.includes('shell_environment_policy.set.VIDEO_ENGINE_PYTHON=' +
        JSON.stringify(join(options.voiceDir, 'venv/bin/python'))));
      assert.ok(args.includes('shell_environment_policy.set.VIDEO_ENGINE_MODELS=' +
        JSON.stringify(join(options.voiceDir, 'models'))));
      assert.match(input, /"\$VIDEO_ENGINE_PYTHON".*--offline --models "\$VIDEO_ENGINE_MODELS"/);
      assert.ok(!input.includes('/opt/video-engine'));
    } else {
      assert.ok(args.some((arg, i) => arg === '--sandbox' && args[i + 1] === 'read-only'));
      for (const tool of ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'image_generation', 'view_image']) {
        assert.ok(args.some((arg, i) => arg === '--disable' && args[i + 1] === tool), tool);
      }
    }
  });
}

test('only video planning and rendering receive the private history of failed approaches', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const recovery = { round: 2, constraints: { motion: 'animated', narration: 'required',
    format: 'narrative', referenceSummary: '' }, failures: [{ phase: 'draft', code: 'VIDEO_QUALITY',
    issues: ['private-qa-marker'], strategy: { camera: 'previous-camera-marker' } }] };
  const runtime = { research: 'links', imageGeneration: true, specialists: true };
  for (const call of [{ mode: 'profile', targetMode: 'video' }, { mode: 'video', phase: 'draft' },
    { mode: 'profile', targetMode: 'story' }, { mode: 'story' }, { mode: 'chat' },
    { mode: 'review', sheet: Buffer.from('image') }, { mode: 'alignment' },
    { mode: 'assets' }, { mode: 'research' }, { mode: 'sourceReview', text: '{}' }, { mode: 'specialist' }]) {
    await runAgent({ ...options, ...call, runtime, recovery });
    const { input, args } = await readTrace();
    assert.doesNotMatch(args.join(' '), /private-qa-marker|previous-camera-marker/);
    if (call.targetMode === 'video' || call.mode === 'video') {
      const data = JSON.parse(input.split('\n').at(-1));
      assert.deepEqual(data.recovery, recovery);
      assert.equal(data.request, options.text);
      if (call.mode === 'profile') assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
      else assert.ok(args.some(arg => arg.startsWith('permissions.video=') && arg.includes('network={enabled=false}')));
    } else {
      assert.doesNotMatch(input, /private-qa-marker|previous-camera-marker/, call.mode);
    }
  }
});

test('the agent receives only the selected visual direction, even on a repair', posix, async t => {
  const { options, readTrace } = await fixture(t);
  for (const profile of ['slice-of-life', 'editorial', 'storytime', 'paper-cutout', 'cinematic']) {
    await runAgent({ ...options, mode: 'video', phase: 'final', resume: true, profile });
    const { input } = await readTrace();
    const settings = JSON.parse(input.split('\n').find(line => line.startsWith('Hồ sơ phim (JSON) ')).slice('Hồ sơ phim (JSON) '.length));
    assert.equal(settings.visual.characterStyle, profile);
    assert.equal(settings.voice.preset, 'Adam');
    assert.ok(settings.visual.acting && settings.visual.camera && settings.visual.review);
    assert.ok(!Object.hasOwn(settings, 'profiles'));
  }
});

for (const behavior of ['failed', 'missing']) {
  test(`rejects a ${behavior} agent result without exposing diagnostics`, posix, async t => {
    const { options } = await fixture(t, behavior);
    await assert.rejects(runAgent(options), error => !/private|Trả lời cuối/.test(error.message));
  });
}

test('aborting an active request stops the executable', { ...posix, timeout: 8000 }, async t => {
  const { options, readTrace, controller } = await fixture(t, 'wait');
  const rejected = assert.rejects(runAgent(options));
  try {
    await t.waitFor(readTrace, { timeout: 4000 });
  } finally {
    controller.abort();
  }
  await rejected;
  const { pid } = await readTrace();
  await t.waitFor(() => assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }));
});

test('online research, visual assets and local delegation never share privileges', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const runtime = { research: 'links', multiAgent: true, imageGeneration: true, specialists: true,
    effort: 'auto', reviewEffort: 'low' };
  const opts = { ...options, runtime, effort: 'high', text: '{"urls":[]}' };
  for (const mode of ['research', 'assets', 'specialist', 'review', 'video']) {
    await runAgent({ ...opts, mode, sheet: Buffer.from('image') });
    const { args, input, leaked } = await readTrace();
    assert.deepEqual(leaked, []);
    assert.equal(args.includes('web_search="live"'), mode === 'research');
    assert.equal(args.includes('agents.enabled=true'), mode === 'video');
    assert.equal(args[args.indexOf('image_generation') - 1], mode === 'assets' ? '--enable' : '--disable');
    if (mode !== 'video') {
      assert.equal(args[args.indexOf('shell_tool') - 1], '--disable');
      assert.doesNotMatch(input, /old-question|old-reply/);
    }
    assert.ok(args.includes('model_reasoning_effort="' + (mode === 'review' ? 'low' : 'high') + '"'));
    assert.equal(args[args.indexOf('apps') - 1], '--disable');
    assert.equal(args[args.indexOf('browser_use') - 1], '--disable');
  }
  for (const mode of ['research', 'assets', 'specialist']) {
    await assert.rejects(runAgent({ ...opts, mode, runtime: { research: 'off' } }), /Tool disabled/);
  }
});

test('large stories stay intact in the CLI prompt with a single copy and bounded unrelated replies', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const storyText = 'A'.repeat(38000) + ' Last scene.';
  const history = [{ user: 'Earlier', assistant: 'B'.repeat(66000) }, { user: 'Pinned story', assistant: storyText }];
  for (const mode of ['profile', 'video']) {
    await runAgent({ ...options, mode, storyText, history });
    const { input } = await readTrace();
    const data = JSON.parse(input.split('\n').at(-1));
    assert.equal(data.storyText, storyText);
    assert.equal(input.split('Last scene.').length, 2);
    assert.ok(data.history[0].assistant.length < 6100);
    assert.equal(data.history[1].user, 'Pinned story');
  }
});

test('cast production is silent, uses the local helper, and blind review receives only the ordered sheets', posix, async t => {
  const { options, readTrace } = await fixture(t);
  await runAgent({ ...options, mode: 'video', phase: 'cast', direction: { cast: ['Lan'] } });
  const cast = await readTrace();
  assert.match(cast.input, /Lượt cast\. Xuất cast\.mp4/);
  assert.doesNotMatch(cast.input, /Bắt buộc có lời|Lượt draft\. Xuất/);
  assert.match(cast.input, /Tạo hình riêng cho từng vai/);
  assert.match(cast.input, /character_face\.py/);
  assert.match(cast.input, /sleeve/);
  await readFile(join(options.jobDir, 'make-video/scripts/character_rig.py'));
  await readFile(join(options.jobDir, 'make-video/scripts/character_face.py'));
  await readFile(join(options.jobDir, 'make-video/references/character-face.md'));
  await runAgent({ ...options, mode: 'review', phase: 'draft', metrics: { times: [1], extraTimes: [[2],[3]] },
    sheet: Buffer.from('main'), extraSheets: [Buffer.from('second'), Buffer.from('third')],
    castSheet: Buffer.from('ref') });
  const { args, input, schema } = await readTrace();
  const images = args.filter((a, i) => args[i-1] === '--image');
  assert.deepEqual(images.map(p => p.split('/').at(-1)), ['sheet.jpg','sheet-2.jpg','sheet-3.jpg','sheet-4.jpg']);
  assert.ok(!input.includes(options.text) && !input.includes('old-question'));
  assert.equal(JSON.parse(input.split('\n').at(-1)).hasCastSheet, true);
  assert.ok(schema.required.includes('characterChecks') && schema.required.includes('castMatch'));
  for (const file of images) await assert.rejects(readFile(file), { code: 'ENOENT' });
});

test('film jobs receive staged capabilities and the resolved scene plan in every production phase', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const renderers = { three: false, forma: true, bonedry: true, blender: true };
  const scenePlan = [{ number: 1, mode: '3D', shot: 'Reach', reason: 'Orbit', tools: ['blender'], omitted: [] }];
  for (const phase of ['cast', 'draft', 'final']) {
    await runAgent({ ...options, mode: 'video', scenePlan, renderers, phase, resume: phase !== 'cast' });
    const { input } = await readTrace();
    const film = JSON.parse(input.split('\n').at(-1));
    assert.deepEqual(film.scenePlan, scenePlan);
    assert.deepEqual(film.renderers, renderers);
    assert.match(input, /make-video\/references\/scene-models.md/);
  }
  for (const name of ['scene_models.mjs', 'blender_scene.py', 'robot_example.mjs']) {
    await readFile(join(options.jobDir, 'make-video', 'scripts', name));
  }
  await runAgent({ ...options, mode: 'story', scenePlan, renderers });
  const { input } = await readTrace();
  assert.doesNotMatch(input, /scenePlan|"renderers"/);
});

test('documentary planner is isolated and emits typed chapters without enabling tools', posix, async t => {
  const { options, readTrace } = await fixture(t);
  await runAgent({ ...options, mode: 'episode', text: JSON.stringify({request:'Đề cương phim dài'}) });
  const { args, schema, input } = await readTrace();
  assert.equal(args[args.indexOf('--sandbox')+1], 'read-only');
  assert.notEqual(args[args.indexOf('-C')+1], options.jobDir);
  assert.ok(schema.properties.chapters.items.properties.parts.items.required.includes('narration'));
  assert.match(input,/Đề cương phim dài/);
});

test('only the documentary outline can exceed the normal agent response limit', posix, async t => {
  const { options } = await fixture(t, 'long');
  assert.equal((await runAgent({ ...options, mode: 'episode' })).length, 150_000);
  await assert.rejects(runAgent(options), /Invalid output/);
});

test('claim review sees only text and uses a read-only schema without web, images or shell', posix, async t => {
  const { options, readTrace } = await fixture(t);
  await runAgent({...options,mode:'claimReview',text:'{"parts":[]}',hasImage:true});
  const {args,input,schema} = await readTrace();
  assert.equal(args[args.indexOf('--sandbox')+1], 'read-only');
  assert.notEqual(args[args.indexOf('-C')+1], options.jobDir);
  assert.ok(args.includes('web_search="disabled"') && !args.includes('--image'));
  assert.equal(args[args.indexOf('shell_tool')-1], '--disable');
  assert.ok(schema.properties.results.items.properties.verdict.enum.includes('conditional'));
  assert.match(input,/từng nhận định/);
});

test('the first-time viewer gets only the spoken script, observed details and familiarity level', posix, async t => {
  const { options, readTrace } = await fixture(t);
  const inputData = {
    level: 'specialist', narration: ['Trời có thể mưa.'], visible: [{ at: 3, visible: 'Mây đen trên đường.' }],
  };
  const secret = 'PRIVATE_EXPECTED_RESULT';
  await runAgent({ ...options, mode: 'retell', hasImage: true, sheet: Buffer.from(secret),
    strategy: { viewer: secret }, storyText: secret, comparison: { request: secret }, direction: { brief: secret },
    sources: secret, profile: secret, runtime: { reviewEffort: 'low', effort: 'high' }, ...inputData });
  const { args, input, schema } = await readTrace();
  assert.deepEqual(JSON.parse(input.split('\n').at(-1)), inputData);
  for (const hidden of [secret, options.text, 'old-question', 'old-reply']) assert.ok(!input.includes(hidden));
  assert.notEqual(args[args.indexOf('-C') + 1], options.jobDir);
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(args.includes('model_reasoning_effort="low"'));
  assert.ok(args.includes('web_search="disabled"') && !args.includes('--image'));
  for (const flag of ['shell_tool', 'unified_exec', 'view_image']) assert.equal(args[args.indexOf(flag) - 1], '--disable');
  assert.deepEqual(schema.required, ['main', 'facts', 'hypotheses', 'unclear']);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.unclear.items.additionalProperties, false);
});
