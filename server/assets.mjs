import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { prepareImage } from './image.mjs';
import { MAX_IMAGE_BYTES } from './telegram.mjs';

const fallback = 'Chưa nhận được ảnh tạo sẵn hợp lệ. Tự dựng bằng công cụ cục bộ và ghi nhận giới hạn.';
const privateData = /https?:\/\/|github_pat_|gh[opsur]_[\w-]{10}|sk-[\w-]{12}|AKIA[0-9A-Z]{16}|\d{5,}:[\w-]{15}|BEGIN [\w ]*PRIVATE KEY|\b(?:bearer\s+|(?:password|secret|access[-_ ]?token|api[-_ ]?key|mật khẩu)\s*[:=])/iu;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
// Keep verified source identities out of the renderer, saved session and
// recovery prompts. After a restart a missing asset can be drawn locally.
const originals = new WeakMap();

function check(ok) {
  if (!ok) throw new Error('Invalid image asset');
}

// The CLI saves images even for ephemeral sessions. Never scan the cache or
// accept a thread ID, directory or arbitrary path from the model's answer.
async function imageDirectory(thread) {
  check(typeof thread === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(thread));
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const images = join(home, 'generated_images');
  const dir = join(images, thread);
  check(isAbsolute(home) && (await lstat(home)).isDirectory() &&
    (await lstat(images)).isDirectory() && (await lstat(dir)).isDirectory());
  return dir;
}

async function readAsset(dir, name, signal) {
  check(typeof name === 'string' && /^[\w-]{1,240}\.(?:png|jpe?g)$/i.test(name));
  const file = join(dir, name);
  const before = await lstat(file);
  check(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= MAX_IMAGE_BYTES);
  const handle = await open(file, readFlags);
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.dev === before.dev && stat.ino === before.ino &&
      stat.size === before.size);
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      check(bytesRead > 0);
      offset += bytesRead;
    }
    check((await handle.stat()).ctimeMs === before.ctimeMs);
    check(/\.png$/i.test(name) ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      : bytes.subarray(0, 3).toString('hex') === 'ffd8ff');
    return bytes;
  } finally { await handle.close(); }
}

export async function prepareAssets(job, agent, task = job) {
  const { runtime, direction, bin, model, signal } = job;
  signal.throwIfAborted();
  if (!Array.isArray(direction?.assets) || !direction.assets.length) return '';
  if (!runtime?.imageGeneration) return 'Máy chủ đã tắt tạo ảnh. Dựng bằng công cụ cục bộ.';
  const assets = direction.assets.slice(0, 4).map(prompt =>
    typeof prompt === 'string' && prompt.length <= 1200 && !privateData.test(prompt) ? prompt.trim() : '');
  if (!assets.some(Boolean)) return fallback;

  let sandbox, output, thread, files;
  const cached = originals.get(task);
  if (job.recovery && !cached) return fallback;
  const ready = [];
  const verified = Array(assets.length).fill(null);
  try {
    if (job.recovery) {
      thread = cached.thread;
      files = cached.verified.map(record => record?.name);
    } else {
      sandbox = await mkdtemp(join(tmpdir(), 'video-engine-assets-'));
      const timeout = Math.min(480_000, (job.quality?.timeoutMinutes ?? 90) * 15_000);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      const answer = await agent({ mode: 'assets', model, bin, runtime, effort: direction.effort,
        signal: deadline, jobDir: sandbox, text: JSON.stringify({ assets }),
        onAssetThread: id => { thread ??= id; } });
      deadline.throwIfAborted();
      files = JSON.parse(answer)?.files;
    }
    check(Array.isArray(files) && files.length === assets.length);
    const dir = await imageDirectory(thread);
    output = await mkdtemp(join(job.jobDir, 'assets-'));
    for (const [i, name] of files.entries()) {
      signal.throwIfAborted();
      if (!assets[i] || !name) continue;
      const target = 'asset-' + (i + 1) + '.png';
      try {
        const bytes = await readAsset(dir, name, signal);
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (job.recovery) check(digest === cached.verified[i].digest);
        // Decode, strip metadata, enforce pixel bounds and re-encode. Keep
        // the sender's own reference.png in the project root untouched.
        await prepareImage(output, bytes, signal);
        await rename(join(output, 'reference.png'), join(output, target));
        verified[i] = { name, digest };
        ready.push(basename(output) + '/' + target);
      } catch {
        signal.throwIfAborted();
        await rm(join(output, 'reference.png'), { force: true });
      }
    }
    signal.throwIfAborted();
    if (!ready.length) return fallback;
    if (!job.recovery) originals.set(task, { thread, verified });
    return 'Ảnh theo số thứ tự trong assets, bắt đầu từ 1. ' + ready.join(', ') + '. ' +
      'Kiểm tra từng ảnh trước khi ghép cảnh.' +
      (ready.length < assets.length ? ' Tự dựng phần còn thiếu bằng công cụ cục bộ.' : '');
  } catch {
    signal.throwIfAborted();
    return fallback;
  } finally {
    if (sandbox) await rm(sandbox, { recursive: true, force: true }).catch(() => {});
    if (output && (!ready.length || signal.aborted)) {
      await rm(output, { recursive: true, force: true }).catch(() => {});
    }
    signal.throwIfAborted();
  }
}
