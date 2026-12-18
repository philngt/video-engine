import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { codexBin, configFromEnv } from '../config.mjs';

const run = promisify(execFile);
const check = fileURLToPath(new URL('../check-voice.mjs', import.meta.url));

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'codex cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('use only a verified local CLI, preserving CODEX_BIN precedence', async t => {
  const dir = await fixture(t);
  assert.equal(codexBin({}, dir), 'codex');
  await mkdir(join(dir, 'node_modules/.bin'), { recursive: true });
  const bin = join(dir, 'node_modules/.bin/codex');
  await writeFile(bin, '');
  assert.equal(codexBin({}, dir), 'codex');
  await writeFile(join(dir, 'verified'), '');
  assert.equal(codexBin({}, dir), bin);
  assert.equal(codexBin({ CODEX_BIN: '/opt/my-codex' }, dir), '/opt/my-codex');
  assert.equal(codexBin({ CODEX_BIN: 'codex' }, dir), 'codex');
  assert.throws(() => codexBin({ CODEX_BIN: './untrusted' }, dir), /CODEX_BIN/);
  const env = { TELEGRAM_BOT_TOKEN: '12345:' + 'x'.repeat(32), TELEGRAM_OWNER_ID: '10' };
  assert.equal(configFromEnv(env).bin, codexBin(env));
});

test('keep the launcher error even with a long Node stack and distinguish a bwrap failure',
  { skip: process.platform === 'win32' }, async t => {
    const dir = await fixture(t);
    const env = { PATH: process.env.PATH, TELEGRAM_BOT_TOKEN: 'private-test',
      VIDEO_ENGINE_VOICE_DIR: dir, CODEX_BIN: join(dir, 'stub') };
    await mkdir(join(dir, 'venv/bin'), { recursive: true });
    await writeFile(join(dir, 'venv/bin/python'), `#!${process.execPath}
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('voice');
for (const file of ['00.wav','01.wav']) writeFileSync('voice/' + file,Buffer.alloc(128));
`, { mode: 0o700 });
    for (const [message, hint] of [
      ['Error: Missing optional dependency @openai/codex-linux-x64', /npm run setup:codex/],
      ['bwrap: loopback: Operation not permitted', /không khởi tạo được sandbox/],
    ]) {
      await writeFile(env.CODEX_BIN, `#!${process.execPath}
import { existsSync } from 'node:fs';
const { CODEX_HOME, TMPDIR, TELEGRAM_BOT_TOKEN } = process.env;
if (!existsSync(CODEX_HOME) || !existsSync(TMPDIR) || CODEX_HOME.startsWith(TMPDIR) ||
    TELEGRAM_BOT_TOKEN || process.argv[2] !== 'sandbox') process.exit(10);
console.error(${JSON.stringify(message)});
for (let i=0;i<12;i++) console.error('    at file:///bin/codex.js:113:20');
console.error('Node.js v22.22.0');
process.exit(1);
`, { mode: 0o700 });
      await assert.rejects(run(process.execPath, [check, '--sandbox'], { cwd: dir, env }), error => {
        assert.equal(error.code, 1);
        assert.ok(error.stdout.includes(env.CODEX_BIN));
        assert.ok(error.stderr.includes(message));
        assert.match(error.stderr, hint);
        assert.doesNotMatch(error.stderr, /private-test|at file:|setup:voice/);
        return true;
      });
    }
  });
