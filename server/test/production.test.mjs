import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { viewer, alignment, retell } from '../fixtures/replies.mjs';
import { produceVideo, ReplanRequired } from '../production.mjs';
import { parseAlignment, parseReview, poseRechecks } from '../review.mjs';
import { qualityFromEnv } from '../profile.mjs';

const pass = viewer();
const castPass = castFrames => JSON.stringify({ ...JSON.parse(alignment), castFrames });
const metrics = { times: Array.from({ length: 24 }, (_, i) => i), layoutFrames: [] };
const repair = JSON.stringify({ ...JSON.parse(pass), verdict: 'repair', observation: 'Tay rời khỏi vật trong lúc nhấc.',
  issues: ['0.5s: Căn bàn tay theo quai cốc.'] });

test('blind verdicts must be consistent and bounded', () => {
  for (const invalid of ['OK', 'null', '', '{}', '[]', 'pass', pass + ' trailing', JSON.stringify({
    ...JSON.parse(pass), other: 'data',
  }), repair.replace('repair', 'pass'), pass.replace('pass', 'repair'), pass.replace('pass', 'unavailable'),
  pass.replace(/"Vật.*?"/, '" "'), repair.replace('Căn', 'x'.repeat(500))]) {
    assert.throws(() => parseReview(invalid, metrics), { code: 'VIDEO_REVIEW' });
  }
  assert.equal(parseReview(pass, metrics).verdict, 'pass');
  assert.equal(parseReview(repair, metrics).verdict, 'repair');
});

test('only an explicit alignment repair can request fact checking', async () => {
  const schema = JSON.parse(await readFile(new URL('../alignment.schema.json', import.meta.url)));
  assert.ok(schema.required.includes('needsResearch'));
  assert.deepEqual(schema.properties.needsResearch, { type: 'boolean' });
  const comparison = { visual: JSON.parse(pass), request: 'Giải thích', duration: 1 };
  const parse = fields => parseAlignment(JSON.stringify({ ...JSON.parse(alignment), ...fields }), comparison);
  const gap = { verdict: 'repair', issues: ['Mốc thời gian sai.'], needsResearch: true, inspectTimes: [] };
  assert.equal(parse({}).needsResearch, false);
  assert.equal(parse({ needsResearch: false }).verdict, 'pass');
  assert.equal(parse(gap).needsResearch, true);
  assert.equal(parse({ ...gap, needsResearch: false }).needsResearch, false);
  for (const invalid of [
    { needsResearch: true }, { verdict: 'inspect', inspectTimes: [0.5], needsResearch: true },
    { ...gap, issues: [] }, { ...gap, extra: 'ignored?' },
    ...[null, 0, 1, 'false', 'true', {}, []].map(needsResearch => ({ ...gap, needsResearch })),
  ]) assert.throws(() => parse(invalid), { code: 'VIDEO_REVIEW' });
  for (const needsResearch of [true, false]) {
    assert.throws(() => parseReview(JSON.stringify({ ...JSON.parse(repair), needsResearch }), metrics),
      { code: 'VIDEO_REVIEW' });
  }
});

const options = { skip: !['ffprobe', 'ffmpeg'].every(cmd =>
  /^\s*fd\s*$/m.test(spawnSync(cmd, ['-protocols'], { encoding: 'utf8' }).stdout)) ||
  !spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout?.includes('libx264 ') };

function movie(source) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-c:v', 'libx264',
    '-preset', 'ultrafast', '-threads', '1', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  assert.equal(r.status, 0, r.stderr.toString());
  return r.stdout;
}

const alternate = () => movie('testsrc2=s=256x144:r=24:d=1,hflip');

async function setup(t) {
  const jobDir = await mkdtemp(join(tmpdir(), 'qa-workflow-'));
  t.after(() => rm(jobDir, { recursive: true, force: true }));
  const controller = new AbortController();
  const job = { jobDir, model: 'artist', mode: 'video', signal: controller.signal,
    text: '--silent Phim bí mật', history: [{ user: 'bí mật' }] };
  const args = { quality: qualityFromEnv({ VIDEO_MIN_SHORT_SIDE: '144' }) };
  const good = movie('testsrc2=s=256x144:r=24:d=1');
  const output = async (phase, data = good) => {
    await writeFile(join(jobDir, 'film.md'), 'Action plan');
    await writeFile(join(jobDir, phase + '.mp4'), data);
    return phase;
  };
  return { job, args, output, good, controller };
}

test('track live stages in order for on-demand status', options, async t => {
  const { job, args, output } = await setup(t);
  const stages = [];
  await produceVideo(job, {
    ...args,
    onStage: label => stages.push(label),
    agent: async ({ mode, phase }) => {
      const action = mode === 'alignment' ? 'đối chiếu nội dung ' : mode === 'review' ? 'duyệt hình ' : 'dựng ';
      assert.equal(stages.at(-1), action + (phase === 'draft' ? 'bản nháp' : 'bản cuối'));
      return mode === 'alignment' ? alignment : mode === 'review' ? pass : output(phase);
    },
  });
  assert.deepEqual(stages, [
    'chuẩn bị công cụ',
    'dựng bản nháp', 'kiểm tra kỹ thuật bản nháp', 'duyệt hình bản nháp', 'đối chiếu nội dung bản nháp',
    'dựng bản cuối', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối', 'đối chiếu nội dung bản cuối',
  ]);
});

test('a cancellation at the review boundary does not start another agent', options, async t => {
  const { job, args, output, controller } = await setup(t);
  const modes = [];
  await assert.rejects(produceVideo(job, {
    ...args,
    onStage(label) { if (label === 'duyệt hình bản nháp') controller.abort(); },
    agent({ mode, phase }) {
      modes.push(mode);
      return mode === 'review' ? pass : output(phase);
    },
  }), { name: 'AbortError' });
  assert.deepEqual(modes, ['video']);
});

test('technical repair, independent review, final repair and exact upload snapshot', options, async t => {
  const { job, args, output, good } = await setup(t);
  const bad = movie('color=black:s=256x144:r=24:d=1');
  const sequence = [], stages = [];
  args.onStage = label => stages.push(label);
  const result = await produceVideo(job, { ...args, reviewModel: 'viewer', agent: async call => {
    const { mode, phase, model, feedback } = call;
    if (mode === 'alignment') {
      assert.equal(model, 'artist');
      for (const prop of ['jobDir', 'history', 'sheet', 'feedback', 'hasImage']) assert.ok(!(prop in call));
      assert.equal(call.comparison.request, job.text);
      assert.equal(call.comparison.lines, null);
      assert.deepEqual(call.comparison.visual, JSON.parse(pass));
      return alignment;
    }
    sequence.push(mode === 'review' ? 'check' : phase);
    if (mode === 'review') {
      assert.equal(model, 'viewer');
      for (const prop of ['jobDir', 'history', 'text', 'feedback', 'hasImage']) assert.ok(!(prop in call));
      assert.equal(call.sheet.readUInt16BE(), 0xffd8);
      if (sequence.length === 5) return repair;
      if (phase === 'final') await output('final', bad);
      return pass;
    }
    assert.equal(model, 'artist');
    if (sequence.length === 1) {
      await output('final', bad);
      return output('draft', bad);
    }
    await assert.rejects(lstat(join(job.jobDir, phase + '.mp4')), { code: 'ENOENT' });
    if (phase === 'draft') {
      assert.match(feedback.issues.join(' '), /đen/);
      assert.deepEqual(await readFile(join(job.jobDir, feedback.previous)), bad);
    } else if (sequence.length === 4) {
      assert.equal(feedback.verdict, 'pass');
      return output(phase, alternate());
    } else assert.deepEqual(feedback.issues, JSON.parse(repair).issues);
    return output(phase);
  } });
  assert.deepEqual(sequence, ['draft', 'draft', 'check', 'final', 'check', 'final', 'check']);
  assert.deepEqual(stages, [
    'chuẩn bị công cụ', 'dựng bản nháp', 'kiểm tra kỹ thuật bản nháp',
    'sửa bản nháp lần 1', 'kiểm tra kỹ thuật bản nháp', 'duyệt hình bản nháp', 'đối chiếu nội dung bản nháp',
    'dựng bản cuối', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối',
    'sửa bản cuối lần 1', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối', 'đối chiếu nội dung bản cuối',
  ]);
  assert.equal(result.answer, 'final');
  assert.deepEqual(Buffer.from(await result.clip.arrayBuffer()), good);
  const report = JSON.parse(await readFile(join(job.jobDir, 'qa-final-2.json'), 'utf8'));
  assert.equal(report.verdict, 'pass');
  assert.equal(report.metrics.frames, 24);
});

test('an unchanged last repair cannot turn a rejection into a pass from a second reviewer', options, async t => {
  const { job, args, output, good } = await setup(t);
  args.quality.repairs = 1;
  const calls = [];
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase, resume }) => {
    calls.push(mode);
    if (mode === 'review') return calls.length === 2 ? repair : pass;
    if (mode === 'alignment') return alignment;
    if (resume) await writeFile(join(job.jobDir, 'review-times.json'), '[0.25]');
    return output(phase);
  } }), error => {
    assert.ok(error instanceof ReplanRequired);
    assert.equal(error.code, 'VIDEO_QUALITY');
    assert.match(error.failure.issues[0], /vẫn giống/);
    assert.deepEqual(error.failure, {
      phase: 'draft', code: 'VIDEO_QUALITY', fingerprint: createHash('sha256').update(good).digest('hex'),
      issues: [error.failure.issues[0], ...JSON.parse(repair).issues],
    });
    return true;
  });
  assert.deepEqual(calls, ['video', 'review', 'video']);
});

test('another plan cannot pass a rejected final by changing only its sampling hints', options, async t => {
  const first = await setup(t);
  first.args.quality.repairs = 0;
  const failures = [];
  await assert.rejects(produceVideo(first.job, { ...first.args, agent: async ({ mode, phase }) => {
    if (mode === 'video') return first.output(phase);
    if (mode === 'review') return pass;
    return phase === 'draft' ? alignment : JSON.stringify({ ...JSON.parse(alignment), verdict: 'repair',
      issues: ['Làm rõ cú chốt.\nXem /tmp/private/file.png'] });
  } }), error => {
    assert.ok(error instanceof ReplanRequired);
    assert.equal(error.failure.phase, 'final');
    assert.deepEqual(error.failure.issues, ['Làm rõ cú chốt. Xem […]']);
    assert.doesNotMatch(JSON.stringify(error.failure), /bí mật|private|qa-|observation|metrics/);
    failures.push(JSON.parse(JSON.stringify(error.failure)));
    return true;
  });
  const next = await setup(t);
  next.job.recovery = { failures };
  const calls = [];
  await assert.rejects(produceVideo(next.job, { ...next.args, agent: async call => {
    calls.push(call.phase + ':' + call.mode);
    if (call.mode === 'video') {
      if (call.phase === 'final') await writeFile(join(next.job.jobDir, 'review-times.json'), '[0.25]');
      return next.output(call.phase, first.good);
    }
    assert.equal(call.recovery, undefined);
    return call.mode === 'review' ? pass : alignment;
  } }), error => {
    assert.ok(error instanceof ReplanRequired);
    assert.equal(error.failure.fingerprint, failures[0].fingerprint);
    assert.match(error.failure.issues.join(' '), /vẫn giống.*cú chốt/);
    return true;
  });
  assert.deepEqual(calls, ['draft:video', 'draft:review', 'draft:alignment', 'final:video']);
  assert.match(await readFile(join(next.job.jobDir, 'qa-final-1.json'), 'utf8'), /vẫn giống/);
});

for (const phase of ['draft', 'final']) {
  test(phase + ' factual gaps are recorded and sent straight to replanning, never to a local repair', options, async t => {
    const { job, args, output, good } = await setup(t);
    const calls = [];
    const issues = ['Ngày ra mắt mâu thuẫn giữa hai nguồn.'];
    job.sources = 'private evidence';
    let failure;
    await assert.rejects(produceVideo(job, { ...args, agent: async call => {
      calls.push(call.mode);
      if (call.mode === 'video') return output(call.phase);
      if (call.mode === 'review') return pass;
      assert.equal(call.mode, 'alignment');
      assert.equal(call.comparison.sources, job.sources);
      if (call.phase !== phase) return alignment;
      return JSON.stringify({ ...JSON.parse(alignment), verdict: 'repair', outcome: 'contradicted',
        observation: 'private observation', needsResearch: true, issues, inspectTimes: [] });
    } }), error => {
      assert.ok(error instanceof ReplanRequired);
      failure = error.failure;
      assert.deepEqual(failure, { code: 'VIDEO_QUALITY', phase, needsResearch: true, issues,
        fingerprint: createHash('sha256').update(good).digest('hex') });
      return true;
    });
    assert.deepEqual(calls, Array(phase === 'draft' ? 1 : 2).fill(['video', 'review', 'alignment']).flat());
    const qa = JSON.parse(await readFile(join(job.jobDir, 'qa-' + phase + '-1.json')));
    assert.equal(qa.needsResearch, true);
    assert.equal(qa.alignment.needsResearch, true);
    assert.equal(qa.verdict, 'repair');
    assert.ok(qa.reviewRetriesLeft > 0);
    if (phase === 'draft') {
      const next = await setup(t);
      next.job.recovery = { failures: [failure] };
      const attempts = [];
      await assert.rejects(produceVideo(next.job, { ...next.args, agent: async call => {
        attempts.push(call.mode);
        return next.output(call.phase, good);
      } }), error => error instanceof ReplanRequired && error.failure.needsResearch === true);
      assert.deepEqual(attempts, ['video']);
    }
  });
}

test('exhausted file and audio checks preserve their failure codes for replanning', options, async t => {
  for (const code of ['VIDEO_PLAN', 'VIDEO_FILE', 'VIDEO_TOO_LARGE', 'VIDEO_SCRIPT', 'VIDEO_NARRATION']) {
    const { job, args, output } = await setup(t);
    args.quality.repairs = 0;
    if (code === 'VIDEO_SCRIPT' || code === 'VIDEO_NARRATION') job.text = 'Có lời kể.';
    await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
      if (mode === 'review') return pass;
      if (mode === 'alignment') return alignment;
      if (code === 'VIDEO_PLAN') return 'missing plan';
      if (code === 'VIDEO_FILE') return output(phase, 'invalid bytes');
      if (code === 'VIDEO_NARRATION') await writeFile(join(job.jobDir, 'lines.txt'), 'Lời kể.');
      await output(phase);
      if (code === 'VIDEO_TOO_LARGE') await truncate(join(job.jobDir, phase + '.mp4'), 50_000_001);
      return phase;
    } }), error => {
      assert.ok(error instanceof ReplanRequired);
      assert.equal(error.code, code);
      assert.equal(error.failure.code, code);
      assert.equal(error.failure.phase, code === 'VIDEO_NARRATION' ? 'final' : 'draft');
      assert.ok(error.failure.issues.length);
      return true;
    });
  }
});

test('a directory blocking the MP4 output forces a clean workspace', options, async t => {
  const { job, args } = await setup(t);
  await assert.rejects(produceVideo(job, { ...args, agent: async () => {
    await writeFile(join(job.jobDir, 'film.md'), 'Test');
    await mkdir(join(job.jobDir, 'draft.mp4'));
    return 'broken export';
  } }), error => error instanceof ReplanRequired && error.code === 'VIDEO_FILE');
});

test('unavailable tools or an agent crash do not request another creative direction', options, async t => {
  const { job, args } = await setup(t);
  for (const answer of ['VOICE_UNAVAILABLE', 'VOICE_UNSUPPORTED', 'IMAGE_UNSUPPORTED']) {
    assert.deepEqual(await produceVideo(job, { ...args, agent: () => answer }), { answer });
  }
  const failed = Object.assign(new Error('Agent failed'), { code: 'VIDEO_QUALITY' });
  await assert.rejects(produceVideo(job, { ...args, agent() { throw failed; } }), error => error === failed);
});

test('the final cannot silently switch aspect ratio or skip the draft', options, async t => {
  const { job, args, output } = await setup(t);
  const tall = movie('testsrc2=s=144x256:r=24:d=1');
  args.quality.repairs = 0;
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
    if (mode === 'alignment') return alignment;
    if (mode !== 'review') return output(phase, phase === 'final' ? tall : undefined);
    assert.equal(phase, 'draft');
    return pass;
  } }), { code: 'VIDEO_QUALITY' });
  assert.match(await readFile(join(job.jobDir, 'qa-final-1.json'), 'utf8'), /tỷ lệ/);
});

for (const problem of ['malformed', 'abort', 'unavailable']) {
  test('stop before final render on ' + problem + ' review', options, async t => {
    const { job, args, output, controller } = await setup(t);
    let calls = 0;
    await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
      calls++;
      if (mode === 'video') return output(phase);
      if (problem === 'abort') controller.abort();
      if (problem === 'unavailable') throw new Error('private');
      return problem === 'malformed' ? 'PASS' : pass;
    } }), problem === 'abort' ? { name: 'AbortError' } : { code: 'VIDEO_REVIEW' });
    assert.equal(calls, problem === 'abort' ? 2 : 2 + args.quality.repairs);
  });
}

test('a generic pass, duplicate evidence or uncovered layout window cannot clear a moving film', () => {
  const source = JSON.parse(pass);
  const { evidence } = source;
  const risk = { ...metrics, layoutFrames: [11, 16] };
  for (const entries of [[], [evidence[0], evidence[0], evidence[2]], [...evidence, null],
    evidence.map(item => ({ ...item, visible: 'Đẹp' })), [...evidence, { frame: 25, visible: 'Ngoài phim.' }]]) {
    assert.throws(() => parseReview(JSON.stringify({ ...source, evidence: entries }), metrics), { code: 'VIDEO_REVIEW' });
  }
  assert.throws(() => parseReview(pass, risk), { code: 'VIDEO_REVIEW' });
  const focused = JSON.stringify({ ...source, evidence: [...evidence,
    { frame: 11, visible: 'Đặt tay sát cốc.' }, { frame: 16, visible: 'Nhấc cốc.' }] });
  assert.equal(parseReview(focused, risk).verdict, 'pass');
  for (const staging of ['panels', 'still', 'unclear']) {
    const reply = JSON.stringify({ ...source, staging, evidence: [evidence[0]] });
    assert.equal(parseReview(reply, risk).verdict, 'repair');
    assert.equal(parseReview(reply, risk, true).verdict, staging === 'unclear' ? 'repair' : 'pass');
  }
});

test('a swapped recipient forces a draft repair and a new independent review before delivery', options, async t => {
  const { job, args, output } = await setup(t);
  job.text = '--silent Người áo xanh đưa cốc cho người áo đỏ.';
  const seen = [];
  const result = await produceVideo(job, { ...args, agent: async call => {
    seen.push(call.mode);
    if (call.mode === 'review') return pass;
    if (call.mode === 'alignment') {
      if (seen.length !== 3) return alignment;
      return JSON.stringify({ ...JSON.parse(alignment), outcome: 'contradicted',
        observation: 'Ở cuối phim, cốc lại nằm trong tay người áo xanh.' });
    }
    if (seen.length === 4) {
      assert.equal(call.feedback.verdict, 'repair');
      assert.equal(call.feedback.alignment.outcome, 'contradicted');
      assert.match(call.feedback.issues[0], /người áo xanh/);
      assert.equal(call.feedback.previous, 'previous-draft.mp4');
    }
    return output(call.phase, seen.length === 1 ? alternate() : undefined);
  } });
  assert.ok(result.clip);
  assert.deepEqual(seen, Array(3).fill(['video', 'review', 'alignment']).flat());
  const log = JSON.parse(await readFile(join(job.jobDir, 'qa-draft-1.json'), 'utf8'));
  assert.equal(log.verdict, 'repair');
  assert.equal(log.alignment.outcome, 'contradicted');
  assert.ok(!JSON.stringify(log).includes(job.text));
});

test('even an approved draft cannot authorize a contradictory final or a malformed comparison', options, async t => {
  for (const [reply, code] of [
    [JSON.stringify({ ...JSON.parse(alignment), action: 'missing' }), 'VIDEO_QUALITY'],
    [JSON.stringify({ ...JSON.parse(alignment), verdict: 'repair', issues: ['Sửa kết cảnh.'] }), 'VIDEO_QUALITY'],
    [JSON.stringify({ ...JSON.parse(alignment), needsResearch: true }), 'VIDEO_ALIGNMENT'],
    [pass, 'VIDEO_ALIGNMENT'], ['OK', 'VIDEO_ALIGNMENT'],
  ]) {
    const { job, args, output } = await setup(t);
    args.quality.repairs = 0;
    await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
      if (mode === 'review') return pass;
      if (mode === 'alignment') return phase === 'draft' ? alignment : reply;
      return output(phase);
    } }), { code });
  }
});

test('narrated jobs cannot skip the actual script and never show it to the blind reviewer', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.repairs = 1;
  job.text = 'Chuyển cốc.';
  const line = 'Một lời đọc riêng tư.';
  const calls = [];
  await assert.rejects(produceVideo(job, { ...args, agent: async call => {
    calls.push(call.mode);
    if (call.mode === 'video') {
      if (call.resume) {
        assert.match(call.feedback.issues.join(' '), /lines\.txt/);
        await writeFile(join(job.jobDir, 'lines.txt'), line);
      }
      return output(call.phase);
    }
    if (call.mode === 'review') {
      assert.ok(!JSON.stringify(call).includes(line));
      return pass;
    }
    assert.equal(call.comparison.lines, line);
    return JSON.stringify({ ...JSON.parse(alignment), action: 'unclear' });
  } }), { code: 'VIDEO_QUALITY' });
  assert.deepEqual(calls, ['video', 'video', 'review', 'alignment']);
  assert.ok(!(await readFile(join(job.jobDir, 'qa-draft-2.json'), 'utf8')).includes(line));
});

test('documentary retelling uses normalized words and sends necessary script fixes back to the outline', options, async t => {
  if (!spawnSync('ffmpeg', ['-encoders']).stdout?.toString().includes(' aac ') ||
      spawnSync('python3', ['--version']).status !== 0) return t.skip('Requires Python and AAC');
  const { job, args, output } = await setup(t);
  job.section = true;
  job.text = 'Giả thuyết cần xác minh trước khi đăng.';
  job.narrator = 'Adam';
  job.narrationLanguage = 'vi';
  job.strategy = { groups: { production: {}, audience: {
    level: 'specialist', comprehension: 'strict', maxSentenceWords: 5,
  } } };
  const line = 'GPU có thể giảm thêm 10%.';
  const spoken = 'GPU có thể giảm thêm mười phần trăm.';
  await mkdir(join(job.jobDir, 'voice'));
  for (const [name, value] of Object.entries({
    'lines.txt': line, 'voice/00.txt': line, 'voice/00.spoken.txt': spoken, 'voice/00.voice': 'Adam',
  })) await writeFile(join(job.jobDir, name), value);
  const ffmpeg = (...params) => {
    const result = spawnSync('ffmpeg', ['-v', 'error', ...params], { cwd: job.jobDir });
    assert.equal(result.status, 0, result.stderr.toString());
  };
  const calls = [];
  const answer = { ...JSON.parse(retell), main: 'Chưa rõ mức giảm áp dụng cho điều gì.',
    unclear: [{ line: 1, question: 'Giảm chi phí hay mức dùng điện?' }] };
  await assert.rejects(produceVideo(job, { ...args, agent: async call => {
    calls.push(call.mode);
    if (call.mode === 'video') {
      if (call.phase === 'draft') return output(call.phase);
      ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=305:r=48000:d=1', 'narration.wav');
      ffmpeg('-i', 'draft.mp4', '-i', 'narration.wav', '-c:v', 'copy', '-c:a', 'aac', 'final.mp4');
      return 'done';
    }
    if (call.mode === 'review') {
      assert.ok(!JSON.stringify(call).includes('GPU'));
      return pass;
    }
    if (call.mode === 'retell') {
      assert.equal(call.level, 'specialist');
      assert.deepEqual(call.narration, [spoken]);
      assert.ok(!JSON.stringify(call).includes(job.text));
      return JSON.stringify(answer);
    }
    if (call.phase === 'draft') return alignment;
    assert.deepEqual(call.comparison.retell, answer);
    assert.equal(call.comparison.lines, line);
    assert.equal(call.comparison.section, true);
    return JSON.stringify({ ...JSON.parse(alignment), verdict: 'repair', comprehension: 'revise-words',
      needsResearch: true, issues: ['Xác minh đại lượng được so sánh và nêu rõ đại lượng đó trong lời kể.'] });
  } }), error => error instanceof ReplanRequired && error.failure.needsOutline && error.failure.needsResearch);
  assert.deepEqual(calls, ['video', 'review', 'alignment', 'video', 'review', 'retell', 'alignment']);
  const qa = JSON.parse(await readFile(join(job.jobDir, 'qa-final-1.json')));
  assert.deepEqual(qa.retell, answer);
  assert.equal(qa.audit.blocking, 0);
  assert.equal(qa.audit.issues[0].blocking, false);
});

test('cancellation at content comparison stops the next agent', options, async t => {
  const { job, args, controller, output } = await setup(t);
  const calls = [];
  await assert.rejects(produceVideo(job, { ...args,
    onStage(label) { if (label.startsWith('đối chiếu')) controller.abort(); },
    agent: async ({ mode, phase }) => {
      calls.push(mode);
      return mode === 'review' ? pass : output(phase);
    },
  }), { name: 'AbortError' });
  assert.deepEqual(calls, ['video', 'review']);
});

test('a story-correct pass with stick limbs requires a redraw in both draft and final', options, async t => {
  const { job, args, output } = await setup(t);
  job.profile = 'storytime';
  job.text = '--still --silent Làm theo nội dung kịch bản cũ.';
  job.history = [{ user: 'Vẽ người que.' }];
  const draws = { draft: 0, final: 0 };
  const first = alternate();
  const result = await produceVideo(job, { ...args, agent: async call => {
    const { mode, phase, feedback } = call;
    if (mode === 'video') {
      assert.equal(call.profile, job.profile);
      if (draws[phase]++) {
        assert.equal(feedback.verdict, 'repair');
        assert.equal(feedback.characterForm, 'stick');
        assert.match(feedback.issues.join(' '), /hình khối/);
      }
      return output(phase, draws[phase] === 1 ? first : undefined);
    }
    if (mode === 'review') {
      assert.ok(!('profile' in call || 'history' in call || 'comparison' in call));
      return JSON.stringify({ ...JSON.parse(pass), characterForm: draws[phase] === 1 ? 'stick' : 'solid' });
    }
    assert.equal(call.comparison.profile.characterStyle, job.profile);
    assert.ok(call.comparison.profile.review.includes('cú chốt'));
    assert.equal(call.comparison.request, job.text);
    assert.ok(!('history' in call.comparison));
    return alignment;
  } });
  assert.ok(result.clip);
  assert.deepEqual(draws, { draft: 2, final: 2 });
  for (const phase of ['draft', 'final']) {
    const report = JSON.parse(await readFile(join(job.jobDir, 'qa-' + phase + '-2.json'), 'utf8'));
    assert.equal(report.profile, job.profile);
  }
});

test('character review respects object-only films and directly requested styles', () => {
  const profile = { characterStyle: 'editorial', characterDesign: 'nhân vật có hình khối' };
  const check = (characterForm, request, style) => parseAlignment(
    JSON.stringify({ ...JSON.parse(alignment), style }), { visual: { characterForm }, profile, request },
  ).verdict;
  assert.equal(check('no-human', 'Chỉ vẽ chiếc lá.', 'match'), 'pass');
  assert.equal(check('solid', 'Cận mặt cô giáo.', 'match'), 'pass');
  assert.equal(check('solid', 'Vẽ theo bút pháp khác.', 'mismatch'), 'repair');
  assert.equal(check('stick', 'Không vẽ người que.', 'match'), 'repair');
  assert.equal(check('stick', '', 'requested-stick'), 'repair');
  assert.equal(check('stick', 'Dùng người que trong phim này.', 'requested-stick'), 'pass');
  assert.throws(() => check('solid', 'Suối', 'something-else'), { code: 'VIDEO_REVIEW' });
  assert.throws(() => parseReview(pass.replace('solid', 'unknown'), metrics), { code: 'VIDEO_REVIEW' });
});

test('moving typography or atmosphere uses its own rubric and still needs visible evidence', () => {
  for (const [format, staging] of [['atmosphere', 'composition'], ['abstract', 'composition'],
    ['typography', 'sequence'], ['explainer', 'sequence'], ['walkthrough', 'sequence']]) {
    const result = { ...JSON.parse(pass), staging, inspectTimes: [] };
    assert.equal(parseReview(JSON.stringify(result), metrics, false, format).verdict, 'pass');
    assert.equal(parseReview(JSON.stringify(result), metrics, false, 'narrative').verdict, 'repair');
    assert.equal(parseReview(JSON.stringify({ ...result, staging: 'still' }), metrics, false, format).verdict, 'repair');
    assert.throws(() => parseReview(JSON.stringify({ ...result, evidence: [] }), metrics, false, format));
  }
});

test('inspection requests accept only bounded in-range timestamps and cannot pass', () => {
  for (const inspectTimes of [[], [1, 1], [-1], [4], [1, 2, 3, 3.5, 3.9], ['1'], ['read file']]) {
    const request = { ...JSON.parse(pass), verdict: 'inspect', inspectTimes };
    assert.throws(() => parseReview(JSON.stringify(request), { ...metrics, duration: 4 }));
  }
  assert.throws(() => parseReview(JSON.stringify({ ...JSON.parse(pass), inspectTimes: [1] }), { ...metrics, duration: 4 }));
  assert.throws(() => parseReview(pass, { ...metrics, focusFrames: [5] }));
});

test('a repeated request to inspect the same frames becomes actionable repair feedback', options, async t => {
  const { job, args, output } = await setup(t);
  let requests = 0, repairs = 0;
  const result = await produceVideo(job, { ...args, agent: async call => {
    if (call.mode === 'alignment') return alignment;
    if (call.mode === 'review') {
      if (repairs || call.phase === 'final') return pass;
      const times = ++requests === 1 ? [0.25, 0.5] : [0.5, 0.25];
      return JSON.stringify({ ...JSON.parse(pass), verdict: 'inspect', inspectTimes: times, observation: 'Tay bị che.' });
    }
    if (call.phase === 'draft' && call.resume) {
      repairs++;
      assert.equal(call.feedback.verdict, 'repair');
      assert.match(call.feedback.issues[0], /0\.5s.*0\.25s.*Tay bị che/);
      assert.equal(call.feedback.sheet, 'qa-draft-1-focus-1.jpg');
      return output(call.phase, alternate());
    }
    return output(call.phase);
  } });
  assert.ok(result.clip);
  assert.equal(requests, 2);
  assert.equal(repairs, 1);
});

test('an inconclusive alignment with no remaining checks requests a fresh direction', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.repairs = 0;
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
    if (mode === 'video') return output(phase);
    if (mode === 'review') return pass;
    return JSON.stringify({ ...JSON.parse(alignment), verdict: 'inspect', inspectTimes: [0.5],
      observation: 'Chưa thấy người nhận.' });
  } }), error => {
    assert.ok(error instanceof ReplanRequired);
    assert.equal(error.code, 'VIDEO_QUALITY');
    assert.match(error.failure.issues[0], /0\.5s.*người nhận/);
    return true;
  });
});

test('a failed focus sheet write remains a review error', options, async t => {
  const { job, args, output } = await setup(t);
  await writeFile(join(job.jobDir, 'qa-draft-1-focus-1.jpg'), 'occupied');
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
    if (mode === 'video') return output(phase);
    return JSON.stringify({ ...JSON.parse(pass), verdict: 'inspect', inspectTimes: [0.5] });
  } }), error => !(error instanceof ReplanRequired) && error.code === 'VIDEO_REVIEW');
});

test('a transient reviewer and invalid comparison retry only their own call on the same snapshot', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.repairs = 2;
  const modes = [];
  let prior;
  await produceVideo(job, { ...args, agent: async ({ mode, phase, sheet, retryHint }) => {
    modes.push(mode);
    if (mode === 'video') return output(phase);
    if (mode === 'review') {
      if (modes.length === 2) {
        prior = sheet;
        throw new Error('transient');
      }
      if (phase === 'draft') {
        assert.equal(sheet, prior);
        assert.ok(retryHint);
      }
      return pass;
    }
    if (modes.length === 4) return '{}';
    return alignment;
  } });
  assert.deepEqual(modes, ['video', 'review', 'review', 'alignment', 'alignment', 'video', 'review', 'alignment']);
});

for (const requester of ['review', 'alignment']) {
  test(requester + ' may request more samples without rewriting the movie or sharing the brief with the viewer', options, async t => {
    const { job, args, output } = await setup(t);
    job.direction = { format: 'narrative', brief: 'secret brief', effort: 'high' };
    job.storyText = 'secret story';
    job.previousBrief = 'secret previous brief';
    job.referenceSummary = 'secret photo';
    job.sources = 'secret sources';
    job.runtime = { test: true };
    job.history = [{ user: 'unrelated request' }];
    const film = movie('testsrc2=s=256x144:r=24:d=3');
    let asked = false, renders = 0;
    const result = await produceVideo(job, { ...args, agent: async call => {
      assert.equal(call.runtime, job.runtime);
      assert.equal(call.effort, 'high');
      if (call.mode === 'video') {
        renders++;
        await writeFile(join(job.jobDir, 'review-times.json'), '[1.25]');
        return output(call.phase, film);
      }
      if (call.mode === 'review') {
        assert.ok(!JSON.stringify({ ...call, sheet: null }).includes('secret'));
        if (!asked) assert.ok(call.metrics.times.includes(1.25));
      } else {
        for (const key of ['storyText', 'referenceSummary', 'sources', 'previousBrief']) assert.equal(call.comparison[key], job[key]);
        assert.equal(call.comparison.brief, job.direction.brief);
        assert.ok(!JSON.stringify(call).includes('unrelated request'));
      }
      const answer = call.mode === 'review' ? pass : alignment;
      if (!asked && call.mode === requester) {
        asked = true;
        return JSON.stringify({ ...JSON.parse(answer), verdict: 'inspect', inspectTimes: [0.5] });
      }
      if (call.mode === 'alignment') return answer;
      const { focusFrames, times } = call.metrics;
      if (asked && call.phase === 'draft') assert.deepEqual(focusFrames.map(n => times[n - 1]), [0.5]);
      const frames = new Set([1, times.findIndex(time => time >= 1.45) + 1, times.length, ...focusFrames]);
      return JSON.stringify({ ...JSON.parse(pass), evidence: [...frames].map(frame => ({ frame, visible: 'Cảnh ' + frame })) });
    } });
    assert.ok(result.clip);
    assert.equal(renders, 2);
    const log = JSON.parse(await readFile(join(job.jobDir, 'qa-draft-1.json')));
    assert.equal(log.sheet, 'qa-draft-1-focus-1.jpg');
    assert.ok(!JSON.stringify(log).includes('secret'));
  });
}

test('repeated identical rejected output stops before consuming a long repair budget', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.repairs = 6;
  let renders = 0;
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
    if (mode === 'review') return repair;
    renders++;
    return output(phase);
  } }), { code: 'VIDEO_QUALITY' });
  assert.equal(renders, 2);
  assert.match(await readFile(join(job.jobDir, 'qa-draft-2.json'), 'utf8'), /vẫn giống/);
});

test('a solid figure cannot pass with defects in identity, expression, anatomy, figure, hands, support, contact or continuity', () => {
  const base = JSON.parse(pass);
  const review = (patch, pages = metrics, cast = 'none') =>
    parseReview(JSON.stringify({ ...base, ...patch }), pages, false, 'narrative', cast);
  const row = base.characterChecks[0];
  const pages = { ...metrics, extraTimes: [[1.2, 3.2], [13.7, 21.9]] };
  for (const aspect of ['identity', 'face', 'anatomy', 'figure', 'hands', 'support', 'contact', 'continuity']) {
    const bad = { ...row, frame: 27, [aspect]: 'defect', visible: 'Hông lơ lửng.' };
    const result = review({ characterChecks: [bad] }, pages);
    assert.equal(result.verdict, 'repair');
    assert.match(result.issues[0], /13\.7s .*Hông lơ lửng/);
    assert.deepEqual(poseRechecks(result, pages), [13.7]);
    const uncertain = review({ characterChecks: [{ ...bad, [aspect]: 'unclear' }] }, pages);
    assert.equal(uncertain.verdict, 'inspect');
    assert.deepEqual(uncertain.inspectTimes, [13.7]);
    assert.deepEqual(poseRechecks(uncertain, pages), [13.7]);
  }
  assert.throws(() => review({}, pages), { code: 'VIDEO_REVIEW' });
  const characterChecks = [25, 28].map(frame => ({ ...row, frame }));
  assert.equal(review({ characterChecks }, pages).verdict, 'pass');
  for (const invalid of [undefined, null, [], [row, row], [{ ...row, frame: 0 }], [{ ...row, frame: 25 }],
    [{ ...row, identityCount: 9 }], [{ ...row, identityCount: .5 }],
    [{ ...row, identity: undefined }], [{ ...row, face: 'fine' }],
    [{ ...row, contact: 'nice' }], [{ ...row, script: 'data' }], [{ ...row, visible: '' }],
    [{ ...row, anatomy: 'not-visible' }]]) {
    assert.throws(() => review({ characterChecks: invalid }), { code: 'VIDEO_REVIEW' });
  }
  const objects = { characterForm: 'no-human', handAction: 'not-visible', characterChecks: [] };
  assert.equal(review(objects).verdict, 'pass');
  assert.equal(review(objects, metrics, 'preview').verdict, 'repair');
  assert.equal(review({}, metrics, 'preview').verdict, 'repair');
  assert.equal(review({ characterChecks: [row, { ...row, frame: 24 }] }, metrics, 'preview').verdict, 'repair');
  assert.equal(parseReview(pass, metrics, true, 'other', 'preview').verdict, 'pass');
  assert.equal(review({ characterForm: 'unclear' }).verdict, 'repair');
  assert.equal(review({ castMatch: 'match', characterChecks: [{ ...row, identityCount: 0 }] },
    metrics, 'compare').verdict, 'repair');
  for (const castMatch of ['mismatch', 'unclear', 'not-applicable']) {
    assert.equal(review({ castMatch }, metrics, 'compare').verdict, 'repair');
  }
});

test('full figures need a coherent silhouette and visible support in the same tile', async () => {
  const schema = JSON.parse(await readFile(new URL('../review.schema.json', import.meta.url)));
  const specs = schema.properties.characterChecks.items;
  assert.ok(schema.required.includes('figureView') && specs.required.includes('figure'));
  assert.deepEqual(specs.properties.figure, specs.properties.anatomy);
  const base = { ...JSON.parse(pass), staging: 'still', handAction: 'not-visible' };
  const cropped = { ...base.characterChecks[0], hands: 'not-visible', contact: 'not-visible',
    continuity: 'not-visible', visible: 'Cận cảnh mặt và vai.' };
  const robe = { ...cropped, frame: 12, figure: 'ok', visible: 'Vai xuôi, tay áo rủ, tà che bàn chân.' };
  const seated = { ...robe, support: 'ok', visible: 'Lưng hơi nghiêng, hông tì lên ghế, đùi ngang.' };
  const feet = { ...cropped, frame: 24, support: 'ok', visible: 'Cận cảnh gót tì xuống sàn.' };
  const review = (figureView, characterChecks, characterForm = 'solid') => parseReview(
    JSON.stringify({ ...base, characterForm, figureView, characterChecks }), metrics, true, 'other', 'preview');
  assert.equal(review('supported', [cropped, seated]).verdict, 'pass');
  assert.equal(review('full', [robe]).verdict, 'pass');
  assert.equal(review('not-visible', [cropped]).verdict, 'pass');
  assert.equal(review('not-visible', [{ ...cropped, visible: 'Mèo nằm cuộn đuôi.' }], 'no-human').verdict, 'pass');
  for (const rows of [[cropped, robe, feet], [cropped, { ...seated, anatomy: 'not-visible' }]]) {
    const result = review('supported', rows);
    assert.equal(result.verdict, 'inspect');
    assert.deepEqual(result.inspectTimes, [11]);
  }
  for (const args of [['not-visible', [robe]], ['full', [robe], 'no-human'], ['transfer', [seated]],
    ['unknown', [robe]], [undefined, [robe]], ['full', [{ ...robe, figure: 'yes' }]],
    ['supported', [{ ...seated, figure: undefined }]]]) {
    assert.throws(() => review(...args), { code: 'VIDEO_REVIEW' });
  }
});

test('a weight shift needs distinct full poses in presentation order and a later continuity check', () => {
  const base = { ...JSON.parse(pass), figureView: 'transfer' };
  const pages = { ...metrics, extraTimes: [[4, 10]] };
  const before = { ...base.characterChecks[0], frame: 25, figure: 'ok', support: 'ok',
    continuity: 'not-visible', visible: 'Vai xuôi, hông trên chân phải.' };
  const after = { ...before, frame: 11, continuity: 'ok', visible: 'Tay vươn, hông chuyển sang chân trái.' };
  const review = (...characterChecks) => parseReview(JSON.stringify({ ...base, characterChecks }), pages);
  assert.equal(review(after, before).verdict, 'pass');
  assert.equal(review(after, before, { ...base.characterChecks[0], frame: 21 }).verdict, 'pass');
  for (const rows of [[before], [before, { ...after, figure: 'not-visible' }],
    [before, { ...after, continuity: 'not-visible' }], [before, { ...after, frame: 5 }],
    [before, { ...after, visible: '  Vai xuôi,   hông trên chân phải.' }],
    [{ ...before, continuity: 'ok' }, { ...after, continuity: 'not-visible' }]]) {
    const result = review(...rows);
    assert.equal(result.verdict, 'inspect');
    assert.deepEqual(result.inspectTimes, [4]);
  }
  const drift = { ...after, figure: 'defect', visible: 'Vai và tay trượt khỏi thân khi hông chuyển.' };
  const failed = review(before, drift);
  assert.equal(failed.verdict, 'repair');
  assert.match(failed.issues[0], /^10s .*tỷ lệ tay và chân.*trượt khỏi thân/);
  assert.deepEqual(poseRechecks(failed, pages), [10]);
});

test('a visible hand needs a pose check and a grip must show hand and contact together', async () => {
  const schema = JSON.parse(await readFile(new URL('../review.schema.json', import.meta.url)));
  const specs = schema.properties.characterChecks.items;
  assert.ok(schema.required.includes('handAction') && specs.required.includes('hands'));
  assert.deepEqual(specs.properties.hands, specs.properties.anatomy);
  const base = JSON.parse(pass);
  const held = base.characterChecks[0];
  const hidden = { ...held, frame: 2, hands: 'not-visible', contact: 'not-visible', visible: 'Cận cảnh mặt.' };
  const free = { ...held, contact: 'not-visible', visible: 'Bàn tay thả lỏng bên hông.' };
  const review = (handAction, ...characterChecks) => parseReview(
    JSON.stringify({ ...base, handAction, characterChecks }), metrics);
  assert.equal(review('grip', held, hidden).verdict, 'pass');
  assert.equal(review('visible', free).verdict, 'pass');
  assert.equal(review('not-visible', hidden).verdict, 'pass');
  for (const invalid of [
    ['grip', free, { ...hidden, contact: 'ok' }], ['visible', hidden], ['not-visible', free],
    ['visible', { ...free, hands: undefined }], ['grip', { ...held, hands: 'yes' }],
    ['invalid', held], [undefined, held],
  ]) assert.throws(() => review(...invalid), { code: 'VIDEO_REVIEW' });
});

test('a mirrored hand still touching the staff blocks cast and film approval at the offending time', () => {
  const base = JSON.parse(pass);
  const row = { ...base.characterChecks[0], frame: 12, hands: 'defect',
    visible: 'Tay phải giữ trượng, ngón cái đảo bên khi quay người.' };
  for (const cast of ['preview', 'compare', 'none']) {
    const result = parseReview(JSON.stringify({ ...base, castMatch: cast === 'compare' ? 'match' : 'not-applicable',
      characterChecks: [{ ...row, frame: 1, hands: 'ok', visible: 'Vua đứng thẳng cầm trượng.' }, row,
        { ...row, frame: 24, hands: 'ok', visible: 'Vua tựa trượng.' }] }), metrics, false, 'narrative', cast);
    assert.equal(result.verdict, 'repair');
    assert.match(result.issues[0], /^11s .*lòng bàn tay.*ngón cái đảo bên/);
    assert.deepEqual(poseRechecks(result, metrics), [11]);
  }
});

test('identity can be established by silhouette, even for a faceless still or an animal', async () => {
  const schema = JSON.parse(await readFile(new URL('../review.schema.json', import.meta.url)));
  const row = schema.properties.characterChecks.items;
  for (const field of ['identity', 'face']) {
    assert.ok(row.required.includes(field));
    assert.deepEqual(row.properties[field], row.properties.anatomy);
  }
  const base = JSON.parse(pass);
  const check = (characterForm, identity, face) => parseReview(JSON.stringify({ ...base, characterForm,
    characterChecks: [{ ...base.characterChecks[0], visible: 'Dáng gầy, lưng cao, bước dài.', identity, face }],
  }), metrics, true, 'other', 'preview');
  for (const form of ['solid', 'no-human']) {
    assert.equal(check(form, 'ok', 'not-visible').verdict, 'pass');
    assert.equal(check(form, 'not-visible', 'ok').verdict, 'repair');
    assert.match(check(form, 'defect', 'ok').issues[0], /tỷ lệ riêng/);
    assert.match(check(form, 'ok', 'defect').issues[0], /mí mắt/);
  }
});

test('cast alignment cites an identified tile for every role and accepts a shared shot', async () => {
  const schema = JSON.parse(await readFile(new URL('../alignment.schema.json', import.meta.url)));
  assert.ok(schema.required.includes('castFrames'));
  assert.equal(schema.properties.castFrames.maxItems, 8);
  const base = JSON.parse(pass);
  const row = base.characterChecks[0];
  const visual = parseReview(JSON.stringify({ ...base, characterChecks: [
    { ...row, frame: 1, identityCount: 2, visible: 'Người cao vai ngang cạnh người thấp lưng cong.' },
    { ...row, frame: 12, identityCount: 0, identity: 'not-visible', face: 'not-visible', visible: 'Bàn tay chạm cốc.' },
    { ...row, frame: 24, visible: 'Người thấp lưng cong cầm cốc lên.' },
  ] }), metrics, false, 'narrative', 'preview');
  const comparison = { phase: 'cast', cast: ['Người cao', 'Người thấp'], visual, request: 'Hai người trao cốc.' };
  const verify = frames => parseAlignment(castPass(frames), comparison);
  for (const frames of [[1, 24], [1, 1]]) assert.equal(verify(frames).verdict, 'pass');
  for (const frames of [undefined, [], [1], [1, 24, 1], [24, 24], [1, 12], [1, 13], [1, 25]]) {
    assert.equal(verify(frames).verdict, 'repair');
  }
  for (const frames of [null, '1', [0, 1], [1, 1.2], [1, '24'], Array(9).fill(1)]) {
    assert.throws(() => verify(frames), { code: 'VIDEO_REVIEW' });
  }
  for (const phase of ['draft', 'final']) {
    const movie = { ...comparison, phase };
    assert.equal(parseAlignment(alignment, movie).verdict, 'pass');
    assert.equal(parseAlignment(castPass([]), movie).verdict, 'pass');
    assert.throws(() => parseAlignment(castPass([1, 1]), movie), { code: 'VIDEO_REVIEW' });
  }
});

test('moving cast approval requires distinct poses through the transition in presentation order', () => {
  // The middle pose is on a later sheet. A very short preview still has room
  // for three observations, even if some thumbnails have the same timestamp.
  const tiles = { duration: 2, times: [0, 0.61, 0.7, 1, 1.3, 1.875], extraTimes: [[1, 1.24]], layoutFrames: [] };
  const base = JSON.parse(viewer(6));
  const check = (frame, visible, patch) => ({ ...base.characterChecks[0], frame, visible, ...patch });
  const start = check(1, 'Ngồi thẳng trên thảm.');
  const middle = check(7, 'Khuỷu tì xuống thảm.');
  const end = check(6, 'Gáy tựa gối.');
  const verdict = (characterChecks, patch) => parseReview(
    JSON.stringify({ ...base, characterChecks, ...patch }), tiles, false, 'other', 'preview').verdict;
  assert.equal(verdict([end, middle, start]), 'pass');
  assert.equal(verdict([start, check(3, 'Lưng nghiêng.'), end, middle]), 'pass');
  for (const rows of [
    [start, middle, check(8, 'Đầu gần gối.')], // nothing in the final third
    [start, { ...middle, anatomy: 'not-visible' }, end],
    [start, { ...middle, visible: '  Gáy   tựa gối. ' }, end],
    [start, ...[middle, end].map(row => ({ ...row, continuity: 'not-visible' }))],
    [check(2, 'Ngồi trên thảm.'), check(3, 'Tay đưa ra.'), end],
  ]) assert.equal(verdict(rows), 'repair');
  assert.equal(verdict([start, { ...middle, anatomy: 'defect' }, end]), 'repair');
  assert.equal(verdict([start, { ...middle, support: 'unclear' }, end]), 'inspect');
  assert.equal(verdict([check(1, 'Mèo khom chân.'), check(7, 'Lưng cong khi nhảy.'),
    check(6, 'Hai chân trước chạm đất.')], { characterForm: 'no-human' }), 'pass');
});

test('pose repairs require a character check on the pinned tile, ordinary inspections only need evidence', () => {
  const base = JSON.parse(pass);
  const focused = { ...metrics, focusFrames: [12] };
  const pinned = { ...focused, recheckFrames: [12] };
  assert.equal(parseReview(pass, focused).verdict, 'pass');
  assert.throws(() => parseReview(pass, pinned), { code: 'VIDEO_REVIEW' });
  const row = { ...base.characterChecks[0], frame: 12, support: 'ok', visible: 'Cả hai gót tì lên thảm.' };
  const verify = patch => parseReview(JSON.stringify({ ...base, characterChecks: [{ ...row, ...patch }] }), pinned);
  assert.equal(verify({}).verdict, 'pass');
  assert.equal(verify({ support: 'defect' }).verdict, 'repair');
  assert.equal(verify({ continuity: 'unclear' }).verdict, 'inspect');
  const poster = JSON.stringify({ ...base, staging: 'still', characterChecks: [row] });
  assert.equal(parseReview(poster, pinned, true, 'other', 'preview').verdict, 'pass');
});

function poseReply(call, changes = {}) {
  const { times, focusFrames, recheckFrames, layoutFrames, extraTimes } = call.metrics;
  const mid = times.findIndex(t => t >= times.at(-1) / 2) + 1;
  const frames = new Set([1, mid, times.length, ...focusFrames, ...layoutFrames]);
  const row = JSON.parse(pass).characterChecks[0];
  const poses = new Set([1, mid, times.length, ...recheckFrames]);
  let offset = times.length;
  for (const page of extraTimes) {
    frames.add(offset + 1);
    offset += page.length;
  }
  return JSON.stringify({ ...JSON.parse(pass), castMatch: call.castSheet ? 'match' : 'not-applicable',
    characterChecks: [...poses].map(frame => ({ ...row, frame, support: 'ok', visible: 'Tư thế ' + frame })),
    evidence: [...frames].map(frame => ({ frame, visible: 'Tư thế ' + frame })), ...changes });
}

test('approve a reusable cast before drafting and compare the original approved pixels throughout', options, async t => {
  const { job, args, output, good } = await setup(t);
  job.direction = { cast: ['A character in a teal shirt.'], format: 'narrative' };
  job.direction.scenes = [{ shot: 'Lift', mode: '3D', tools: ['bonedry', 'blender'], reason: 'Check contact' }];
  job.renderers = { blender: true, bonedry: true, forma: false, three: false };
  const expectedPlan = [{ ...job.direction.scenes[0], number: 1, omitted: [] }];
  const model = join(job.jobDir, 'cast.py');
  const preview = movie('testsrc2=s=256x144:r=24:d=3');
  const bad = movie('testsrc2=s=256x144:r=24:d=3,hflip');
  let castAttempts = 0, approvedSheet;
  const sequence = [];
  const result = await produceVideo(job, { ...args, agent: async call => {
    const { phase, mode } = call;
    sequence.push(phase + ':' + mode);
    if (mode === 'video') {
      assert.deepEqual(call.scenePlan, expectedPlan);
      assert.deepEqual(call.renderers, job.renderers);
      if (phase === 'cast') {
        assert.equal(call.resume, castAttempts > 0);
        if (castAttempts) {
          assert.match(call.feedback.issues[0], /điểm tựa/);
          assert.equal(call.feedback.previous, 'previous-cast.mp4');
        }
        await writeFile(model, 'RIG = ' + ++castAttempts);
        await writeFile(join(job.jobDir, 'cast-times.json'), '[1.25]');
        await writeFile(join(job.jobDir, 'draft.mp4'), bad);
        return output(phase, castAttempts === 1 ? bad : preview);
      }
      assert.ok(call.resume);
      if (phase === 'draft') {
        await assert.rejects(lstat(join(job.jobDir, 'draft.mp4')), { code: 'ENOENT' });
        assert.equal(call.feedback.phase, 'cast');
        await writeFile(join(job.jobDir, call.feedback.sheet), 'overwritten');
      }
      return output(phase);
    }
    assert.equal(call.scenePlan, undefined);
    assert.equal(call.renderers, undefined);
    if (mode === 'alignment') {
      assert.deepEqual(call.comparison.cast, job.direction.cast);
      assert.equal(call.comparison.phase, phase);
      assert.equal(call.comparison.lines, null);
      return phase === 'cast' ? castPass([1]) : alignment;
    }
    assert.equal(call.direction, undefined);
    if (phase === 'cast') {
      assert.equal(call.castSheet, undefined);
      assert.ok(call.metrics.times.includes(1.25));
      if (castAttempts === 1) return poseReply(call, {
        characterChecks: [{ ...JSON.parse(pass).characterChecks[0],
          frame: call.metrics.times.indexOf(1.25) + 1, support: 'defect' }],
      });
      assert.deepEqual(call.metrics.focusTimes, [1.25]);
      assert.deepEqual(call.metrics.recheckFrames, [call.metrics.times.indexOf(1.25) + 1]);
      approvedSheet = call.sheet;
    } else {
      assert.deepEqual(call.metrics.focusTimes, []);
      assert.equal(call.castSheet, approvedSheet);
    }
    return poseReply(call);
  } });
  assert.deepEqual(sequence, ['cast:video','cast:review','cast:video','cast:review','cast:alignment',
    'draft:video','draft:review','draft:alignment','final:video','final:review','final:alignment']);
  assert.deepEqual(Buffer.from(await result.clip.arrayBuffer()), good);
  const reports = await Promise.all(['cast-2', 'draft-1', 'final-1'].map(async s =>
    JSON.parse(await readFile(join(job.jobDir, 'qa-' + s + '.json')))));
  for (const report of reports) assert.deepEqual(report.scenePlan, expectedPlan);
  assert.match(reports[0].modelHash, /^[0-9a-f]{64}$/);
  assert.equal(new Set(reports.map(r => r.modelHash)).size, 1);
});

test('a missing cast source, model drift or a visually replaced character blocks delivery', options, async t => {
  const sample = movie('testsrc2=s=256x144:r=24:d=3');
  for (const problem of ['missing', 'modified', 'mismatch']) {
    const { job, args, output } = await setup(t);
    args.quality.repairs = 0;
    job.direction = { cast: ['Người đội mũ'] };
    const stages = [];
    await assert.rejects(produceVideo(job, { ...args, agent: async call => {
      stages.push(call.phase + ':' + call.mode);
      if (call.mode === 'video') {
        if ((problem !== 'missing' && call.phase === 'cast') ||
            (problem === 'modified' && call.phase === 'draft')) {
          await writeFile(join(job.jobDir, 'cast.mjs'), 'export const name = "' + call.phase + '"');
        }
        return output(call.phase, sample);
      }
      if (call.mode === 'alignment') return call.phase === 'cast' ? castPass([1]) : alignment;
      return poseReply(call, problem === 'mismatch' && call.phase === 'final' ? { castMatch: 'mismatch' } : {});
    } }), error => {
      assert.ok(error instanceof ReplanRequired);
      assert.equal(error.code, problem === 'mismatch' ? 'VIDEO_QUALITY' : 'VIDEO_CAST');
      return true;
    });
    assert.equal(stages.at(-1), { missing: 'cast:video', modified: 'draft:video', mismatch: 'final:review' }[problem]);
  }
});

test('supplementary pages reach reviewers, repair targets are checked again on draft and final', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.minFps = 8;
  const films = ['', ',hflip'].map(filter => movie("color=white:s=256x144:r=8:d=63,drawbox=x=30:y=10:w=60:h=60:c=red:t=fill:enable='lt(mod(t,4),2)'" + filter));
  let target;
  await produceVideo(job, { ...args, agent: async call => {
    if (call.mode === 'video') {
      if (call.feedback?.verdict === 'repair') {
        assert.deepEqual(call.feedback.extraSheets, ['qa-draft-1-page-2.jpg']);
        assert.ok((await readFile(join(job.jobDir, call.feedback.extraSheets[0]))).length > 100);
      }
      return output(call.phase, films[Number(call.resume)]);
    }
    if (call.mode === 'alignment') {
      assert.equal(call.comparison.times.length, 48);
      assert.equal(call.comparison.times[30], target);
      return alignment;
    }
    assert.equal(call.extraSheets.length, 1);
    if (!target) {
      target = call.metrics.extraTimes[0][6];
      return poseReply(call, { characterChecks: [{ ...JSON.parse(pass).characterChecks[0],
        frame: 31, contact: 'defect' }] });
    }
    assert.deepEqual(call.metrics.focusTimes, [target]);
    assert.deepEqual(call.metrics.recheckFrames, [call.metrics.times.indexOf(target) + 1]);
    return poseReply(call);
  } });
});

test('a narrated job rejects a truncated cast before requesting the voice track or rendering a draft', options, async t => {
  const { job, args, output } = await setup(t);
  args.quality.repairs = 0;
  job.text = 'Làm phim hoạt hình có lời kể';
  job.direction = { cast: ['Cậu bé ngồi đọc sách.'], narration: 'required' };
  const calls = [];
  await assert.rejects(produceVideo(job, { ...args, agent: async call => {
    calls.push([call.mode, call.phase]);
    await writeFile(join(job.jobDir, 'cast.py'), 'rig = 1');
    return output(call.phase);
  } }), error => error instanceof ReplanRequired && error.failure.phase === 'cast' &&
    error.code === 'VIDEO_QUALITY' && /cast.mp4/.test(error.failure.issues[0]));
  assert.deepEqual(calls, [['video', 'cast']]);
});
