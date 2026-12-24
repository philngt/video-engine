import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createModels } from '../../plugins/video-engine/skills/make-video/scripts/scene_models.mjs';

const installed = fileURLToPath(new URL('../.model-tools/', import.meta.url));
const directory = process.env.VIDEO_MODEL_TOOLS_TEST_DIR ?? installed;
const formaFiles = ['edge.mjs', 'forma.wasm'];
const boneDryFiles = ['runtime.mjs', 'bonedry.wasm'];
const requires = files => ({
  skip: directory === installed && files.some(name => !existsSync(join(directory, name))) &&
    'Optional model tools not installed',
});
const options = requires([...formaFiles, ...boneDryFiles]);

const body = `units("mm")
body = box(150,75,300)
arm = box(60,60,240) | move(108,0,10)`;
const reach = `asm = load("model.glb")
rig = asm | rig_from_parts(root="body", name="actor", density=800)
  | joint("shoulder", parent="body", child="arm", type="hinge",
          anchor=(0.108,0,0.12), axis=(0,1,0), range=(-90,90))
clip = rig | animate(name="reach", duration=1.0, fps=24, loop=false)
  | actuate("shoulder", from=0, to=-45, ease="smoothstep")`;
const biped = `rig = biped_rig("actor", res=16, stiffness=0.55, cor=true, mode="cor")`;
const blink = biped + `
clip = rig | animate(name="idle", duration=1.0, fps=24, loop=true)
  | idle_breathe(amp=1.0)
  | blink_cycle(interval=1.0, duration=0.18, phase=0.2)`;

function scene(bytes) {
  assert.ok(Buffer.isBuffer(bytes));
  return JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
}

// Inspect the actual sampled output, not just the name of the exported clip.
function track(bytes, name, property) {
  const doc = scene(bytes);
  const clip = doc.animations[0];
  const channel = clip.channels.find(({ target }) =>
    doc.nodes[target.node].name === name && target.path === property);
  const sampler = clip.samplers[channel.sampler];
  assert.equal(doc.accessors[sampler.input].count, 25);
  const output = doc.accessors[sampler.output];
  const view = doc.bufferViews[output.bufferView];
  assert.equal(output.componentType, 5126);
  const start = 28 + bytes.readUInt32LE(12) + (view.byteOffset ?? 0) + (output.byteOffset ?? 0);
  return Array.from({ length: view.byteLength / 4 }, (_, i) => bytes.readFloatLE(start + i * 4));
}

test('Forma exports both named parts and BoneDry rotates the arm around the shoulder', options, async () => {
  const { forma, boneDry } = await createModels(directory);
  const model = forma(body);
  assert.deepEqual(scene(model).nodes.map(node => node.name).sort(), ['arm', 'body']);
  const clip = await boneDry(reach, model);
  const doc = scene(clip);
  assert.equal(doc.animations[0].name, 'reach');
  assert.equal(doc.nodes.find(n => n.name === 'arm').extras.bonedry_parent, 'body');
  const rotation = track(clip, 'arm', 'rotation');
  assert.equal(rotation.length, 25 * 4);
  assert.ok(Math.abs(rotation[3] - 1) < 1e-6);
  assert.ok(Math.abs(rotation.at(-1) - Math.cos(Math.PI / 8)) < 1e-6);
  // The mm, Z-up pivot (108, 0, 120) becomes (0.108, 0.12, 0) in Y-up GLB.
  // Verify T + R * pivot = pivot after the sweep, not only the angle.
  const [x, y] = track(clip, 'arm', 'translation').slice(-3);
  const c = Math.SQRT1_2;
  assert.ok(Math.abs(x + c * (0.108 - 0.12) - 0.108) < 1e-6);
  assert.ok(Math.abs(y + c * (0.108 + 0.12) - 0.12) < 1e-6);
  await assert.rejects(boneDry(reach), /not mounted/);
});

test('a procedural biped exports a skin and keyframes the blink morph without a model', requires(boneDryFiles), async () => {
  const { boneDry } = await createModels(directory);
  const clip = await boneDry(blink);
  const doc = scene(clip);
  assert.ok(doc.skins[0].joints.length > 1);
  const names = doc.meshes[0].extras.targetNames;
  const weights = track(clip, 'biped_body', 'weights');
  const eyelids = weights.filter((_, i) => i % names.length === names.indexOf('blink'));
  assert.equal(eyelids.length, 25);
  assert.equal(eyelids[0], 0);
  assert.ok(Math.max(...eyelids) > 0.5);
  assert.equal(eyelids.at(-1), 0);
});

test('uninstalled tools fail only when invoked', async t => {
  const empty = await mkdtemp(join(tmpdir(), 'no-model-tools-'));
  t.after(() => rm(empty, { recursive: true, force: true }));
  const { forma, boneDry } = await createModels(empty);
  assert.throws(() => forma(body), /Forma unavailable/);
  await assert.rejects(boneDry(blink), /BoneDry unavailable/);
});

for (const files of [formaFiles, boneDryFiles]) {
  test('independent offline installation of ' + files[1], requires(files), async t => {
    const root = await mkdtemp(join(tmpdir(), 'model-tools-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    for (const name of files) await copyFile(join(directory, name), join(root, name));
    const { forma, boneDry } = await createModels(root);
    if (files === formaFiles) {
      assert.equal(scene(forma(body)).nodes.length, 2);
      await assert.rejects(boneDry(blink), /BoneDry unavailable/);
    } else {
      assert.equal(scene(await boneDry(blink)).animations[0].name, 'idle');
      assert.throws(() => forma(body), /Forma unavailable/);
    }
  });
}

test('reject invalid sources, foreign paths, corrupt GLBs and static rigs', options, async () => {
  const { forma, boneDry } = await createModels(directory);
  assert.throws(() => forma('broken = nonexistent()'), /unknown function/);
  assert.throws(() => forma('units("mm")'), /no named parts/);
  await assert.rejects(boneDry('unknown_operation()'), /unknown BoneDry-Pipe/);
  await assert.rejects(boneDry('asm = load("README.md")'), /not mounted/);
  await assert.rejects(boneDry(biped), /no animation/);
  const model = forma(body);
  for (const invalid of ['model.glb', model.subarray(0, -1), Buffer.alloc(32), Buffer.from('glTF')]) {
    await assert.rejects(boneDry(reach, invalid), /GLB/);
  }
});
