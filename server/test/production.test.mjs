import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { viewer, alignment } from '../fixtures/replies.mjs';
import { produceVideo } from '../production.mjs';
import { parseAlignment, parseReview } from '../review.mjs';
import { qualityFromEnv } from '../profile.mjs';

const pass = viewer();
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

const options = { skip: !['ffprobe', 'ffmpeg'].every(cmd =>
  /^\s*fd\s*$/m.test(spawnSync(cmd, ['-protocols'], { encoding: 'utf8' }).stdout)) ||
  !spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout?.includes('libx264 ') };

function movie(source) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-c:v', 'libx264',
    '-preset', 'ultrafast', '-threads', '1', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  assert.equal(r.status, 0, r.stderr.toString());
  return r.stdout;
}

async function setup(t) {
  const jobDir = await mkdtemp(join(tmpdir(), 'qa-workflow-'));
  t.after(() => rm(jobDir, { recursive: true, force: true }));
  const controller = new AbortController();
  const job = { jobDir, model: 'artist', mode: 'video', signal: controller.signal,
    text: '--silent Phim bí mật', history: [{ user: 'bí mật' }] };
  const args = { quality: qualityFromEnv({ VIDEO_MIN_SHORT_SIDE: '144' }), progress() {} };
  const good = movie('testsrc2=s=256x144:r=24:d=1');
  const output = async (phase, data = good) => {
    await writeFile(join(jobDir, 'film.md'), 'Action plan');
    await writeFile(join(jobDir, phase + '.mp4'), data);
    return phase;
  };
  return { job, args, output, good, controller };
}

test('report live stages in order without sending extra progress notices', options, async t => {
  const { job, args, output } = await setup(t);
  const stages = [], notices = [];
  await produceVideo(job, {
    ...args,
    onStage: label => stages.push(label),
    progress: text => notices.push(text),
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
  assert.deepEqual(notices, ['Bản nháp đã qua kiểm tra. Đang dựng bản cuối.']);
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
    } else if (sequence.length === 4) assert.equal(feedback.verdict, 'pass');
    else assert.deepEqual(feedback.issues, JSON.parse(repair).issues);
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

test('blocking review never returns a film after repair budget is exhausted', options, async t => {
  const { job, args, output } = await setup(t);
  let calls = 0;
  await assert.rejects(produceVideo(job, { ...args, agent: async ({ mode, phase }) => {
    calls++;
    assert.equal(phase, 'draft');
    return mode === 'review' ? repair : output(phase);
  } }), { code: 'VIDEO_QUALITY' });
  assert.equal(calls, 4);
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
    assert.equal(calls, 2);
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
    return output(call.phase);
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
  const result = await produceVideo(job, { ...args, agent: async call => {
    const { mode, phase, feedback } = call;
    if (mode === 'video') {
      assert.equal(call.profile, job.profile);
      if (draws[phase]++) {
        assert.equal(feedback.verdict, 'repair');
        assert.equal(feedback.characterForm, 'stick');
        assert.match(feedback.issues.join(' '), /hình khối/);
      }
      return output(phase);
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
