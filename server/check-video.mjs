// --file always runs offline. Only the synthetic --review probe contacts a model.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runAgent } from './agent.mjs';
import { verifyVideo } from './artifact.mjs';
import { configFromEnv } from './config.mjs';
import { parseReview } from './review.mjs';
import { qualityFromEnv } from './profile.mjs';
import { modelToolCapabilities } from './model-tools.mjs';
import { stageThree } from './three.mjs';
import { analyzeVideo } from './visual.mjs';

// Offline files need two bounded decode passes plus the metadata probe.
const signal = AbortSignal.timeout(process.argv[2] === '--file' ? 270_000 : 120_000);

// Take a bounded snapshot before decoding. Never hand a user path to FFmpeg
// or inspect neighboring files, even if this came from a bot job directory.
async function snapshot(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 50_000_000) throw new Error('Invalid file');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const same = s => s.isFile() && s.ino === stat.ino && s.dev === stat.dev &&
      s.size === stat.size && s.ctimeMs === stat.ctimeMs && s.nlink === 1;
    if (!same(await file.stat())) throw new Error('Changed file');
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < stat.size;) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, stat.size - offset, offset);
      if (!bytesRead) throw new Error('Truncated file');
      offset += bytesRead;
    }
    if (!same(await file.stat())) throw new Error('Changed file');
    return new Blob([bytes], { type: 'video/mp4' });
  } finally {
    await file.close();
  }
}

async function audit(path) {
  let hint = 'Kiểm tra cấu hình chất lượng video.';
  try {
    const quality = qualityFromEnv(process.env);
    hint = 'Cần tệp MP4 thông thường, không liên kết, dung lượng tối đa 50 MB.';
    const clip = await snapshot(path);
    hint = 'Không giải mã được hình. Kiểm tra MP4 H.264, FFmpeg và FFprobe.';
    const { metrics, issues } = await analyzeVideo(clip, signal, quality);
    const warnings = [];
    if (metrics.slideshowRisk) warnings.push('Nhiều khung hình ít thay đổi. Xem lại hành động chính khi tắt tiếng.');
    if (metrics.layoutRisk) {
      const range = metrics.layoutWindow ? ' ở giây ' + metrics.layoutWindow.join('–') : '';
      warnings.push('Bố cục lặp lại' + range + '. Kiểm tra xem người xem có nhận ra hành động và kết quả không.');
    }
    console.log(JSON.stringify({ metrics, issues, warnings }));
    if (issues.length) process.exitCode = 1;
  } catch {
    console.log(JSON.stringify({ metrics: null, issues: [hint], warnings: [] }));
    process.exitCode = 1;
  }
}

async function probe(review) {
  const dir = await mkdtemp(join(tmpdir(), 'video-engine-probe-'));
  let hint = 'Kiểm tra FFmpeg, FFprobe, libx264, MJPEG và giao thức fd.';
  try {
    await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'testsrc2=s=1280x720:r=24:d=1', '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast',
      'final.mp4'], { cwd: dir, signal, env: { PATH: process.env.PATH } });
    const clip = await verifyVideo(dir, signal, { requireNarration: false });
    const { sheet, metrics, issues } = await analyzeVideo(clip, signal);
    if (issues.length) throw new Error('Probe failed');
    console.log('Đã giải mã MP4 thử và trích được ' + metrics.times.length + ' khung hình.');
    hint = 'Kiểm tra bộ dựng bằng npm run setup:three.';
    console.log(await stageThree(dir) ? 'Three.js đã sẵn sàng trên máy chủ.' :
      'Chưa bật Three.js. Có thể dựng bằng các công cụ khác.');
    const models = await modelToolCapabilities();
    console.log('Công cụ mô hình tùy chọn', models);
    if (review) {
      hint = 'Kiểm tra cấu hình bot trong .env.';
      const config = configFromEnv();
      const model = config.reviewModel || config.model || config.models[0] || '';
      hint = 'Kiểm tra đăng nhập Codex và VIDEO_REVIEW_MODEL có hỗ trợ ảnh, JSON.';
      const reply = await runAgent({ bin: config.bin, model, mode: 'review', phase: 'draft',
        signal, sheet, metrics, allowStill: false });
      const result = parseReview(reply, metrics, false);
      console.log('Model ' + (model || 'mặc định của Codex') + ' đã trả nhận xét hợp lệ (' +
        result.verdict + ') cho mẫu thử.');
    }
  } catch {
    console.error(hint);
    process.exitCode = 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (!args.length || (args.length === 1 && args[0] === '--review')) {
  await probe(args.length === 1);
} else if (args.length === 2 && args[0] === '--file' && args[1].trim() && !args[1].startsWith('-')) {
  await audit(args[1]);
} else {
  console.error('Cách dùng npm run check:video -- [--review | --file <video.mp4>]');
  process.exitCode = 1;
}
