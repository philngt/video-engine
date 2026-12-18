import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../check-video.mjs', import.meta.url));
const supported = ['ffmpeg', 'ffprobe'].every(bin =>
  /^\s*fd\s*$/m.test(spawnSync(bin, ['-protocols'], { encoding: 'utf8' }).stdout)) &&
  spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout.includes('libx264 ');

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'offline-audit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const marker = join(dir, 'model-called');
  const bin = join(dir, 'fake-codex.mjs');
  await writeFile(bin, `#!${process.execPath}
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'called');
`, { mode: 0o700 });
  function run(args, settings = {}) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8', timeout: 12_000, cwd: dir,
      env: { PATH: process.env.PATH, CODEX_BIN: bin, TELEGRAM_BOT_TOKEN: '1:' + 'x'.repeat(24),
        TELEGRAM_OWNER_ID: '1', ...settings },
    });
    assert.ifError(result.error);
    assert.equal(existsSync(marker), false);
    assert.ok(!(result.stdout + result.stderr).includes(dir));
    return result;
  }
  return { dir, run };
}

test('reject ambiguous options before starting any model or inspecting a file', async t => {
  const { dir, run } = await fixture(t);
  for (const args of [['--file'], ['--file', ''], ['--file', '--review'], ['--review', '--file', dir],
    ['--file', dir, '--review'], ['--review', '--review'], ['--unknown']]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Cách dùng/);
    assert.equal(result.stdout, '');
  }
});

test('offline audit rejects missing, empty, non-file, linked and oversized inputs', async t => {
  const { dir, run } = await fixture(t);
  const empty = join(dir, 'empty.mp4');
  const large = join(dir, 'large.mp4');
  await writeFile(empty, '');
  await writeFile(large, '');
  await truncate(large, 50_000_001);
  const files = [dir, empty, large, join(dir, 'missing.mp4')];
  if (process.platform !== 'win32') {
    const target = join(dir, 'target.mp4');
    const link = join(dir, 'link.mp4');
    await writeFile(target, 'invalid media');
    await symlink(target, link);
    files.push(link);
  }
  for (const file of files) {
    const result = run(['--file', file]);
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.metrics, null);
    assert.match(report.issues[0], /50 MB/);
  }
});

test('offline audit applies server thresholds and distinguishes warnings from failures',
  { skip: !supported }, async t => {
    const { dir, run } = await fixture(t);
    const file = join(dir, 'small motion.mp4');
    const movie = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'color=white:s=256x144:r=24:d=18[bg];color=red:s=24x24:r=24:d=18[fg];[bg][fg]overlay=x=100+70*sin(t*4):y=60',
      '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
    assert.equal(movie.status, 0, movie.stderr.toString());
    const failed = run(['--file', file]);
    assert.equal(failed.status, 1);
    assert.match(JSON.parse(failed.stdout).issues.join(' '), /720 px/);

    const audit = run(['--file', file], { VIDEO_MIN_SHORT_SIDE: '144' });
    assert.equal(audit.status, 0, audit.stdout);
    const { metrics, issues, warnings } = JSON.parse(audit.stdout);
    assert.equal(metrics.frames, 432);
    assert.deepEqual(issues, []);
    assert.equal(metrics.slideshowRisk, true);
    assert.match(warnings.join(' '), /ít thay đổi/);
    assert.equal(metrics.layoutRisk, true);
    assert.deepEqual(metrics.layoutFrames, [1, 24]);
    assert.equal(metrics.similarLayoutFraction, 1);
    assert.ok(warnings.join(' ').includes(metrics.layoutWindow.join('–')));
  });
