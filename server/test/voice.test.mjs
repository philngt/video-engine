import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkVoice, voicePaths } from '../voice.mjs';
import { configFromEnv } from '../config.mjs';

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'TTS test '));
  t.after(() => rm(home, { recursive: true, force: true }));
  const paths = voicePaths(join(home, '.local/share/video-engine/voice'));
  await mkdir(join(paths.venv, 'bin'), { recursive: true });
  return { home, paths };
}

test('CLI, bot and permissions use one voice root, including a custom install', async t => {
  const { home, paths } = await fixture(t);
  await writeFile(paths.python, '');
  await mkdir(paths.models);
  const env = { HOME: home, VIDEO_ENABLED: 'true', TELEGRAM_OWNER_ID: '10',
    TELEGRAM_BOT_TOKEN: '12345:' + 'x'.repeat(32) };
  assert.equal(voicePaths(undefined, env).root, paths.root);
  assert.equal(configFromEnv(env).voiceDir, paths.root);
  assert.equal(configFromEnv(env).voiceBackend, 'python');
  assert.equal(voicePaths(undefined, env).setupBackend, 'rust');
  assert.equal(configFromEnv({ ...env, VIDEO_ENGINE_TTS_BACKEND: 'rust' }).voiceBackend, 'rust');
  await mkdir(join(paths.models, 'vieneu-rust-v0.2.8'));
  assert.equal(configFromEnv(env).voiceBackend, 'rust');
  assert.equal(configFromEnv({ ...env, VIDEO_ENGINE_TTS_BACKEND: 'python' }).voiceBackend, 'python');
  assert.throws(() => configFromEnv({ ...env, VIDEO_ENGINE_TTS_BACKEND: 'invalid' }), /VIDEO_ENGINE_TTS_BACKEND/);
  env.VIDEO_ENGINE_VOICE_DIR = join(home, 'other');
  assert.equal(configFromEnv(env).voiceDir, env.VIDEO_ENGINE_VOICE_DIR);
  assert.equal(voicePaths(undefined, env).root, env.VIDEO_ENGINE_VOICE_DIR);
  assert.equal(voicePaths(paths.root, env).root, paths.root);
  for (const bad of ['relative', '/', '/tmp/path\nentry']) {
    assert.throws(() => configFromEnv({ ...env, VIDEO_ENGINE_VOICE_DIR: bad }));
  }
});

test('diagnostic distinguishes broken Python, missing modules, missing weights and corrupt files',
  { skip: process.platform === 'win32' }, async t => {
    const { paths } = await fixture(t);
    await assert.rejects(checkVoice(paths), /Python trong venv/);
    for (const [trace, description] of [
      ['ModuleNotFoundError: package', /thư viện Python/],
      ['FileNotFoundError: Missing /path. Run setup_vieneu_rust.py', /VieNeu Rust/],
      ['RuntimeError: VieNeu Rust worker failed', /VieNeu Rust/],
      ['FileNotFoundError: Missing weights', /trọng số/],
      ['ValueError: SHA-256 mismatch', /SHA-256/],
      ['PermissionError: file', /quyền/],
    ]) {
      await writeFile(paths.python, '#!/bin/sh\necho "private ' + trace + '" >&2\nexit 1\n', { mode: 0o700 });
      await assert.rejects(checkVoice(paths), error =>
        description.test(error.message) && !error.message.includes('private'));
    }
    await assert.rejects(checkVoice(paths, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  });

test('probe runs fixed text offline and rejects a zero exit with missing audio',
  { skip: process.platform === 'win32' }, async t => {
    const { paths } = await fixture(t);
    const old = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = 'secret';
    t.after(() => {
      if (old === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = old;
    });
    await writeFile(paths.python, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    await assert.rejects(checkVoice(paths), /hai tệp/);
    await writeFile(paths.python, `#!${process.execPath}
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.TELEGRAM_BOT_TOKEN || !args.includes('--offline') ||
    args[args.indexOf('--backend') + 1] !== 'rust' || !args.includes('Adam') || !readFileSync('lines.txt', 'utf8').includes('Xin chào')) process.exit(1);
mkdirSync('voice');
for (const path of ['00.wav','01.wav']) writeFileSync('voice/' + path,Buffer.alloc(256));
console.log('checked');
`);
    assert.equal(await checkVoice({ ...paths, backend: 'rust' }), 'checked');
  });
