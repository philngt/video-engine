// Run manually as the account that runs the bot. Rendering stays offline.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { videoProfile } from './profile.mjs';
import { checkVoice, voicePaths } from './voice.mjs';

export async function setupVoice(paths, verify = checkVoice) {
  paths = { ...paths, backend: paths.setupBackend };
  // Never try to repair a system-wide installation implicitly.
  if (paths.fallbackRoot) {
    try {
      await verify(paths);
      return paths;
    } catch {
      console.log('Bản cài dùng chung chưa hoạt động. Đang cài riêng cho tài khoản chạy bot.');
      return setupVoice(voicePaths(paths.fallbackRoot, process.env, paths.backend), verify);
    }
  }
  const { venv, python, models, script, requirements } = paths;
  await mkdir(venv, { recursive: true, mode: 0o700 });
  const existing = await readdir(venv);
  if (existing.length) {
    if (!existing.includes('pyvenv.cfg')) throw new Error('Thư mục không phải venv, giữ nguyên ' + venv);
    try {
      await verify(paths);
      return paths;
    } catch {
      console.log('Đang kiểm tra lại thư viện và trọng số còn thiếu.');
    }
  }

  // Keep local proxy and CA configuration without handing bot credentials to pip.
  const keys = ['PATH', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
    'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'SSL_CERT_FILE',
    'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'PIP_CERT', 'PIP_PROXY', 'PIP_CACHE_DIR'];
  const env = Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const cwd = await mkdtemp(join(tmpdir(), 'setup-voice-'));
  env.HOME = env.TMPDIR = cwd;
  function run(bin, args, failure) {
    const result = spawnSync(bin, ['-I', ...args], {
      env, cwd, timeout: failure ? 900_000 : 15_000, killSignal: 'SIGKILL',
      stdio: failure ? ['ignore', 'inherit', 'inherit'] : 'ignore',
    });
    if (result.status !== 0 && failure) throw new Error(failure);
    return result.status === 0;
  }
  try {
    const version = 'import sys; old = sys.version_info < (3, 11); ';
    if (!existing.length) {
      const selected = process.env.VIDEO_ENGINE_PYTHON;
      const candidates = selected ? [selected] : ['python3.12', 'python3.11', 'python3'];
      const base = candidates.find(bin => run(bin, ['-c', version + 'sys.exit(old)']));
      if (!base) throw new Error('Cần Python 3.11 trở lên. Đặt VIDEO_ENGINE_PYTHON trỏ tới Python 3.12.');
      run(base, ['-m', 'venv', '--copies', venv], 'Không tạo được venv. Kiểm tra gói venv của ' + base + '.');
    }
    if (!run(python, ['-c', version + 'sys.exit(old or sys.prefix == sys.base_prefix)'])) {
      throw new Error('Cần venv riêng dùng Python 3.11 trở lên. Kiểm tra ' + python);
    }
    if (paths.backend === 'rust') {
      run(python, ['-B', paths.rustInstaller, '--models', models],
        'Chưa cài được VieNeu Rust Q8. Kiểm tra nền tảng, kết nối và SHA-256 ở trên.');
      await verify(paths);
      return paths;
    }
    if (!run(python, ['-m', 'pip', '--version'])) {
      run(python, ['-m', 'ensurepip'], 'Cần cài gói venv/ensurepip cho Python.');
    }
    const install = (...packages) => run(python,
      ['-m', 'pip', '--require-virtualenv', '--disable-pip-version-check', '--no-input', 'install', ...packages],
      'Chưa cài được thư viện. Kiểm tra lỗi pip ở trên.');
    install('pip>=23');
    install('-r', requirements, 'pillow', 'scipy', 'cairocffi');
    install('--no-deps', 'vieneu==3.8.7');
    await writeFile(join(cwd, 'lines.txt'), 'Xin chào.\n');
    run(python, [script, '--models', models, '--backend', 'python', '--voice', videoProfile().voice.preset],
      'Chưa tạo được giọng thử. Kiểm tra lỗi tải, xác minh trọng số hoặc chạy VieNeu ở trên.');
    await verify(paths);
    return paths;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    const paths = await setupVoice(voicePaths(process.argv[2]));
    console.log('Đã kiểm tra giọng ngoại tuyến (' + paths.backend + ') tại ' + paths.root);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
