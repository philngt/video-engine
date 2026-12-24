import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cache = fileURLToPath(new URL('./.model-tools', import.meta.url));
const forma = 'Maathony/forma-rust-blender-/afa9ca56b33616542f741b6ebda256ad27cc92d1/';
const bonedry = 'wrong-nebula/bonedry/d9e347466d24891163e0ead9c23fe6a5d262b4a3/';

// Each runtime and its WASM are a single optional capability. Never import
// them into the server process. Only setup:models can access the network.
const pins = {
  forma: [
    [forma + 'lib/edge.mjs', 18666, '12f4df8ef1491ba4ab1266e005a61efcdb0c9f6cf5452b26370789303e9ea2c5'],
    [forma + 'wasm/forma.wasm', 1202538, 'a899888f3be36e9f636aae9c8dd52ff0c703d9c8b361ee88929643bcb9f4d2af'],
  ],
  bonedry: [
    [bonedry + 'npm/lib/runtime.mjs', 4122, '76e85a2bb7818f5bb1feded23e12a9044144e956d667a3b01dafc2ddb1dd20c6'],
    [bonedry + 'npm/wasm/bonedry.wasm', 2155830, '23caf7ce10e6686c6b40727eb6b48a91df5d1183b0777b2890516d3d7c7a56e9'],
  ],
};

const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// Refuse links at the directory boundary. On Linux keep the directory
// descriptor open while accessing children, as in castFingerprint.
async function inDirectory(path, fn) {
  const root = resolve(path);
  if (!(await lstat(root)).isDirectory()) throw new Error('Thư mục công cụ không hợp lệ.');
  if (process.platform !== 'linux') return fn(root);
  if (await realpath(root) !== root) throw new Error('Đường dẫn công cụ chứa liên kết.');
  const dir = await open(root, flags | constants.O_DIRECTORY);
  try {
    return await fn('/proc/self/fd/' + dir.fd);
  } finally {
    await dir.close();
  }
}

async function localFile(root, name, size) {
  const path = join(root, name);
  const info = await lstat(path);
  if (!info.isFile() || info.size !== size) throw new Error('Tệp không hợp lệ: ' + name);
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== size) throw new Error('Sai kích thước: ' + name);
    const data = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset <= size) {
      const { bytesRead } = await file.read(data, offset, data.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return data.subarray(0, offset);
  } finally {
    await file.close();
  }
}

async function download(path, size) {
  const res = await fetch('https://raw.githubusercontent.com/' + path, {
    redirect: 'error', signal: AbortSignal.timeout(60000),
  });
  if (!res.ok || !res.body) throw new Error('Không tải được ' + path + ' (HTTP ' + res.status + ')');
  const data = Buffer.alloc(size);
  let offset = 0;
  for await (const chunk of res.body) {
    if (offset + chunk.length > size) throw new Error('Tệp quá lớn: ' + path);
    data.set(chunk, offset);
    offset += chunk.length;
  }
  return data.subarray(0, offset);
}

async function pair(spec, root) {
  const files = [];
  for (const [path, size, hash] of spec) {
    const name = basename(path);
    const data = root ? await localFile(root, name, size) : await download(path, size);
    if (data.length !== size || createHash('sha256').update(data).digest('hex') !== hash) {
      throw new Error('Sai kích thước hoặc SHA-256: ' + name);
    }
    files.push({ name, data });
  }
  return files;
}

async function blenderAvailable(jobDir) {
  // Only use operator-provided absolute PATH entries, never the working
  // directory, relative entries, job files, Python settings or bot secrets.
  const job = jobDir && await realpath(jobDir).catch(() => resolve(jobDir));
  const outsideJob = p => !job || (p !== job && !p.startsWith(job + sep));
  const paths = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  const dirs = (await Promise.all(paths.map(p => realpath(p).catch(() => ''))))
    .filter(p => p && outsideJob(p));
  const command = process.platform === 'win32' ? 'blender.exe' : 'blender';
  let executable;
  for (const dir of dirs) {
    const path = await realpath(join(dir, command)).catch(() => '');
    if (path && outsideJob(path)) {
      executable = path;
      break;
    }
  }
  if (!executable) return false;
  try {
    const { stdout } = await promisify(execFile)(executable,
      ['--background', '--factory-startup', '--disable-autoexec', '--version'], {
        cwd: parse(cache).root, env: { PATH: dirs.join(delimiter) }, timeout: 4000,
        killSignal: 'SIGKILL', maxBuffer: 64 * 1024, windowsHide: true,
      });
    return /^Blender \d+\.\d+/mu.test(stdout);
  } catch {
    return false;
  }
}

async function inspect(jobDir) {
  const result = { forma: false, bonedry: false, blender: await blenderAvailable(jobDir) };
  const available = new Map();
  try {
    await inDirectory(cache, async root => {
      for (const [tool, spec] of Object.entries(pins)) {
        try {
          available.set(tool, await pair(spec, root));
        } catch (error) {
          if (error.code !== 'ENOENT') console.warn('Kiểm tra lại ' + tool + ' bằng npm run setup:models.');
        }
      }
    });
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Không đọc được thư mục .model-tools.');
    return result;
  }
  if (!available.size) return result;
  if (jobDir !== undefined) {
    // Called before any task code starts. Use exclusive creation even for
    // edits, and write copies of the exact bytes verified above.
    await inDirectory(jobDir, async root => {
      const dest = join(root, 'model-tools');
      await mkdir(dest, { mode: 0o700 });
      for (const files of available.values()) {
        for (const { name, data } of files) {
          await writeFile(join(dest, name), data, { mode: 0o600, flag: 'wx' });
        }
      }
    });
  }
  for (const tool of available.keys()) result[tool] = true;
  return result;
}

export async function modelToolCapabilities() {
  return inspect();
}

export async function stageModelTools(jobDir) {
  if (!jobDir) throw new Error('Thiếu thư mục phim.');
  return inspect(jobDir);
}

async function install(root) {
  const files = [];
  for (const [tool, spec] of Object.entries(pins)) {
    if (root) {
      // An offline bundle may supply one complete engine or both.
      const present = await Promise.all(spec.map(([path]) => lstat(join(root, basename(path)))
        .catch(error => { if (error.code !== 'ENOENT') throw error; })));
      if (!present.some(Boolean)) continue;
      if (!present.every(Boolean)) throw new Error('Thiếu tệp cho ' + tool);
    }
    files.push(...await pair(spec, root));
  }
  if (!files.length) throw new Error('Không tìm thấy công cụ trong thư mục đã chọn.');
  // Verify the whole input before changing an installation. Rename replaces
  // old entries without writing through existing links or truncating files.
  await mkdir(cache, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  await inDirectory(cache, async dir => {
    for (const { name, data } of files) {
      const tmp = join(dir, '.tmp-' + randomUUID());
      try {
        await writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
        await rename(tmp, join(dir, name));
      } finally {
        await unlink(tmp).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    }
  });
  console.log('Đã xác minh và cài ' + files.map(f => f.name).join(', '));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) await install();
  else if (args.length === 2 && args[0] === '--from' && args[1]) await inDirectory(args[1], install);
  else throw new Error('npm run setup:models [-- --from <thư mục>]');
}
