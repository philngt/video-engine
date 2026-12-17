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

// Seekable stdin lets ffprobe handle a trailing moov without reopening a path.
function probe(fd, signal) {
  return new Promise((accept, reject) => {
    const child = spawn('ffprobe', [
      '-v', 'error', '-max_alloc', '67108864', '-max_streams', '8', '-threads', '1',
      '-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0',
      '-select_streams', 'V:0', '-count_packets', '-show_entries',
      'stream=codec_name,width,height,duration,nb_read_packets,nb_frames', '-of', 'json', '-i', 'fd:',
    ], {
      env: { PATH: process.env.PATH }, stdio: [fd, 'pipe', 'pipe'],
      signal, timeout: 12_000, killSignal: 'SIGKILL', windowsHide: true,
    });
    let output = '';
    function fail() {
      reject(new Error('Video probe failed'));
      child.kill('SIGKILL');
    }
    child.once('error', reject);
    child.stderr.once('data', fail);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (output.length + chunk.length > 8192) fail();
      else output += chunk;
    });
    child.once('close', code => accept(code === 0 && !child.killed ? output : ''));
  });
}

// jobDir is assigned by the server. Never read an output path from the agent.
export async function verifyVideo(jobDir, signal) {
  let file;
  try {
    signal?.throwIfAborted();
    requireValid(!jobDir.split(/[\\/]/u).includes('..'));
    const dir = resolve(jobDir);
    requireValid((await lstat(dir)).isDirectory());
    const path = join(await realpath(dir), 'final.mp4');
    requireValid((await lstat(path)).isFile());
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    requireValid(stat.isFile() && stat.nlink === 1 && stat.size > 0);
    if (stat.size > 50_000_000) {
      throw Object.assign(new Error('Video too large'), { code: 'VIDEO_TOO_LARGE' });
    }
    await checkBoxes(file, stat.size, signal);
    const [stream] = JSON.parse(await probe(file.fd, signal)).streams;
    requireValid(stream?.codec_name === 'h264' && stream.width > 0 && stream.height > 0);
    requireValid(stream.duration > 0 && stream.nb_read_packets > 0);
    requireValid(!stream.nb_frames || stream.nb_frames === stream.nb_read_packets);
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
    if (error.code === 'VIDEO_TOO_LARGE') throw error;
    throw new Error('Invalid video artifact');
  } finally {
    await file?.close();
  }
}
