import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const names = ['cast.py', 'cast.js', 'cast.mjs', 'cast.ts', 'cast.json',
  'cast.svg', 'cast.blend', 'cast.glb', 'cast.gltf'];
const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const precise = { bigint: true };

function check(ok) {
  if (!ok) throw new Error('Invalid cast model');
}

function unchanged(before, after) {
  check(before.dev === after.dev && before.ino === after.ino && before.nlink === after.nlink &&
    before.size === after.size && before.ctimeNs === after.ctimeNs && before.mtimeNs === after.mtimeNs);
}

// Read opaque bytes only. No imports, model parsing or references to other assets.
export async function castFingerprint(jobDir, signal) {
  let dir;
  try {
    signal?.throwIfAborted();
    check(jobDir && !jobDir.split(/[\\/]/u).includes('..'));
    const root = resolve(jobDir);
    const initial = await lstat(root, precise);
    check(initial.isDirectory());
    if (process.platform === 'linux') {
      dir = await open(root, flags | constants.O_DIRECTORY);
      unchanged(initial, await dir.stat(precise));
    }
    const base = dir ? '/proc/self/fd/' + dir.fd : root;
    const files = [];
    let total = 0n;
    for (const name of names) {
      signal?.throwIfAborted();
      const path = join(base, name);
      const before = await lstat(path, precise).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!before) continue;
      check(before.isFile() && before.nlink === 1n);
      total += before.size;
      check(total <= 128n * 1024n ** 2n);
      files.push({ name, path, before });
    }
    check(total > 0n);

    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(256 * 1024);
    for (const { name, path, before } of files) {
      signal?.throwIfAborted();
      const file = await open(path, flags);
      try {
        unchanged(before, await file.stat(precise));
        // Delimit the fixed name and byte count before each payload.
        hash.update(name + '\0' + before.size + '\0');
        for (let left = Number(before.size); left > 0;) {
          signal?.throwIfAborted();
          const { bytesRead } = await file.read(buffer, 0, Math.min(left, buffer.length));
          check(bytesRead > 0);
          hash.update(buffer.subarray(0, bytesRead));
          left -= bytesRead;
        }
        unchanged(before, await file.stat(precise));
      } finally { await file.close(); }
    }
    // Recheck early files after reading later ones. Directory metadata also
    // catches entries added, removed or swapped while taking the snapshot.
    for (const { path, before } of files) unchanged(before, await lstat(path, precise));
    unchanged(initial, await lstat(root, precise));
    signal?.throwIfAborted();
    return hash.digest('hex');
  } catch {
    signal?.throwIfAborted();
    throw new Error('Invalid cast model');
  } finally {
    await dir?.close();
  }
}
