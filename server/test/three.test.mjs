import assert from 'node:assert/strict';
import { copyFile, lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { stageThree } from '../three.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'three test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('staging ignores unverified installs and refuses links, without importing project code', async t => {
  const dir = await fixture(t);
  const job = join(dir, 'job');
  await mkdir(job);
  await copyFile(new URL('../three.mjs', import.meta.url), join(dir, 'three.mjs'));
  const { stageThree } = await import(pathToFileURL(join(dir, 'three.mjs')));
  const modules = join(dir, 'three/node_modules');
  await mkdir(modules, { recursive: true });
  await writeFile(join(dir, 'three/render.mjs'), 'throw new Error("must not execute");');
  assert.equal(await stageThree(job), false);
  await assert.rejects(lstat(join(job, 'three')), { code: 'ENOENT' });
  const warn = t.mock.method(console, 'warn', () => {});
  await writeFile(join(modules, '.verified'), 'stale-digest');
  assert.equal(await stageThree(job), false);
  await assert.rejects(lstat(join(job, 'three')), { code: 'ENOENT' });
  assert.match(warn.mock.calls[0].arguments[0], /setup:three/);
  if (process.platform !== 'win32') {
    await symlink(job, join(modules, '@resvg'));
    await assert.rejects(stageThree(job), /Unexpected entry/);
    await assert.rejects(lstat(join(job, 'three')), { code: 'ENOENT' });
  }
});

test('optional CPU kit renders a moving Three.js mesh in an isolated job after setup:three', async t => {
  const dir = await fixture(t);
  const staged = await stageThree(dir);
  if (!staged) {
    await assert.rejects(lstat(new URL('../three/node_modules/.verified', import.meta.url)), { code: 'ENOENT' });
    return t.diagnostic('Optional kit disabled. Run npm run setup:three to test CPU rendering.');
  }
  await assert.rejects(stageThree(dir), { code: 'EEXIST' });
  const renderer = join(dir, 'three/render.mjs');
  const original = await lstat(new URL('../three/render.mjs', import.meta.url));
  const copy = await lstat(renderer);
  assert.ok(copy.isFile() && (copy.ino !== original.ino || copy.dev !== original.dev));
  const { THREE, createRenderer } = await import(pathToFileURL(renderer));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x132639);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.z = 4;
  const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1, 8), new THREE.MeshBasicMaterial({ color: 0xffae12 }));
  scene.add(mesh);
  const previous = globalThis.document;
  const render = createRenderer(160, 90);
  const first = render(scene, camera);
  assert.equal(first.toString('ascii', 1, 4), 'PNG');
  assert.equal(first.readUInt32BE(16), 160);
  assert.equal(first.readUInt32BE(20), 90);
  mesh.position.x = 1;
  assert.ok(!first.equals(render(scene, camera)));
  mesh.position.x = 0;
  assert.deepEqual(render(scene, camera), first);
  assert.equal(globalThis.document, previous);
});
