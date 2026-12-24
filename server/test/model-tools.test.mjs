import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const none = { forma: false, bonedry: false, blender: false };
const files = ['edge.mjs', 'forma.wasm', 'runtime.mjs', 'bonedry.wasm'];
const payload = name => 'throw new Error("never execute ' + name + '")';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'model kits-'));
  const previous = process.env.PATH;
  process.env.PATH = '';
  t.after(async () => {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
    await rm(dir, { force: true, recursive: true });
  });
  const source = join(dir, 'input');
  const cache = join(dir, '.model-tools');
  const job = join(dir, 'job');
  const dest = join(job, 'model-tools');
  const cli = join(dir, 'model-tools.mjs');
  await mkdir(source);
  await mkdir(job);
  // Use tiny stand-ins for the four pinned files in an isolated copy only.
  // Production has no option to override the checksums or upstream URLs.
  const code = await readFile(new URL('../model-tools.mjs', import.meta.url), 'utf8');
  const copy = code.replace(/(\/([a-z]+\.(?:mjs|wasm))', )\d+, '[a-f0-9]{64}'/gu, (_, prefix, name) => {
    const data = payload(name);
    return prefix + data.length + ", '" + createHash('sha256').update(data).digest('hex') + "'";
  });
  await writeFile(cli, copy);
  const tools = await import(pathToFileURL(cli));
  const install = (...args) => promisify(execFile)(process.execPath, [cli, '--from', source, ...args]);
  for (const name of files) await writeFile(join(source, name), payload(name));
  return { ...tools, dir, cache, source, job, dest, install, cli };
}

test('an absent model kit is optional, and capability checks never stage or download', async t => {
  const { dir, job, modelToolCapabilities, stageModelTools } = await fixture(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('No network'); });
  const before = await readdir(dir);
  assert.deepEqual(await modelToolCapabilities(), none);
  assert.deepEqual(await stageModelTools(job), none);
  assert.deepEqual(await readdir(dir), before);
  assert.deepEqual(await readdir(job), []);
  assert.equal(fetch.mock.callCount(), 0);
});

test('offline setup verifies both pairs and stages independent copies without importing them', async t => {
  const { cache, source, job, dest, install, stageModelTools, modelToolCapabilities } = await fixture(t);
  await writeFile(join(source, 'extra.js'), 'unused');
  await install();
  const ready = { forma: true, bonedry: true, blender: false };
  assert.deepEqual(await modelToolCapabilities(), ready);
  assert.deepEqual(await readdir(job), []);
  assert.deepEqual(await stageModelTools(job), ready);
  assert.deepEqual((await readdir(dest)).sort(), [...files].sort());
  for (const name of files) assert.equal(await readFile(join(dest, name), 'utf8'), payload(name));
  await writeFile(join(dest, 'edge.mjs'), 'edited');
  assert.equal(await readFile(join(cache, 'edge.mjs'), 'utf8'), payload('edge.mjs'));
  await assert.rejects(stageModelTools(job), { code: 'EEXIST' });
  assert.equal(await readFile(join(dest, 'edge.mjs'), 'utf8'), 'edited');
});

test('one complete offline engine works, partial upgrades and wrong digests are rejected', async t => {
  const { source, cache, install, modelToolCapabilities } = await fixture(t);
  await rm(join(source, 'runtime.mjs'));
  await assert.rejects(install(), /bonedry/u);
  await assert.rejects(lstat(cache), { code: 'ENOENT' });
  await rm(join(source, 'bonedry.wasm'));
  await install();
  await writeFile(join(source, 'edge.mjs'), payload('edge.mjs').toUpperCase());
  await assert.rejects(install(), /SHA-256/u);
  assert.deepEqual(await modelToolCapabilities(), { ...none, forma: true });
  await assert.rejects(install('--extra'), /setup:models/u);
});

test('every staging rechecks size and digest, withholding only the changed engine', async t => {
  const { cache, job, dest, install, stageModelTools, modelToolCapabilities } = await fixture(t);
  t.mock.method(console, 'warn', () => {});
  await install();
  assert.equal((await modelToolCapabilities()).forma, true);
  await writeFile(join(cache, 'forma.wasm'), payload('forma.wasm').toUpperCase());
  assert.deepEqual(await stageModelTools(job), { ...none, bonedry: true });
  assert.deepEqual((await readdir(dest)).sort(), ['bonedry.wasm', 'runtime.mjs']);
  await writeFile(join(cache, 'runtime.mjs'), 'short');
  assert.deepEqual(await modelToolCapabilities(), none);
});

test('symlinks in a kit or a job cannot redirect file reads or writes', async t => {
  if (process.platform === 'win32') return;
  const { cache, job, dest, install, source, stageModelTools, modelToolCapabilities } = await fixture(t);
  t.mock.method(console, 'warn', () => {});
  await install();
  await rm(join(cache, 'edge.mjs'));
  await symlink(join(source, 'edge.mjs'), join(cache, 'edge.mjs'));
  assert.deepEqual(await modelToolCapabilities(), { ...none, bonedry: true });
  await symlink(source, dest);
  await assert.rejects(stageModelTools(job), { code: 'EEXIST' });
  assert.ok((await lstat(dest)).isSymbolicLink());
  await rm(cache, { recursive: true });
  await symlink(source, cache);
  assert.deepEqual(await modelToolCapabilities(), none);
  await assert.rejects(install(), /không hợp lệ/u);
});

test('Blender probe uses a system location with a minimal environment and no film files', async t => {
  if (process.platform === 'win32') return;
  const { source, job, stageModelTools } = await fixture(t);
  const script = '#!/bin/sh\n[ "$PWD" = "/" ] && [ -z "$HOME" ] && ' +
    '[ "$*" = "--background --factory-startup --disable-autoexec --version" ] && echo "Blender 4.3.2"\n';
  await writeFile(join(job, 'blender'), script, { mode: 0o700 });
  process.env.PATH = ['.', job].join(delimiter);
  assert.deepEqual(await stageModelTools(job), none);
  process.env.PATH = source;
  await symlink(join(job, 'blender'), join(source, 'blender'));
  assert.deepEqual(await stageModelTools(job), none);
  await rm(join(source, 'blender'));
  await writeFile(join(source, 'blender'), script, { mode: 0o700 });
  assert.deepEqual(await stageModelTools(job), { ...none, blender: true });
  await writeFile(join(source, 'blender'), '#!/bin/sh\necho not-blender\n');
  assert.deepEqual(await stageModelTools(job), none);
});

test('explicit setup downloads only pinned revisions and refuses oversized bodies', async t => {
  const { cli, modelToolCapabilities } = await fixture(t);
  const forma = 'https://raw.githubusercontent.com/Maathony/forma-rust-blender-/afa9ca56b33616542f741b6ebda256ad27cc92d1/';
  const bone = 'https://raw.githubusercontent.com/wrong-nebula/bonedry/d9e347466d24891163e0ead9c23fe6a5d262b4a3/';
  const paths = [forma + 'lib/edge.mjs', forma + 'wasm/forma.wasm', bone + 'npm/lib/runtime.mjs', bone + 'npm/wasm/bonedry.wasm'];
  const setup = extra => {
    const mock = `
      const urls = ${JSON.stringify(paths)};
      const payload = ${payload};
      globalThis.fetch = async (url, options) => {
        if (url !== urls.shift() || options.redirect !== 'error' || !options.signal) throw new Error('Unexpected request');
        return new Response(payload(url.split('/').pop()) + ${JSON.stringify(extra)});
      };`;
    return promisify(execFile)(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock), cli]);
  };
  await assert.rejects(setup('!'), /quá lớn/u);
  assert.deepEqual(await modelToolCapabilities(), none);
  await setup('');
  assert.deepEqual(await modelToolCapabilities(), { ...none, forma: true, bonedry: true });
});
