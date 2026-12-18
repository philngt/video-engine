import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareImage } from '../image.mjs';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'film-image-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

for (const codec of ['mjpeg', 'png', 'libwebp']) {
  test('normalize ' + codec + ' to one bounded PNG for the agent', async t => {
    const dir = await folder(t);
    const file = join(dir, 'reference.png');
    const input = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'color=c=red:s=3200x1600', '-frames:v', '1', '-threads', '1',
      '-c:v', codec, '-f', 'image2pipe', 'pipe:1']);
    if (input.status !== 0) return t.skip('Missing FFmpeg encoder ' + codec);
    await prepareImage(dir, input.stdout);
    const png = await readFile(file);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 2400);
    assert.equal(png.readUInt32BE(20), 1200);
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
    await assert.rejects(prepareImage(dir, input.stdout), { code: 'EEXIST' });
  });
}

test('reject malformed images, oversized payloads and cancelled work before writing', async t => {
  const dir = await folder(t);
  await assert.rejects(prepareImage(dir, Buffer.alloc(10_000_001)));
  await assert.rejects(prepareImage(dir, Buffer.from('<svg/>')));
  await assert.rejects(prepareImage(dir, Buffer.from('ffd8ff', 'hex')));
  await assert.rejects(prepareImage(dir, Buffer.alloc(0), AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), []);
});
