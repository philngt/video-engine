import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { link, mkdir, mkdtemp, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { castFingerprint } from '../cast.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'film-cast-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const dir = join(root, 'job');
  await mkdir(dir);
  return { dir, file: join(dir, 'cast.py'), outside: join(root, 'outside') };
}

test('cast covers every supported file, including its name and byte boundaries', async t => {
  const { dir, file } = await fixture(t);
  await writeFile(file, 'ab');
  const hash = await castFingerprint(dir);
  assert.match(hash, /^[a-f0-9]{64}$/u);
  await writeFile(join(dir, 'cast.mp4'), 'unrelated proof clip');
  await writeFile(join(dir, 'movie.py'), 'changes every scene');
  assert.equal(await castFingerprint(dir), hash);
  const other = join(dir, 'cast.js');
  await rename(file, other);
  assert.notEqual(await castFingerprint(dir), hash);
  await writeFile(file, 'a');
  const first = await castFingerprint(dir);
  await writeFile(file, 'aa');
  await writeFile(other, 'b');
  assert.notEqual(await castFingerprint(dir), first);
  for (const ext of ['py', 'js', 'mjs', 'ts', 'json', 'svg', 'blend', 'glb', 'gltf']) {
    const path = join(dir, 'cast.' + ext);
    await writeFile(path, Buffer.alloc(300_000, 0xff));
    const before = await castFingerprint(dir);
    const bytes = Buffer.alloc(300_000, 0xff);
    bytes[bytes.length - 1] = 0;
    await writeFile(path, bytes);
    assert.notEqual(await castFingerprint(dir), before);
  }
});

test('require a nonempty model, reject non-files and bound the combined size', async t => {
  const { dir, file } = await fixture(t);
  await writeFile(join(dir, 'cast.mp4'), 'proof alone is insufficient');
  await assert.rejects(castFingerprint(dir));
  await writeFile(file, '');
  await assert.rejects(castFingerprint(dir));
  await writeFile(join(dir, 'cast.js'), 'x');
  const withEmpty = await castFingerprint(dir);
  await truncate(file, 128 * 1024 ** 2);
  await assert.rejects(castFingerprint(dir));
  await rm(file);
  assert.notEqual(await castFingerprint(dir), withEmpty);
  await mkdir(file);
  await assert.rejects(castFingerprint(dir));
});

test('reject traversal, symlinks, hard links and named pipes even alongside a valid cast', async t => {
  const { dir, file, outside } = await fixture(t);
  await writeFile(join(dir, 'cast.json'), '{}');
  await assert.rejects(castFingerprint(dir + '/../job'));
  await writeFile(outside, 'private');
  await link(outside, file);
  await assert.rejects(castFingerprint(dir));
  await rm(file);
  if (process.platform === 'win32') return;
  await symlink(dir, dir + '-link', 'dir');
  await assert.rejects(castFingerprint(dir + '-link'));
  await symlink(outside, file);
  await assert.rejects(castFingerprint(dir));
  await rm(file);
  if (spawnSync('mkfifo', [file]).status === 0) await assert.rejects(castFingerprint(dir));
});

test('reject files changed during inspection and observe cancellation', async t => {
  const { dir, file } = await fixture(t);
  await writeFile(file, 'bytes');
  const cancel = new AbortController();
  const pending = castFingerprint(dir, cancel.signal);
  cancel.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(castFingerprint(dir, AbortSignal.abort()), { name: 'AbortError' });
  // Inject an edit at each cancellation checkpoint, independent of I/O timing.
  const signal = { throwIfAborted() { appendFileSync(file, 'x'); } };
  await assert.rejects(castFingerprint(dir, signal), /Invalid cast model/);
});
