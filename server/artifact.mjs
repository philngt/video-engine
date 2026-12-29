import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';

function requireValid(condition) {
  if (!condition) throw new Error('Invalid video artifact');
}

// A faststart MP4 can still report its duration after losing part of its mdat.
async function checkBoxes(file, size, signal) {
  const header = Buffer.alloc(16);
  let offset = 0;
  for (let n = 0; offset < size; n++) {
    signal?.throwIfAborted();
    requireValid(n < 4096);
    const { bytesRead } = await file.read(header, 0, 16, offset);
    requireValid(bytesRead >= 8);
    if (n === 0) {
      requireValid(bytesRead === 16 && header.toString('latin1', 4, 8) === 'ftyp');
      requireValid(/^(isom|iso[2-9]|mp4[12]|avc1|dash|M4V )$/.test(header.toString('latin1', 8, 12)));
    }
    const length = header.readUInt32BE();
    const extent = length === 1 ? Number(header.readBigUInt64BE(8)) : length || size - offset;
    requireValid(extent >= (length === 1 ? 16 : 8) && extent <= size - offset);
    offset += extent;
  }
}

// Seekable input supports a trailing moov. Keep demuxers off the network
// and disallow external MOV references, including for the audio pass.
function readMedia(bin, fd, format, args, limit, signal) {
  signal?.throwIfAborted();
  return new Promise((accept, reject) => {
    const child = spawn(bin, [
      '-v', 'error', '-max_alloc', '67108864', '-max_streams', '8', '-threads', '1',
      '-protocol_whitelist', 'fd', '-f', format, ...(format === 'mov' ? ['-enable_drefs', '0'] : []),
      '-i', 'fd:', ...args,
    ], {
      env: { PATH: process.env.PATH }, stdio: [fd, 'pipe', 'pipe'],
      signal, timeout: 12_000, killSignal: 'SIGKILL', windowsHide: true,
    });
    const chunks = [];
    let size = 0;
    function fail() {
      reject(new Error('Media check failed'));
      child.kill('SIGKILL');
    }
    child.once('error', reject);
    child.stderr.once('data', fail);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > limit) fail();
      else chunks.push(chunk);
    });
    child.once('close', code => {
      if (code !== 0 || child.killed) reject(new Error('Media check failed'));
      else accept(Buffer.concat(chunks));
    });
  });
}

const rate = 4000;
const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// Only bounded, host-named narration files may cross into text review.
export const readLines = jobDir => readScriptFile(jobDir, 'lines.txt');

export async function readVoiceClip(jobDir, index) {
  requireValid(Number.isSafeInteger(index) && index >= 0 && (await lstat(jobDir)).isDirectory());
  const dir = join(jobDir, 'voice');
  const stem = String(index).padStart(2, '0');
  const [line, spoken, preset] = await Promise.all(['.txt', '.spoken.txt', '.voice']
    .map(ext => readScriptFile(dir, stem + ext)));
  return { line, spoken, preset };
}

async function readScriptFile(jobDir, name) {
  const path = join(jobDir, name);
  requireValid((await lstat(jobDir)).isDirectory() && (await lstat(path)).isFile());
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    requireValid(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 32768);
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(data);
    requireValid(bytesRead === stat.size);
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, bytesRead)).trim();
    requireValid(lines && !lines.includes('\0'));
    return lines;
  } finally {
    await file.close();
  }
}

async function samples(path, movie, signal) {
  requireValid((await lstat(path)).isFile());
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    requireValid(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 512 * 1024 ** 2);
    // ffprobe advanced the original descriptor. Decode only the very same inode.
    if (movie) requireValid(stat.dev === movie.dev && stat.ino === movie.ino);
    const pcm = await readMedia('ffmpeg', file.fd, movie ? 'mov' : 'wav', [
      '-map', '0:a:0', '-ac', '1', '-af', 'highpass=f=90,aresample=' + rate + ':first_pts=0',
      '-f', 's16le', 'pipe:1',
    ], 24 * 1024 ** 2, signal);
    return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  } finally {
    await file.close();
  }
}

// Compare the dry, time-aligned voice stem to the mix. This catches omitted
// or muted speech even with a music bed. It cannot identify a voice or language.
function checkMix(voice, mix, duration) {
  const window = rate / 5; // 200 ms
  const audible = window * 184 ** 2; // -45 dBFS RMS
  const active = [];
  for (let start = 0; start < voice.length; start += window) {
    let power = 0;
    const end = Math.min(start + window, voice.length);
    for (let i = start; i < end; i++) power += voice[i] ** 2;
    if (power >= audible) active.push({ start, end, power });
  }
  requireValid(active.length > 0);
  const last = Math.min(mix.length, Math.floor(duration * rate));
  function correlation({ start, end, power }, shift) {
    let product = 0, energy = 0;
    for (let i = Math.max(start, -shift); i < Math.min(end, last - shift); i++) {
      const y = mix[i + shift];
      product += voice[i] * y;
      energy += y * y;
    }
    return energy < audible ? 0 : product / Math.sqrt(power * energy);
  }
  // Allow up to 32 ms of encoder delay. Estimate one offset from three
  // representative windows so work stays linear even on a long film.
  const anchors = [0.25, 0.5, 0.75].map(f => active[Math.floor(f * active.length)]);
  let offset = 0, best = 0;
  for (let lag = -128; lag <= 128; lag++) {
    const score = anchors.reduce((sum, block) => sum + correlation(block, lag), 0);
    if (score > best) { best = score; offset = lag; }
  }
  const hits = active.filter(block => correlation(block, offset) >= 0.55);
  requireValid(hits.length >= active.length * 0.8);
}

// jobDir is assigned by the server. Never read an output path from the agent.
export async function verifyVideo(jobDir, signal, { requireNarration = true, draft = false, cast = false } = {}) {
  let file;
  try {
    signal?.throwIfAborted();
    requireValid(!jobDir.split(/[\\/]/u).includes('..'));
    const dir = resolve(jobDir);
    requireValid((await lstat(dir)).isDirectory());
    const root = await realpath(dir);
    const path = join(root, cast ? 'cast.mp4' : draft ? 'draft.mp4' : 'final.mp4');
    requireValid((await lstat(path)).isFile());
    file = await open(path, flags);
    const stat = await file.stat();
    requireValid(stat.isFile() && stat.nlink === 1 && stat.size > 0);
    if (stat.size > 50_000_000) {
      throw Object.assign(new Error('Video too large'), { code: 'VIDEO_TOO_LARGE' });
    }
    await checkBoxes(file, stat.size, signal);
    const [stream] = JSON.parse(await readMedia('ffprobe', file.fd, 'mov', [
      '-select_streams', 'V:0', '-count_packets', '-show_entries',
      'stream=codec_name,width,height,duration,nb_read_packets,nb_frames', '-of', 'json',
    ], 8192, signal)).streams;
    requireValid(stream?.codec_name === 'h264' && stream.width > 0 && stream.height > 0);
    requireValid(stream.duration > 0 && stream.nb_read_packets > 0);
    requireValid(!stream.nb_frames || stream.nb_frames === stream.nb_read_packets);
    if (requireNarration) {
      try {
        const voice = await samples(join(root, 'narration.wav'), null, signal);
        const mix = await samples(path, stat, signal);
        checkMix(voice, mix, stream.duration);
      } catch {
        throw Object.assign(new Error('Missing or unmatched narration'), { code: 'VIDEO_NARRATION' });
      }
    }
    // Snapshot through the same open descriptor. ffprobe advanced its file offset.
    // A retry must send these same bytes, even if the job path has since changed.
    const bytes = Buffer.alloc(stat.size);
    let pos = 0;
    while (pos < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(bytes, pos, bytes.length - pos, pos);
      requireValid(bytesRead > 0);
      pos += bytesRead;
    }
    const after = await lstat(path);
    signal?.throwIfAborted();
    requireValid(after.isFile() && after.nlink === 1 && after.dev === stat.dev &&
      after.ino === stat.ino && after.size === stat.size && after.ctimeMs === stat.ctimeMs);
    return new Blob([bytes], { type: 'video/mp4' });
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'VIDEO_TOO_LARGE' || error.code === 'VIDEO_NARRATION') throw error;
    throw new Error('Invalid video artifact');
  } finally {
    await file?.close();
  }
}
