// Fixed probes only. Never execute anything from an existing job on the host.
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { codexBin } from './config.mjs';
import { stageModelTools } from './model-tools.mjs';
import { videoPermissions, voicePaths } from './voice.mjs';

const exec = promisify(execFile);
const scripts = new URL('../plugins/video-engine/skills/make-video/scripts/', import.meta.url);
const sandbox = process.argv.includes('--sandbox');
const cwd = await mkdtemp(join(tmpdir(), 'check-models-'));
const env = { PATH: process.env.PATH, HOME: cwd, TMPDIR: join(cwd, 'tmp'),
  LANG: 'C.UTF-8', CODEX_HOME: join(cwd, '.codex') };

async function run(...command) {
  if (sandbox) command = [codexBin(), 'sandbox', '-C', cwd, '-c', 'default_permissions="video"',
    '-c', 'permissions.video=' + videoPermissions(voicePaths()), '-P', 'video', '--', ...command];
  const { stdout } = await exec(command[0], command.slice(1), {
    cwd, env, timeout: 120_000, killSignal: 'SIGKILL', encoding: 'buffer',
  });
  return stdout;
}

async function mask(frame) {
  const alpha = await run('ffmpeg', '-v', 'error', '-i', frame + '.png',
    '-vf', 'alphaextract', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1');
  const count = alpha.reduce((sum, a) => sum + (a >= 128), 0);
  if (alpha.length !== 320 ** 2 || count < 10000 || count > 80000) throw new Error('Sai nền hoặc thiếu nhân vật.');
  return alpha;
}

try {
  const available = await stageModelTools(cwd);
  const missing = Object.keys(available).filter(name => !available[name]);
  if (missing.length) throw new Error('Thiếu ' + missing.join(', ') + '. Kiểm tra npm run setup:models và blender trong PATH.');
  await mkdir(env.TMPDIR);
  await mkdir(env.CODEX_HOME);
  for (const name of ['scene_models.mjs', 'robot_example.mjs', 'blender_scene.py']) {
    await copyFile(new URL(name, scripts), join(cwd, name));
  }
  for (const name of ['model-probe.mjs', 'model-probe.py']) {
    await copyFile(new URL('./fixtures/' + name, import.meta.url), join(cwd, name));
  }
  await run('node', 'model-probe.mjs');
  await run('blender', '-b', '-t', '2', '--factory-startup', '--disable-autoexec',
    '--python-exit-code', '1', '-P', 'model-probe.py');
  const first = await mask(1), last = await mask(24);
  // The arm on the right must move while the torso and head stay fixed.
  let moved = 0, drift = 0;
  for (let i = 0; i < first.length; i++) {
    if (Math.abs(first[i] - last[i]) < 128) continue;
    if (i % 320 >= 176) moved++;
    else drift++;
  }
  if (moved < 1000 || drift > 300) throw new Error('Chuyển động tay hoặc thân sai.');
  console.log('Forma → BoneDry → Blender CPU đạt. Đã kiểm tra chớp mắt và hai khung PNG nền trong suốt.',
    'Số điểm ảnh đổi ở tay', moved, 'và phần còn lại', drift);
} catch (error) {
  console.error(error.message.slice(0, 1200));
  if (error.stdout?.length) console.error(error.stdout.toString().slice(-800));
  process.exitCode = 1;
} finally {
  await rm(cwd, { recursive: true, force: true });
}
