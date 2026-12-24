// Run inside the film job. Only the caller decides where to save returned GLBs.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The two local exporters produce self-contained GLB 2.0 with JSON + BIN.
// Reject empty scenes, external resources and static exports of a requested clip.
function glb(data, animated = false) {
  const invalid = () => { throw new Error('Expected a self-contained mesh GLB'); };
  if (!(data instanceof Uint8Array) || data.length < 32) invalid();
  const bytes = Buffer.from(data);
  const bin = 20 + bytes.readUInt32LE(12);
  if (bytes.toString('latin1', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length || bin % 4 || bin + 8 >= bytes.length ||
      bytes.toString('latin1', 16, 20) !== 'JSON' ||
      bytes.readUInt32LE(bin + 4) !== 0x004e4942 ||
      bytes.readUInt32LE(bin) !== bytes.length - bin - 8) invalid();
  let scene;
  try { scene = JSON.parse(bytes.toString('utf8', 20, bin)); } catch { invalid(); }
  const length = scene?.buffers?.[0]?.byteLength;
  if (scene?.asset?.version !== '2.0' || scene.buffers?.length !== 1 ||
      !Number.isInteger(length) || length <= 0 || Math.ceil(length / 4) * 4 !== bytes.readUInt32LE(bin) ||
      'uri' in scene.buffers[0] || scene.images?.some(image => 'uri' in image) ||
      !scene.nodes?.some(node => scene.meshes?.[node.mesh]?.primitives?.some(p =>
        scene.accessors?.[p.attributes?.POSITION]?.count > 0))) invalid();
  if (animated && !scene.animations?.some(clip => clip.channels?.some(channel => {
    const sampler = clip.samplers?.[channel.sampler];
    return scene.nodes[channel.target?.node] && scene.accessors[sampler?.input]?.count > 1 &&
      scene.accessors[sampler?.output]?.count > 1;
  }))) throw new Error('BoneDry produced no animation');
  return bytes;
}

export async function createModels(directory = resolve('model-tools')) {
  const file = name => resolve(directory, name);
  const installed = (...names) => names.every(name => existsSync(file(name)));
  let engine;
  if (installed('edge.mjs', 'forma.wasm')) {
    const { loadForma } = await import(pathToFileURL(file('edge.mjs')));
    engine = await loadForma(await readFile(file('forma.wasm')));
  }

  function forma(source) {
    if (!engine) throw new Error('Forma unavailable. Install edge.mjs and forma.wasm in model-tools.');
    if (typeof source !== 'string' || !source.trim()) throw new Error('Expected Forma-Pipe source');
    const session = engine.createSession();
    try {
      const status = session.eval(source, { strict: true });
      if (!status.ok) throw new Error(status.text || 'Forma evaluation failed');
      if (!Object.keys(status.parts).length) throw new Error('Forma produced no named parts');
      return glb(session.exportSceneBytes('glb'));
    } finally {
      session.free();
    }
  }

  async function boneDry(code, model) {
    if (!installed('runtime.mjs', 'bonedry.wasm')) {
      throw new Error('BoneDry unavailable. Install runtime.mjs and bonedry.wasm in model-tools.');
    }
    if (typeof code !== 'string' || !code.trim()) throw new Error('Expected BoneDry-Pipe source');
    // A new virtual filesystem per clip prevents stale mounts or output.
    const { createBoneDryWasm } = await import(pathToFileURL(file('runtime.mjs')));
    const runtime = await createBoneDryWasm(file('bonedry.wasm'));
    if (model !== undefined) runtime.mountFile('model.glb', glb(model));
    const { resp, artifacts } = runtime.callJson({
      cmd: 'eval', code, strict: true, deny_warnings: true, out: ['clip.glb'],
    });
    // One collision can produce a message per frame. Keep the first
    // diagnostics actionable even for long clips.
    if (!resp.ok) throw new Error(String(resp.error || 'BoneDry evaluation failed').slice(0, 4096));
    const clip = artifacts.find(artifact => artifact.path === 'clip.glb');
    if (!clip) throw new Error('BoneDry did not export clip.glb');
    return glb(clip.bytes, true);
  }

  return { forma, boneDry };
}
