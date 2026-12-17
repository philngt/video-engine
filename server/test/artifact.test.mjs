import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyVideo } from '../artifact.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'bot-video-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'job');
  await mkdir(dir);
  return { dir, file: join(dir, 'final.mp4'), other: join(root, 'other.mp4') };
}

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
  assert.deepEqual(Buffer.from(await (await verifyVideo(dir)).arrayBuffer()), await readFile(file));
  await assert.rejects(verifyVideo(dir + '/../job'), /Invalid video/);
  await symlink(dir, dir + '-link', 'dir');
  await assert.rejects(verifyVideo(dir + '-link'), /Invalid video/);
  render('libx264', '-movflags', '+faststart');
  assert.deepEqual(Buffer.from(await (await verifyVideo(dir)).arrayBuffer()), await readFile(file));
  await truncate(file, (await readFile(file)).length - 1);
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  render('mpeg4');
  await assert.rejects(verifyVideo(dir), /Invalid video/);
  render('libx264', '-f', 'mov');
  await assert.rejects(verifyVideo(dir), /Invalid video/);
});
