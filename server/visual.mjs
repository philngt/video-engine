import { spawn } from 'node:child_process';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sampleBytes = 96 * 54 * 3;
const round = n => Math.round(n * 1000) / 1000;

function check(ok) {
  if (!ok) throw new Error('Cannot inspect video frames');
}

// Reopen the private snapshot for each reader. Never pass a job path to a
// demuxer. fd: is seekable (including MP4s with moov after mdat).
async function inspect(path, bin, args, signal) {
  const file = await open(path, 'r');
  try {
    signal?.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const child = spawn(bin, [
        '-v', 'error', '-max_alloc', '67108864', '-max_streams', '8', '-max_pixels', '9000000',
        '-threads', '1', '-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0',
        ...(bin === 'ffmpeg' ? ['-nostdin', '-xerror', '-err_detect', 'explode'] : []),
        '-i', 'fd:', ...args,
      ], {
        env: { PATH: process.env.PATH }, stdio: [file.fd, 'pipe', 'pipe', 'pipe'],
        signal, timeout: bin === 'ffmpeg' ? 120_000 : 12_000, killSignal: 'SIGKILL',
      });
      const fail = () => {
        child.kill('SIGKILL');
        reject(signal?.aborted ? signal.reason : new Error('Cannot decode video'));
      };
      child.once('error', fail);
      child.stderr.once('data', fail);
      const collect = (stream, limit) => {
        const chunks = [];
        stream.on('data', chunk => {
          limit -= chunk.length;
          if (limit < 0) fail();
          else chunks.push(chunk);
        });
        return chunks;
      };
      const output = collect(child.stdout, 4 * 1024 ** 2);
      const raw = collect(child.stdio[3], 721 * sampleBytes);
      child.once('close', code => {
        if (code !== 0 || child.killed || signal?.aborted) fail();
        else resolve([Buffer.concat(output), Buffer.concat(raw)]);
      });
    });
  } finally {
    await file.close();
  }
}

// Averaging 12x9 pixels in each of 8x6 cells makes the comparison less
// sensitive to blinks, moving props, compression and small camera shakes.
function layout(raw, offset) {
  const cells = new Float32Array(8 * 6 * 3);
  for (let y = 0; y < 54; y++) {
    for (let x = 0; x < 96; x++) {
      const cell = (Math.floor(y / 9) * 8 + Math.floor(x / 12)) * 3;
      for (let c = 0; c < 3; c++) cells[cell + c] += raw[offset++];
    }
  }
  return cells;
}

// Compare against the nearest sample three seconds earlier, using PTS
// rather than assuming CFR. Flag the longest run for a closer look. A
// locked camera can be effective, so these values alone never veto a film.
function measureLayout(raw, times, quiet, duration) {
  const layouts = [];
  let previous = 0, compared = 0, similar = 0, start, longest;
  for (let i = 0; i < times.length; i++) {
    const cells = layout(raw, i * sampleBytes);
    layouts.push(cells);
    const target = times[i] - 3;
    if (target < 0) continue;
    while (previous + 1 < i && Math.abs(times[previous + 1] - target) <
        Math.abs(times[previous] - target)) previous++;
    const distance = Math.abs(times[previous] - target);
    if (distance > 0.5) {
      start = undefined;
      continue;
    }
    compared++;
    let delta = 0;
    for (let k = 0; k < cells.length; k++) delta += Math.abs(cells[k] - layouts[previous][k]);
    if (delta > 20 * 108 * cells.length) {
      start = undefined;
      continue;
    }
    similar++;
    start ??= times[previous];
    if (!longest || times[i] - start > longest[1] - longest[0]) longest = [start, times[i]];
  }
  const fraction = compared ? similar / compared : 0;
  const layoutRisk = duration >= 12 && compared >= 9 && quiet >= 0.6 && fraction >= 0.65;
  return {
    layoutComparisons: compared, similarLayoutFraction: compared ? round(fraction) : null,
    layoutRisk, layoutWindow: layoutRisk ? longest.map(round) : null,
  };
}

// Compare current vs previous for holds and vs first for slow movements.
// Ignore a few pixels of compression noise. Long holds are only advisory.
function measure(raw, times, duration) {
  check(raw.length === sampleBytes * times.length);
  let black = 0, still = 0, quiet = 0, moved = false, lastChange = 0, longest = 0;
  for (let i = 0; i < times.length; i++) {
    const offset = i * sampleBytes;
    let lit = false, changes = 0, large = 0, drift = 0;
    for (let k = 0; k < sampleBytes; k++) {
      const c = raw[offset + k];
      if (c > 8) lit = true;
      const delta = i ? Math.abs(c - raw[offset + k - sampleBytes]) : 0;
      if (delta > 8) changes++;
      if (delta > 32) large++;
      if (Math.abs(c - raw[k]) > 8) drift++;
    }
    if (!lit) black++;
    // A moving mouth over a static scene can defeat simple freeze detection.
    // A small area of strong change prompts human/model review, never a veto.
    if (i && large < sampleBytes * 0.08) quiet++;
    if (drift > 12) moved = true;
    if (i && changes <= 12) {
      still++;
      longest = Math.max(longest, times[i] - lastChange);
    } else lastChange = times[i];
  }
  const samples = times.length;
  const stillFraction = samples < 2 ? 1 : still / (samples - 1);
  const quietFraction = samples < 2 ? 1 : quiet / (samples - 1);
  return {
    samples, blackFraction: round(black / samples), stillFraction: round(stillFraction),
    quietFraction: round(quietFraction), longestHoldSeconds: round(longest),
    slideshowRisk: stillFraction > 0.7 || quietFraction > 0.6, moved,
    ...measureLayout(raw, times, quietFraction, duration),
  };
}

async function decode(path, signal) {
  // Use actual presentation times for the sheet, including reordered B frames.
  const [info] = await inspect(path, 'ffprobe', [
    '-select_streams', 'V:0', '-show_entries',
    'stream=index,codec_name,width,height,duration:stream_side_data=rotation:packet=pts_time',
    '-of', 'json=compact=1',
  ], signal);
  const { streams: [video], packets } = JSON.parse(info);
  check(video?.codec_name === 'h264' && Number.isInteger(video.index) && packets?.length);
  const pts = packets.map(p => Number(p.pts_time)).sort((a, b) => a - b);
  const frames = pts.length;
  const duration = Number(video.duration);
  check(pts.every(Number.isFinite) && Number.isFinite(duration) && duration > 0);
  const fps = frames / duration;
  let { width, height } = video;
  if (video.side_data_list?.some(side => Math.abs(side.rotation) === 90)) [width, height] = [height, width];

  const count = Math.min(frames, 24);
  const columns = Math.min(count, width >= height ? 4 : 6);
  const indices = Array.from({ length: count }, (_, i) => Math.round(i * (frames - 1) / Math.max(count - 1, 1)));
  const moments = indices.map(n => 'eq(n,' + n + ')').join('+');
  const step = Math.max(1, Math.round(fps / 6), Math.ceil(frames / 720));
  const samples = [];
  for (let n = 0; n < frames - 1; n += step) samples.push(pts[n] - pts[0]);
  samples.push(pts.at(-1) - pts[0]);

  // Decode the entire stream once. Select only after decoding, include the
  // last frame on both outputs, and bound the raw RGB sample buffer.
  const [sheet, raw] = await inspect(path, 'ffmpeg', [
    '-filter_complex_threads', '1', '-filter_complex',
    `[0:${video.index}]split[a][b];` +
    `[a]select='not(mod(n,${step}))+eq(n,${frames - 1})',` +
    'scale=96:54:flags=area,format=rgb24[raw];' +
    `[b]select='${moments}',scale=380:380:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
    `tile=${columns}x${Math.ceil(count / columns)}:nb_frames=${count}:padding=3:color=0x546474[grid]`,
    '-map', '[raw]', '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', 'pipe:3',
    '-map', '[grid]', '-threads', '1', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1',
  ], signal);
  check(sheet.length > 4 && sheet.readUInt16BE() === 0xffd8 && sheet.readUInt16BE(sheet.length - 2) === 0xffd9);
  const motion = measure(raw, samples, duration);
  const times = indices.map(i => round(pts[i] - pts[0]));
  // One-based tile numbers. Ask for visible evidence at both ends of
  // the suspect interval, without leaking a script to the first viewer.
  const layoutFrames = [];
  if (motion.layoutWindow) {
    const [start, end] = motion.layoutWindow;
    const first = times.findIndex(t => t >= start);
    const last = times.findLastIndex(t => t <= end);
    if (first >= 0 && last >= first) {
      layoutFrames.push(first + 1);
      if (last !== first) layoutFrames.push(last + 1);
    }
  }
  return { sheet, metrics: {
    width, height, frames, fps: round(fps), duration: round(duration),
    columns, times, ...motion, layoutFrames,
  } };
}

export async function analyzeVideo(clip, signal, {
  draft = false, minShortSide = 720, minFps = 24, allowStill = false,
} = {}) {
  signal?.throwIfAborted();
  check(clip instanceof Blob && clip.size > 0 && clip.size <= 50_000_000);
  const dir = await mkdtemp(join(tmpdir(), 'film-check-'));
  try {
    const path = join(dir, 'input.mp4');
    await writeFile(path, clip.stream(), { flag: 'wx', mode: 0o600, signal });
    const { sheet, metrics } = await decode(path, signal);
    signal?.throwIfAborted();
    const side = draft ? Math.min(270, minShortSide) : minShortSide;
    const rate = draft ? Math.min(8, minFps) : minFps;
    const issues = [];
    if (Math.min(metrics.width, metrics.height) < side) issues.push('Dựng lại với cạnh ngắn ít nhất ' + side + ' px.');
    if (metrics.fps < round(rate * 1000 / 1001)) issues.push('Dựng chuyển động ở ít nhất ' + rate + ' fps.');
    if (metrics.blackFraction === 1) issues.push('Toàn bộ khung hình lấy mẫu đều đen. Kiểm tra camera và lớp hình.');
    else if (!allowStill && !metrics.moved) issues.push('Hình gần như tĩnh. Dựng chuyển động cho hành động chính.');
    return { sheet, metrics, issues };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
