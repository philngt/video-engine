import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readLines, verifyVideo } from '../artifact.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'bot-video-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'job');
  await mkdir(dir);
  return { dir, file: join(dir, 'final.mp4'), other: join(root, 'other.mp4') };
}

test('script comparison only reads bounded UTF-8 from a regular lines.txt', async t => {
  const { dir, other } = await fixture(t);
  const lines = join(dir, 'lines.txt');
  await assert.rejects(readLines(dir));
  for (const text of ['', ' \n', 'A\0B', Buffer.from([0xff]), 'a'.repeat(32769)]) {
    await writeFile(lines, text);
    await assert.rejects(readLines(dir));
  }
  await writeFile(lines, '\ufeffMột câu.\nCâu sau.\n');
  assert.equal(await readLines(dir), 'Một câu.\nCâu sau.');
  await link(lines, other);
  await assert.rejects(readLines(dir));
  await rm(lines);
  if (process.platform !== 'win32') {
    await symlink(other, lines);
    await assert.rejects(readLines(dir));
  }
});

test('only a regular, single-link final.mp4 can be considered', async t => {
  const { dir, file, other } = await fixture(t);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  await mkdir(file);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  await rm(file, { recursive: true });
  await writeFile(other, '');
  await truncate(other, 50_000_001);
  await link(other, file);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  await rm(file);
  await symlink(other, file);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  await rm(file);
  await writeFile(file, '#EXTM3U\nhttps://invalid.local/other');
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  await truncate(file, 50_000_001);
  await assert.rejects(verifyVideo(dir), { code: 'VIDEO_TOO_LARGE' });
  await assert.rejects(verifyVideo(dir, AbortSignal.abort()), { name: 'AbortError' });
});

test('probe real clips, including non-faststart MP4, and reject other containers and truncation', async t => {
  const { dir, file } = await fixture(t);
  const codecs = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' });
  const protocols = spawnSync('ffprobe', ['-protocols'], { encoding: 'utf8' });
  if (!codecs.stdout?.includes('libx264 ') || !protocols.stdout?.match(/^\s*fd\s*$/m)) {
    return t.skip('Requires ffmpeg with libx264 and ffprobe with fd support');
  }
  function render(codec, ...options) {
    const run = spawnSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.5',
      '-c:v', codec, ...options, file,
    ], { timeout: 10_000 });
    assert.equal(run.status, 0, String(run.stderr));
  }
  render('libx264');
  const silent = () => verifyVideo(dir, undefined, { requireNarration: false });
  await assert.rejects(verifyVideo(dir), { code: 'VIDEO_NARRATION' });
  assert.deepEqual(Buffer.from(await (await silent()).arrayBuffer()), await readFile(file));
  await assert.rejects(verifyVideo(dir + '/../job'), /Invalid video/);
  await symlink(dir, dir + '-link', 'dir');
  await assert.rejects(verifyVideo(dir + '-link'), /Invalid video/);
  render('libx264', '-movflags', '+faststart');
  assert.deepEqual(Buffer.from(await (await silent()).arrayBuffer()), await readFile(file));
  await truncate(file, (await readFile(file)).length - 1);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  render('mpeg4');
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  render('libx264', '-f', 'mov');
  await assert.rejects(verifyVideo(dir), /Invalid video/);
});

test('require an audible, time-aligned narration stem in the actual MP4 mix', async t => {
  const { dir, file, other } = await fixture(t);
  const stem = join(dir, 'narration.wav');
  const codecs = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' });
  const fd = bin => spawnSync(bin, ['-protocols']).stdout?.toString().match(/^\s*fd\s*$/m);
  if (!codecs.stdout?.includes('libx264 ') || !codecs.stdout.includes(' aac ') ||
      !fd('ffprobe') || !fd('ffmpeg')) return t.skip('Requires libx264, AAC and fd support');

  function render(...args) {
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { timeout: 10_000 });
    assert.equal(run.status, 0, String(run.stderr));
  }
  // Changing pitch and harmonics with a syllabic envelope, followed by
  // a longer visual tail. No TTS runtime or network needed for this fixture.
  const voice = 'aevalsrc=0.2*(1+sin(2*PI*5*t))*(sin(2*PI*(140*t+50*t*t))' +
    '+0.4*sin(2*PI*410*t)):s=48000:d=1.2';
  render('-f', 'lavfi', '-i', voice, stem);
  const movie = ['-f', 'lavfi', '-i', 'color=s=64x64:d=1.5', '-c:v', 'libx264'];
  const invalid = () => assert.rejects(verifyVideo(dir), { code: 'VIDEO_NARRATION' });
  render(...movie, file);
  await invalid(); // no audio stream
  function mix(filter) {
    render('-f', 'lavfi', '-i', filter, ...movie, '-ac', '2', '-c:a', 'aac', file);
  }
  mix('anullsrc=r=48000:d=1.5');
  await invalid();
  const music = 'sine=frequency=800:r=48000:d=1.5';
  mix(music);
  await invalid(); // music only
  mix(voice + ',volume=0.001');
  await invalid(); // same waveform, inaudible
  mix(voice + ',adelay=250');
  await invalid(); // wrong timeline
  mix(voice + ',adelay=20[v];' + music + '[m];[v][m]amix=inputs=2');
  assert.deepEqual(Buffer.from(await (await verifyVideo(dir)).arrayBuffer()), await readFile(file));
  await link(stem, other);
  await invalid();
  await rm(stem);
  await invalid();
  await symlink(other, stem);
  await invalid();
  await rm(stem);
  render('-f', 'lavfi', '-i', 'anullsrc=r=48000:d=1.5', stem);
  await invalid();
});
