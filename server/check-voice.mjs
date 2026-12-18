// Local administrator smoke test. No bot token, network or Codex account needed.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { videoProfile } from './profile.mjs';

const root = resolve(process.argv[2] ?? '/opt/video-engine');
const { voice } = videoProfile();
const script = fileURLToPath(new URL('../plugins/video-engine/skills/make-video/scripts/vieneu_tts.py', import.meta.url));
const cwd = await mkdtemp(join(tmpdir(), 'check-voice-'));
try {
  await writeFile(join(cwd, 'lines.txt'), 'Xin chào, đây là một đoạn thử giọng.\nHello, this is a voice test.\n');
  execFileSync(join(root, 'venv/bin/python'), [script, '--offline', '--models',
    join(root, 'models'), '--voice', voice.preset], {
    cwd, stdio: ['ignore', 'inherit', 'inherit'], timeout: 120000, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' },
  });
  console.log(voice.engine + ' ' + voice.preset + ' đã tạo được cả hai bản thu ngoại tuyến.');
} catch {
  console.error('Thử giọng thất bại. Kiểm tra /opt/video-engine/venv và /opt/video-engine/models theo server/README.md.');
  process.exitCode = 1;
} finally {
  await rm(cwd, { recursive: true, force: true });
}
