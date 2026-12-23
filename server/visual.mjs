import { spawn } from 'node:child_process';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sampleBytes = 96 * 54 * 3;
const sheetLimit = 4 * 1024 ** 2;
const tilesPerSheet = 24;
const round = n => Math.round(n * 1000) / 1000;

function check(ok) {
  if (!ok) throw new Error('Cannot inspect video frames');
}

// Reopen the private snapshot for each reader. Never pass a job path to a
// demuxer. fd: is seekable (including MP4s with moov after mdat).
async function inspect(path, bin, args, signal, pipeLimits = []) {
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
        env: { PATH: process.env.PATH }, stdio: [file.fd, 'pipe', 'pipe', ...pipeLimits.map(() => 'pipe')],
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
      const output = [collect(child.stdout, sheetLimit),
        ...pipeLimits.map((limit, i) => collect(child.stdio[3 + i], limit))];
      child.once('close', code => {
        if (code !== 0 || child.killed || signal?.aborted) fail();
        else resolve(output.map(chunks => Buffer.concat(chunks)));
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
  const changesByFrame = [];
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
    // Local peaks catch short cuts or gestures even if the shot quickly
    // returns to the same composition. This is a sampling hint, never a veto.
    changesByFrame.push(changes > 12 ? changes + 3 * large : 0);
    // A moving mouth over a static scene can defeat simple freeze detection.
    // A small area of strong change prompts human/model review, never a veto.
    if (i && large < sampleBytes * 0.08) quiet++;
    if (drift > 12) moved = true;
    if (i && changes <= 12) {
      still++;
      longest = Math.max(longest, times[i] - lastChange);
    } else lastChange = times[i];
  }
  const eventTimes = [];
  const peaks = times.map((time, i) => ({ time, score: changesByFrame[i] }))
    .filter(({ score }, i) => score > 0 && score > changesByFrame[i - 1] &&
      score >= (changesByFrame[i + 1] ?? 0))
    .sort((a, b) => b.score - a.score);
  for (const { time } of peaks) {
    if (eventTimes.every(t => Math.abs(t - time) >= Math.min(1, duration / 12))) eventTimes.push(time);
    if (eventTimes.length === 8) break;
  }
  const samples = times.length;
  const stillFraction = samples < 2 ? 1 : still / (samples - 1);
  const quietFraction = samples < 2 ? 1 : quiet / (samples - 1);
  return {
    eventTimes, samples, blackFraction: round(black / samples), stillFraction: round(stillFraction),
    quietFraction: round(quietFraction), longestHoldSeconds: round(longest),
    slideshowRisk: stillFraction > 0.7 || quietFraction > 0.6, moved,
    ...measureLayout(raw, times, quietFraction, duration),
  };
}

function nearestFrame(timeline, time) {
  let lo = 0, hi = timeline.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (timeline[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && time - timeline[lo - 1] <= timeline[lo] - time ? lo - 1 : lo;
}

async function decode(path, signal, hints, cast) {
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

  const timeline = pts.map(t => t - pts[0]);
  const valid = hints.filter(t => Number.isFinite(t) && t >= 0 && t < duration).slice(0, 12);
  // A one-frame event may have a known timestamp but fall between two of
  // the regular samples. Include it in the motion and black-frame checks.
  const hinted = [...new Set(valid.map(t => nearestFrame(timeline, t)))];
  const step = Math.max(1, Math.round(fps / 6), Math.ceil(frames / (720 - hinted.length)));
  const sampled = new Set([...hinted, frames - 1]);
  for (let n = 0; n < frames - 1; n += step) sampled.add(n);
  const samples = [...sampled].sort((a, b) => a - b).map(n => timeline[n]);
  const extra = hinted.map(n => '+eq(n,' + n + ')').join('');

  // Sample motion before selecting the visible tiles. Keep the decoder
  // isolated and bounded even for long clips or variable frame rates.
  const [, raw] = await inspect(path, 'ffmpeg', [
    '-filter_threads', '1', '-map', '0:' + video.index,
    '-vf', `select='not(mod(n,${step}))+eq(n,${frames - 1})${extra}',scale=96:54:flags=area,format=rgb24`,
    '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', 'pipe:3',
  ], signal, [721 * sampleBytes]);
  const { eventTimes, ...motion } = measure(raw, samples, duration);
  const details = {
    width, height, frames, fps: round(fps), duration: round(duration), ...motion,
  };
  const pages = coverage(timeline, duration);
  // A wide or tall preview can show finer eye and finger details within
  // the same pixel budget as a 380 × 380 square tile. Scale only the
  // JPEG output, independently of timestamp selection and frame numbering.
  const long = Math.max(width, height);
  const ratio = long / Math.min(width, height);
  const size = cast && long > 380 ? Math.min(long, 512, 2 * Math.floor(190 * Math.sqrt(ratio))) : 380;
  return (source, focus, pins) => contactSheet(source, signal, video.index, timeline, details,
    valid, eventTimes, pages, size, focus, pins);
}

// The overview spends many of its tiles on cuts and surrounding frames.
// Give long films a separate chronological sweep, independent of hints,
// reviewer requests and motion. Pick real frames near each bin's midpoint.
function coverage(timeline, duration) {
  if (duration <= 60 || timeline.length <= tilesPerSheet) return [];
  const count = tilesPerSheet * Math.min(3, Math.ceil(duration / 180));
  const step = timeline.at(-1) / count;
  const indices = [...new Set(Array.from({ length: count }, (_, i) => nearestFrame(timeline, step * (i + 0.5))))];
  const pages = [];
  for (let i = 0; i < indices.length; i += tilesPerSheet) pages.push(indices.slice(i, i + tilesPerSheet));
  return pages;
}

// Split a single decode into up to four bounded JPEG pipes. Separate
// streams preserve page order without guessing boundaries inside a JPEG.
async function renderSheets(path, signal, stream, columns, groups, size) {
  const split = groups.map((_, i) => '[in' + i + ']').join('');
  const filters = [`[0:${stream}]split=${groups.length}${split}`];
  const outputs = [];
  for (const [i, indices] of groups.entries()) {
    const select = indices.map(n => 'eq(n,' + n + ')').join('+');
    const rows = Math.ceil(indices.length / columns);
    filters.push(`[in${i}]select='${select}',scale=${size}:${size}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
      `tile=${columns}x${rows}:nb_frames=${indices.length}:padding=3:color=0x546474[out${i}]`);
    outputs.push('-map', '[out' + i + ']', '-threads', '1', '-c:v', 'mjpeg', '-q:v', '3',
      '-frames:v', '1', '-fps_mode', 'passthrough', '-f', 'image2pipe', 'pipe:' + (i ? 2 + i : 1));
  }
  const sheets = await inspect(path, 'ffmpeg', [
    '-filter_complex_threads', '1', '-filter_complex', filters.join(';'), ...outputs,
  ], signal, groups.slice(1).map(() => sheetLimit));
  for (const sheet of sheets) {
    check(sheet.length > 4 && sheet.readUInt16BE() === 0xffd8 && sheet.readUInt16BE(sheet.length - 2) === 0xffd9);
  }
  return sheets;
}

// Keep the beginning, middle and end regardless of any timestamp hints.
// Each follow-up goes back to the verified bytes, never the renderer’s file.
async function contactSheet(path, signal, stream, timeline, motion, hints, events, pages, size, focus = [], pins = []) {
  const { frames, width, height } = motion;
  const count = Math.min(frames, tilesPerSheet);
  const columns = Math.min(count, width >= height ? 4 : 6);
  const nearest = time => nearestFrame(timeline, time);
  const picked = new Set();
  function add(index) {
    if (picked.size < count) picked.add(index);
  }
  const end = timeline.at(-1);
  add(0);
  add(frames - 1);
  for (let i = 1; i < 7; i++) add(nearest(end * i / 7));
  // A quiet interval may lie entirely between the overview anchors.
  // Reserve its boundaries before optional hints can consume those slots.
  const layout = (motion.layoutWindow ?? []).map(nearest);
  layout.forEach(add);
  const targets = list => [...new Set(list.filter(t => Number.isFinite(t) && t >= 0 && t < motion.duration)
    .map(nearest))].slice(0, 4);
  const focused = targets(focus);
  const pinned = targets(pins);
  focused.forEach(add);
  pinned.forEach(add);
  for (const i of focused) {
    add(Math.max(0, Math.min(i - 1, nearest(timeline[i] - 0.12))));
    add(Math.min(frames - 1, Math.max(i + 1, nearest(timeline[i] + 0.12))));
  }
  // Reserve slots for observed changes even with a full list of hints.
  const reserved = 4 - layout.length;
  const moments = [...events.slice(0, reserved), ...hints, ...events.slice(reserved)].map(nearest);
  moments.forEach(add);
  for (const i of moments) {
    add(nearest(timeline[i] - 0.18));
    add(nearest(timeline[i] + 0.18));
  }
  // Fill the largest remaining gaps instead of concentrating arbitrary tiles
  // near the beginning of a slow scene.
  while (picked.size < count) {
    const sorted = [...picked].sort((a, b) => a - b);
    let widest = 0, next;
    for (let i = 1; i < sorted.length; i++) {
      const left = sorted[i - 1], right = sorted[i];
      if (right - left <= 1) continue;
      const gap = timeline[right] - timeline[left] || Number.EPSILON;
      if (gap <= widest) continue;
      widest = gap;
      next = Math.max(left + 1, Math.min(right - 1, nearest((timeline[right] + timeline[left]) / 2)));
    }
    check(Number.isInteger(next));
    add(next);
  }
  const indices = [...picked].sort((a, b) => a - b);
  const [sheet, ...extraSheets] = await renderSheets(path, signal, stream, columns, [indices, ...pages], size);
  const times = indices.map(i => round(timeline[i]));
  const extraTimes = pages.map(page => page.map(i => round(timeline[i])));
  const focusFrames = focused.map(i => indices.indexOf(i) + 1);
  const recheckFrames = pinned.map(i => indices.indexOf(i) + 1);
  const focusTimes = focused.map(i => round(timeline[i]));
  const eventTimes = indices.filter(i => moments.includes(i)).map(i => round(timeline[i]));
  // One-based tile numbers. Ask for visible evidence at both ends of
  // the suspect interval, without leaking a script to the first viewer.
  const layoutFrames = [...new Set(layout.map(i => indices.indexOf(i) + 1))];
  return { sheet, extraSheets,
    metrics: { ...motion, columns, times, extraTimes, eventTimes, focusTimes, focusFrames, recheckFrames, layoutFrames } };
}

async function withSnapshot(clip, signal, read) {
  const dir = await mkdtemp(join(tmpdir(), 'film-check-'));
  try {
    const path = join(dir, 'input.mp4');
    await writeFile(path, clip.stream(), { flag: 'wx', mode: 0o600, signal });
    return await read(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function analyzeVideo(clip, signal, {
  draft = false, cast = false, minShortSide = 720, minFps = 24, allowStill = false, hints = [], recheck = [],
} = {}) {
  signal?.throwIfAborted();
  check(clip instanceof Blob && clip.size > 0 && clip.size <= 50_000_000);
  return withSnapshot(clip, signal, async path => {
    const extract = await decode(path, signal, hints, cast);
    // Mark repaired poses as such even when the reader never requests a second sheet.
    const { sheet, extraSheets, metrics } = await extract(path, recheck, recheck);
    const focus = times => withSnapshot(clip, signal, source => extract(source, times, recheck));
    signal?.throwIfAborted();
    const side = draft ? Math.min(270, minShortSide) : minShortSide;
    const rate = draft ? Math.min(8, minFps) : minFps;
    const issues = [];
    if (Math.min(metrics.width, metrics.height) < side) issues.push('Dựng lại với cạnh ngắn ít nhất ' + side + ' px.');
    if (metrics.fps < round(rate * 1000 / 1001)) issues.push('Dựng chuyển động ở ít nhất ' + rate + ' fps.');
    if (metrics.blackFraction === 1) issues.push('Toàn bộ khung hình lấy mẫu đều đen. Kiểm tra camera và lớp hình.');
    else if (!allowStill && !metrics.moved) issues.push('Hình gần như tĩnh. Dựng chuyển động cho hành động chính.');
    return { sheet, extraSheets, metrics, issues, focus };
  });
}
