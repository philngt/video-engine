import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readVoiceClip } from './artifact.mjs';
import { videoProfile } from './profile.mjs';

const run = promisify(execFile);
const scripts = fileURLToPath(new URL('../plugins/video-engine/skills/make-video/scripts/', import.meta.url));

export function speechLanguage(language) {
  const code = language?.split('-')[0];
  return code === 'vi' || code === 'en' ? code : 'auto';
}

export function voicePaths(override, env = process.env, preference = env.VIDEO_ENGINE_TTS_BACKEND || 'auto') {
  if (!['auto', 'rust', 'python'].includes(preference)) throw new Error('VIDEO_ENGINE_TTS_BACKEND');
  const local = join(env.HOME || homedir(), '.local', 'share', 'video-engine', 'voice');
  const legacy = '/opt/video-engine';
  const configured = env.VIDEO_ENGINE_VOICE_DIR;
  if (!override && configured && !isAbsolute(configured)) {
    throw new Error('VIDEO_ENGINE_VOICE_DIR cần đường dẫn tuyệt đối.');
  }
  const installed = dir => existsSync(join(dir, 'venv/bin/python')) && existsSync(join(dir, 'models'));
  const legacyDefault = !override && !configured && !installed(local) && installed(legacy);
  const root = resolve(override || configured || (legacyDefault ? legacy : local));
  if (root === '/' || /[\x00-\x1f\x7f]/u.test(root)) throw new Error('Thư mục giọng không hợp lệ.');
  const venv = join(root, 'venv');
  const models = join(root, 'models');
  // Running jobs never download or replace an engine. Only setup upgrades
  // existing auto installations to the pinned Rust release.
  const installedRust = existsSync(join(models, 'vieneu-rust-v0.2.8'));
  const backend = preference === 'auto' ? (installedRust ? 'rust' : 'python') : preference;
  return { root, venv, fallbackRoot: legacyDefault ? local : undefined,
    python: join(venv, 'bin/python'), models, backend,
    setupBackend: preference === 'auto' ? 'rust' : preference,
    rustInstaller: join(scripts, 'setup_vieneu_rust.py'),
    script: join(scripts, 'vieneu_tts.py'), requirements: join(scripts, 'requirements-voice.txt') };
}

// Recalculate the expected words with the installed script, never a copy in
// the writable job. The --normalize-only path requires no models or network.
export async function speechPreview(lines, language, signal) {
  const args = ['-I', '-B', voicePaths().script, '--normalize-only', '--language', speechLanguage(language)];
  const task = run('python3', args, { signal, timeout: 10000, maxBuffer: 1024 * 1024,
    env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } });
  task.child.stdin.on('error', () => {}); // early exit is reported by execFile
  task.child.stdin.end(lines);
  return (await task).stdout.trim();
}

export async function verifySpeech(job, lines) {
  const {jobDir, signal, narrationLanguage, narrator} = job;
  // A short film can use an external recording. Generated takes keep the
  // preset sidecar. Episode sections always use the channel's preset.
  if (!job.section && !existsSync(join(jobDir,'voice','00.voice'))) return;
  const original = lines.split(/\r?\n/);
  if (original.length > 2048) throw Error('Too many voice clips');
  const expected = await speechPreview(original.map(line => line.trim()).join('\n'),narrationLanguage,signal);
  const words = expected.split('\n');
  for (const [i,line] of original.entries()) {
    signal.throwIfAborted();
    const take = await readVoiceClip(jobDir,i);
    if (take.line !== line.trim() || (narrator && take.preset !== narrator) ||
        /[\r\n]/.test(take.spoken)) throw Error('Stale recording');
    if (take.spoken !== words[i]) throw Error('Unexpected TTS transcript');
  }
  if (words.length !== original.length) throw Error('Unexpected TTS transcript');
  return expected;
}

export function videoPermissions({ venv, models }) {
  const read = [venv, models].map(p => JSON.stringify(p) + '="read"').join(',');
  return '{filesystem={":minimal"="read",":workspace_roots"={"."="write"},' +
    read + '},network={enabled=false}}';
}

function explain(error, sandbox) {
  const trace = error.stderr || '';
  if (sandbox && trace.includes('Missing optional dependency @openai/codex-')) {
    return 'Codex CLI thiếu gói thực thi cho nền tảng này. Chạy npm run setup:codex rồi kiểm tra CODEX_BIN trong .env.';
  }
  if (sandbox && error.code === 'EACCES') return 'Không có quyền thực thi Codex CLI. Kiểm tra CODEX_BIN.';
  if (sandbox && trace.includes('bwrap:')) return 'Codex đã chạy nhưng không khởi tạo được sandbox. Kiểm tra lỗi bwrap bên dưới.';
  if (error.code === 'EACCES' || trace.includes('PermissionError:')) return 'Không có quyền đọc mô hình hoặc chạy Python.';
  if (error.code === 'ENOENT') return sandbox ? 'Không tìm thấy Codex CLI. Kiểm tra CODEX_BIN hoặc chạy npm run setup:codex.' : 'Không tìm thấy Python trong venv.';
  if (error.killed) return 'Thử giọng quá thời gian.';
  if (trace.includes('SHA-256 mismatch')) return 'Có tệp VieNeu sai SHA-256. Đặt VIDEO_ENGINE_VOICE_DIR sang thư mục mới.';
  if (trace.includes('setup_vieneu_rust.py')) return 'Thiếu bản chạy hoặc trọng số VieNeu Rust Q8 ngoại tuyến.';
  if (trace.includes('VieNeu Rust worker')) return 'Tiến trình VieNeu Rust không tạo được lời đọc.';
  if (trace.includes('FileNotFoundError: Missing')) return 'Thiếu trọng số VieNeu ngoại tuyến.';
  if (trace.includes('ModuleNotFoundError:') || trace.includes('ImportError:')) return 'Thiếu thư viện Python hoặc sai phiên bản.';
  if (sandbox) return 'Chưa chạy được giọng trong sandbox Codex. Kiểm tra CLI, quyền và Python gốc của venv.';
  return 'VieNeu không tạo đủ hai tệp âm thanh.';
}

// The diagnostic always runs a trusted script with fixed text in a fresh
// directory. No user files, job code, credentials or agent replies are executed.
export async function checkVoice(paths, { signal, sandbox = false, bin = 'codex' } = {}) {
  signal?.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), 'check-voice-'));
  try {
    await access(paths.python, constants.X_OK);
    await writeFile(join(cwd, 'lines.txt'), 'Xin chào, đây là một đoạn thử giọng.\nHello, this is a voice test.\n');
    await copyFile(paths.script, join(cwd, 'vieneu_tts.py'));
    const args = [paths.python, '-I', '-B', 'vieneu_tts.py', '--offline', '--models',
      paths.models, '--backend', paths.backend, '--voice', videoProfile().voice.preset];
    // Keep Codex home out of the scratch directory it uses for temporary files.
    const tmp = join(cwd, 'tmp');
    await mkdir(tmp);
    if (sandbox) await mkdir(join(cwd, '.codex'));
    const command = sandbox ? [bin, 'sandbox', '-C', cwd, '-c', 'default_permissions="video"',
      '-c', 'permissions.video=' + videoPermissions(paths), '-P', 'video', '--', ...args] : args;
    const { stdout } = await run(command[0], command.slice(1), {
      cwd, signal, timeout: 120000, killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: tmp, LANG: 'C.UTF-8', CODEX_HOME: join(cwd, '.codex') },
    });
    for (const name of ['00.wav', '01.wav']) {
      const file = await stat(join(cwd, 'voice', name)).catch(() => null);
      if (!file?.isFile() || file.size <= 44) throw new Error('Missing audio');
    }
    return stdout.trim();
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(explain(error, sandbox && error.path !== paths.python), { cause: error });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
