import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { produceVideo, parseReview } from '../production.mjs';
import { qualityFromEnv } from '../profile.mjs';

const pass = JSON.stringify({ verdict: 'pass', observation: 'Vật màu xanh di chuyển qua bên trái.', issues: [] });
const repair = JSON.stringify({ verdict: 'repair', observation: 'Tay rời khỏi vật trong lúc nhấc.',
  issues: ['0.5s: Căn bàn tay theo quai cốc.'] });

test('blind verdicts must be consistent and bounded', () => {
  for (const invalid of ['OK', 'null', '', '{}', '[]', 'pass', pass + ' trailing', JSON.stringify({
    ...JSON.parse(pass), other: 'data',
  }), repair.replace('repair', 'pass'), pass.replace('pass', 'repair'), pass.replace('pass', 'unavailable'),
  pass.replace(/"Vật.*?"/, '" "'), repair.replace('Căn', 'x'.repeat(500))]) {
    assert.throws(() => parseReview(invalid), { code: 'VIDEO_REVIEW' });
  }
  assert.equal(parseReview(pass).verdict, 'pass');
  assert.equal(parseReview(repair).verdict, 'repair');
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
      const action = mode === 'review' ? 'duyệt hình ' : 'dựng ';
      assert.equal(stages.at(-1), action + (phase === 'draft' ? 'bản nháp' : 'bản cuối'));
      return mode === 'review' ? pass : output(phase);
    },
  });
  assert.deepEqual(stages, [
    'chuẩn bị công cụ',
    'dựng bản nháp', 'kiểm tra kỹ thuật bản nháp', 'duyệt hình bản nháp',
    'dựng bản cuối', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối',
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
    'sửa bản nháp lần 1', 'kiểm tra kỹ thuật bản nháp', 'duyệt hình bản nháp',
    'dựng bản cuối', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối',
    'sửa bản cuối lần 1', 'kiểm tra kỹ thuật bản cuối', 'duyệt hình bản cuối',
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
