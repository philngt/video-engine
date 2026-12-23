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
  const { metrics, issues, focus } = await analyzeVideo(video, undefined, {
    minShortSide: 144, hints: Array.from({ length: 12 }, (_, i) => (i + 1) / 8),
    recheck: [-1, 999, 'ignore', 2, 2, 3.5, 8, 26, 27],
  });
  assert.deepEqual(issues, []);
  assert.equal(metrics.layoutRisk, true);
  assert.ok(metrics.layoutComparisons > 140);
  const [start, end] = metrics.layoutFrames.map(n => metrics.times[n - 1]);
  assert.ok(start >= 5 && start < 7 && end <= 23 && end > 21);
  assert.deepEqual([start, end], metrics.layoutWindow);
  assert.deepEqual(metrics.focusTimes, [2, 3.5, 8, 26]);
  assert.deepEqual(metrics.focusFrames.map(n => metrics.times[n - 1]), metrics.focusTimes);
  assert.deepEqual(metrics.recheckFrames, metrics.focusFrames);
  const next = (await focus([1, 4, 6, 16])).metrics;
  assert.deepEqual(next.focusTimes, [1, 4, 6, 16]);
  assert.deepEqual(next.recheckFrames.map(n => next.times[n - 1]), metrics.focusTimes);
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

test('the brief color change missed by a uniform sheet is visible in adaptive review', options, async t => {
  const sheets = [];
  for (const color of ['red', 'blue']) {
    const source = 'color=white:s=256x144:r=30:d=60,drawbox=x=64:y=36:w=128:h=72:color=' +
      color + ":t=fill:enable='between(t,1,1.3)'";
    const checked = await analyzeVideo(await clip(t, source), undefined, { minShortSide: 144 });
    const { metrics, sheet } = checked;
    assert.deepEqual(checked.issues, []);
    assert.equal(metrics.times.length, 24);
    assert.deepEqual(checked.extraSheets, []);
    assert.deepEqual(metrics.extraTimes, []);
    assert.ok(metrics.eventTimes.some(time => time >= 1 && time <= 1.3));
    assert.ok(metrics.times.some(time => time >= 1 && time <= 1.3));
    sheets.push(sheet);
  }
  assert.ok(!sheets[0].equals(sheets[1]));
});

test('render hints and follow-up timestamps are supplementary and keep broad coverage', options, async t => {
  const movie = await clip(t, 'testsrc2=s=256x144:r=30:d=10');
  const check = await analyzeVideo(movie, undefined, { hints: [0.1, 1.1, 7.1, -1, 999, 'ignore'] });
  for (const time of [0.1, 1.1, 7.1]) assert.ok(check.metrics.times.includes(time));
  const { metrics } = await check.focus([2, 3.1, 4, 9]);
  assert.equal(metrics.times.at(0), 0);
  assert.equal(metrics.times.at(-1), 9.967);
  assert.deepEqual(metrics.focusFrames.map(n => metrics.times[n - 1]), [2, 3.1, 4, 9]);
  for (const n of metrics.focusFrames) {
    assert.ok(metrics.times[n - 1] - metrics.times[n - 2] < 0.16);
    assert.ok(metrics.times[n] - metrics.times[n - 1] < 0.16);
  }
});

test('a hinted single-frame event counts toward the technical motion check', options, async t => {
  const movie = await clip(t, "color=white:s=256x144:r=30:d=3,negate=enable='eq(n,31)'");
  const check = await analyzeVideo(movie, undefined, { hints: [31 / 30], minShortSide: 144 });
  assert.ok(check.metrics.times.includes(1.033));
  assert.ok(check.metrics.moved);
  assert.deepEqual(check.issues, []);
});

test('long films retain independent coverage even with clustered hints and follow-up requests', options, async t => {
  // Each third is a different primary color. Check the actual page order,
  // not only timestamps returned by the sampling code.
  const movie = await clip(t, "color=red:s=160x90:r=6:d=520.833," +
    "drawbox=c=lime:t=fill:enable='gte(t,174)',drawbox=c=blue:t=fill:enable='gte(t,347)'");
  const hints = Array.from({ length: 12 }, (_, i) => (i + 1) / 6);
  const check = await analyzeVideo(movie, undefined, { hints, minShortSide: 90, minFps: 6 });
  const { metrics, extraSheets } = check;
  assert.equal(metrics.times.length, 24);
  assert.ok(hints.every(t => metrics.times.includes(Math.round(t * 1000) / 1000)));
  assert.equal(metrics.columns, 4);
  assert.equal(extraSheets.length, 3);
  assert.deepEqual(metrics.extraTimes.map(page => page.length), [24, 24, 24]);
  const times = [0, ...metrics.extraTimes.flat(), metrics.duration];
  assert.ok(times.every((time, i) => !i || (time > times[i - 1] && time - times[i - 1] <= 10)));
  for (const [i, sheet] of extraSheets.entries()) {
    // Late-starting tiles must yield just one JPEG even with CFR output defaults.
    assert.equal(sheet.indexOf(Buffer.from([0xff, 0xd9])), sheet.length - 2);
    const pixel = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=8:8:16:16,format=rgb24',
      '-f', 'rawvideo', 'pipe:1'], { input: sheet });
    assert.equal(pixel.status, 0, pixel.stderr?.toString());
    assert.ok(pixel.stdout[i] > 220 && pixel.stdout[(i + 1) % 3] < 30);
  }
  const focus = await check.focus([6, 160, 247, 411]);
  assert.deepEqual(focus.metrics.focusTimes, [6, 160, 247, 411]);
  assert.deepEqual(focus.metrics.extraTimes, metrics.extraTimes);
  assert.deepEqual(focus.extraSheets, extraSheets);
});

test('extra pages use real presentation times on variable-rate portrait video', options, async t => {
  const movie = await clip(t, "color=white:s=90x160:r=6:d=76,select='lt(mod(n,5),2)'", ['-fps_mode', 'vfr', '-bf', '2']);
  const { metrics, extraSheets } = await analyzeVideo(movie);
  assert.equal(metrics.columns, 6);
  assert.equal(extraSheets.length, 1);
  assert.equal(metrics.extraTimes[0].length, 24);
  for (const time of metrics.extraTimes[0]) {
    const n = Math.round(time * 6);
    assert.ok(n % 5 < 2 && Math.abs(n / 6 - time) < 0.001);
  }
});

test('cast sheets use spare tile area for detail without changing frame numbers or the square budget', options, async t => {
  function tileSize(sheet, columns) {
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height',
      '-of', 'json', '-i', 'pipe:0'], { input: sheet });
    assert.equal(probe.status, 0, probe.stderr.toString());
    const [grid] = JSON.parse(probe.stdout).streams;
    const rows = 24 / columns;
    return [(grid.width - 3 * (columns - 1)) / columns, (grid.height - 3 * (rows - 1)) / rows];
  }
  for (const shape of ['640x360', '360x640', '512x512']) {
    const movie = await clip(t, 'testsrc2=s=' + shape + ':r=12:d=2');
    const normal = await analyzeVideo(movie, undefined, { draft: true });
    const preview = await analyzeVideo(movie, undefined, { draft: true, cast: true });
    assert.deepEqual(preview.metrics.times, normal.metrics.times);
    const { columns } = preview.metrics;
    assert.equal(Math.max(...tileSize(normal.sheet, columns)), 380);
    const [w, h] = tileSize(preview.sheet, columns);
    assert.equal(Math.max(w, h), shape === '512x512' ? 380 : 506);
    assert.ok(w * h <= 380 ** 2);
    const focus = await preview.focus([.5]);
    assert.deepEqual(tileSize(focus.sheet, columns), [w, h]);
  }
});
