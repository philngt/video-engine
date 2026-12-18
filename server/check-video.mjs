// A synthetic pattern, no user file or Telegram call. Only --review contacts a model.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runAgent } from './agent.mjs';
import { verifyVideo } from './artifact.mjs';
import { configFromEnv } from './config.mjs';
import { parseReview } from './production.mjs';
import { stageThree } from './three.mjs';
import { analyzeVideo } from './visual.mjs';

const dir = await mkdtemp(join(tmpdir(), 'video-engine-probe-'));
const signal = AbortSignal.timeout(120_000);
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
  if (process.argv.includes('--review')) {
    hint = 'Kiểm tra cấu hình bot trong .env.';
    const config = configFromEnv();
    const model = config.reviewModel || config.model || config.models[0] || '';
    hint = 'Kiểm tra đăng nhập Codex và VIDEO_REVIEW_MODEL có hỗ trợ ảnh, JSON.';
    const reply = await runAgent({ bin: config.bin, model, mode: 'review', phase: 'draft',
      signal, sheet, metrics, allowStill: false });
    const result = parseReview(reply);
    console.log('Model ' + (model || 'mặc định của Codex') + ' đã trả nhận xét hợp lệ (' +
      result.verdict + ') cho mẫu thử.');
  }
} catch {
  console.error(hint);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
