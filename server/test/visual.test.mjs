import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyVideo } from '../artifact.mjs';
import { analyzeVideo } from '../visual.mjs';

const supported = ['ffmpeg', 'ffprobe'].every(bin =>
  /^\s*fd\s*$/m.test(spawnSync(bin, ['-protocols'], { encoding: 'utf8' }).stdout)) &&
  spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout.includes('libx264 ');
const options = { skip: supported ? false : 'Requires libx264 and fd: protocol' };

async function render(t, source, extra = []) {
  const dir = await mkdtemp(join(tmpdir(), 'qa-clip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'final.mp4');
  const result = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source,
    ...extra, '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', file], { timeout: 10_000 });
  assert.equal(result.status, 0, result.stderr?.toString());
  return dir;
}

async function clip(t, source, extra) {
  return verifyVideo(await render(t, source, extra), undefined, { requireNarration: false });
}

test('reject both black clips previously accepted by technical checks even with matching audio', options, async t => {
  for (const settings of ['160x90:r=1', '1920x1080:r=30']) {
    const dir = await render(t, 'color=black:s=' + settings + ':d=5',
      ['-f', 'lavfi', '-i', 'sine=frequency=355:duration=5', '-c:a', 'aac']);
    // Extract the exact AAC signal to give the existing audio gate a matching WAV.
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'final.mp4'), '-vn', join(dir, 'narration.wav')]);
    assert.equal(r.status, 0);
    const movie = await verifyVideo(dir);
    const { metrics, issues } = await analyzeVideo(movie);
    assert.equal(metrics.blackFraction, 1);
    assert.match(issues.join(' '), /đen/);
    if (settings.includes('160')) {
      assert.match(issues.join(' '), /720 px/);
      assert.match(issues.join(' '), /24 fps/);
    } else assert.equal(issues.length, 1);
  }
});

test('decode trailing moov + B frames, draft thresholds, ordered JPEG grid and portrait aspect', options, async t => {
  const movie = await clip(t, 'testsrc2=s=270x480:r=10:d=3', ['-bf', '2']);
  const { metrics, sheet, issues } = await analyzeVideo(movie, undefined, { draft: true });
  assert.deepEqual(issues, []);
  assert.equal(metrics.width, 270);
  assert.equal(metrics.height, 480);
  assert.equal(metrics.frames, 30);
  assert.equal(metrics.fps, 10);
  assert.equal(metrics.columns, 6);
  assert.equal(metrics.times.length, 24);
  assert.equal(metrics.times[0], 0);
  assert.equal(metrics.times.at(-1), 2.9);
  assert.equal(metrics.similarLayoutFraction, null);
  assert.equal(metrics.layoutRisk, false);
  assert.deepEqual(metrics.layoutFrames, []);
  assert.ok(metrics.times.every((t, i, a) => !i || t > a[i-1]));
  const jpeg = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height',
    '-of', 'json', '-i', 'pipe:0'], { input: sheet });
  const [grid] = JSON.parse(jpeg.stdout).streams;
  assert.equal(grid.codec_name, 'mjpeg');
  assert.ok(grid.height > 4 * 380 && grid.width > 6 * 200);
  assert.equal((await analyzeVideo(movie)).issues.length, 2);
});

test('distinguish motion, static except by request, and long holds requiring review', options, async t => {
  const settings = { minShortSide: 144, minFps: 24 };
  const check = movie => analyzeVideo(movie, undefined, settings);
  const white = await clip(t, 'color=white:s=256x144:r=24:d=1');
  assert.match((await check(white)).issues.join(' '), /tĩnh/);
  assert.deepEqual((await analyzeVideo(white, undefined, { ...settings, allowStill: true })).issues, []);

  const cut = await clip(t, "color=black:s=256x144:r=24:d=3,negate=enable='gte(t,1.5)'");
  const { issues, metrics } = await check(cut);
  assert.deepEqual(issues, []);
  assert.equal(metrics.slideshowRisk, true);
  assert.ok(metrics.blackFraction > 0 && metrics.blackFraction < 1);
  assert.ok(metrics.longestHoldSeconds > 1);

  const dark = await clip(t, 'testsrc2=s=256x144:r=24000/1001:d=2,eq=brightness=-0.8');
  assert.deepEqual((await check(dark)).issues, []);
});

test('a long hold prompts review of tiles inside the hold, not the adjacent cuts', options, async t => {
  const video = await clip(t, "color=white:s=256x144:r=24:d=30,negate=enable='between(t,5,23)'");
  const { metrics, issues } = await analyzeVideo(video, undefined, { minShortSide: 144 });
  assert.deepEqual(issues, []);
  assert.equal(metrics.layoutRisk, true);
  assert.ok(metrics.layoutComparisons > 140);
  const [start, end] = metrics.layoutFrames.map(n => metrics.times[n - 1]);
  assert.ok(start >= 5 && start < 7 && end <= 23 && end > 21);
  const varied = await clip(t, "color=white:s=256x144:r=24:d=15,negate=enable='lt(mod(t,6),3)'");
  const result = await analyzeVideo(varied, undefined, { minShortSide: 144 });
  assert.equal(result.metrics.slideshowRisk, true);
  assert.equal(result.metrics.layoutRisk, false);
  assert.equal(result.metrics.layoutWindow, null);
});

test('fail closed for malformed or incomplete bytes, and respect cancellation', options, async t => {
  const dir = await render(t, 'testsrc2=s=256x144:r=24:d=1', ['-movflags', '+faststart']);
  const movie = new Blob([await readFile(join(dir, 'final.mp4'))]);
  await assert.rejects(analyzeVideo(movie.slice(0, movie.size * 0.7)));
  await assert.rejects(analyzeVideo(new Blob(['#EXTM3U\nhttps://invalid.local/missing'])));
  await assert.rejects(analyzeVideo(movie, AbortSignal.abort()), { name: 'AbortError' });
  const cancel = new AbortController();
  const pending = analyzeVideo(movie, cancel.signal);
  setTimeout(() => cancel.abort(), 15);
  await assert.rejects(pending, { name: 'AbortError' });
});
