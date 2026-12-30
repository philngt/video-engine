import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setupVoice } from '../setup-voice.mjs';
import { voicePaths } from '../voice.mjs';

function fixture(t, backend = 'auto') {
  const root = mkdtempSync(join(tmpdir(), 'voice setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return voicePaths(root, { VIDEO_ENGINE_TTS_BACKEND: backend });
}

test('reuse a healthy voice installation and preserve unrelated files', async t => {
  const paths = fixture(t);
  mkdirSync(paths.venv);
  const sentinel = join(paths.venv, 'keep');
  writeFileSync(sentinel, 'existing');
  await assert.rejects(setupVoice(paths, assert.fail), /không phải venv/);
  writeFileSync(join(paths.venv, 'pyvenv.cfg'), '');
  let checks = 0;
  await setupVoice(paths, () => { checks++; });
  assert.equal(checks, 1);
  assert.equal(readFileSync(sentinel, 'utf8'), 'existing');
});

for (const backend of ['auto', 'python']) {
  test(`bootstrap ${backend} uses a dedicated venv, excludes secrets and verifies offline before success`,
  { skip: process.platform === 'win32' }, async t => {
    const paths = fixture(t, backend);
    const base = join(paths.root, 'mock python');
    const log = join(paths.root, 'calls.jsonl');
    for (const [key, value] of Object.entries({ VIDEO_ENGINE_PYTHON: base, TELEGRAM_BOT_TOKEN: 'private' })) {
      const old = process.env[key];
      t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
      process.env[key] = value;
    }
    writeFileSync(base, `#!${process.execPath}
import { appendFileSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
if ('TELEGRAM_BOT_TOKEN' in process.env || process.env.HOME !== process.env.TMPDIR) process.exit(2);
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args.includes('venv')) {
  const venv = args.at(-1);
  mkdirSync(join(venv, 'bin'));
  writeFileSync(join(venv, 'pyvenv.cfg'), '');
  copyFileSync(process.argv[1], join(venv, 'bin/python'));
}
`, { mode: 0o700 });
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').map(s => JSON.parse(s));
    await assert.rejects(setupVoice(paths, () => { throw new Error('offline check failed'); }),
      /offline check failed/);
    const commands = calls();
    assert.equal(commands.filter(a => a.includes('venv')).length, 1);
    const installs = commands.filter(a => a.includes('install'));
    if (backend === 'auto') {
      assert.deepEqual(installs, []);
      assert.deepEqual(commands.at(-1), ['-I', '-B', paths.rustInstaller, '--models', paths.models]);
    } else {
      assert.ok(installs.every(a => a.includes('--require-virtualenv')));
      assert.ok(installs.some(a => a.includes(paths.requirements)));
      assert.ok(installs.some(a => a.includes('--no-deps') && a.includes('vieneu==3.8.7')));
      assert.deepEqual(commands.at(-1), ['-I', paths.script, '--models', paths.models, '--backend', 'python', '--voice', 'Adam']);
    }
    await setupVoice(paths, active => assert.equal(active.backend, backend === 'auto' ? 'rust' : 'python'));
    assert.deepEqual(calls(), commands);
  });
}

test('a broken shared installation falls back to the user without modifying the shared tree', async t => {
  const shared = fixture(t), user = fixture(t);
  mkdirSync(user.venv);
  writeFileSync(join(user.venv, 'pyvenv.cfg'), '');
  const candidate = { ...shared, fallbackRoot: user.root };
  const first = await setupVoice(candidate, () => {});
  assert.equal(first.root, shared.root);
  const result = await setupVoice(candidate, paths => {
    if (paths.root === shared.root) throw new Error('broken');
  });
  assert.equal(result.root, user.root);
  assert.throws(() => readFileSync(shared.venv), { code: 'ENOENT' });
});
