import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_IMAGE_BYTES } from './telegram.mjs';

function demuxer(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpeg_pipe';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png_pipe';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' &&
      !(bytes.toString('latin1', 12, 16) === 'VP8X' && (bytes[20] & 2))) return 'webp_pipe';
  throw new Error('Unsupported image');
}

// Decode exactly one bounded raster. Never use a Telegram filename, metadata,
// URL or caption as a local path, option, or filter. Keep small text legible.
export async function prepareImage(dir, bytes, signal) {
  signal?.throwIfAborted();
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_IMAGE_BYTES) throw new Error('Invalid image');
  const format = demuxer(bytes);
  const png = await new Promise((resolve, reject) => {
    const child = execFile('ffmpeg', [
      '-v', 'error', '-xerror', '-max_alloc', '134217728', '-max_pixels', '24000000',
      '-threads', '1', '-protocol_whitelist', 'pipe', '-f', format, '-i', 'pipe:0',
      '-map', '0:v:0', '-map_metadata', '-1', '-frames:v', '1',
      '-vf', "scale=w='min(iw,2400)':h='min(ih,2400)':force_original_aspect_ratio=decrease",
      '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
    ], {
      signal, timeout: 15000, killSignal: 'SIGKILL', env: { PATH: process.env.PATH },
      encoding: 'buffer', maxBuffer: 24 * 1024 ** 2, windowsHide: true,
    }, (error, data, stderr) => {
      if (error || stderr.length || !data.length) reject(new Error('Image decode failed'));
      else resolve(data);
    });
    child.stdin.on('error', () => {}); // The decoder can reject before consuming the input.
    child.stdin.end(bytes);
  });
  await writeFile(join(dir, 'reference.png'), png, { flag: 'wx', mode: 0o600, signal });
}
