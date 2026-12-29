// Trusted operator CLI. Only explicit search/pexels commands can contact Pexels.
// No URL or token from an episode, Telegram message or previous search is reused.
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs, promisify } from 'node:util';
import { loadJSON, validateCatalog } from './media.mjs';

const run = promisify(execFile);
const credit = 'Videos provided by Pexels — https://www.pexels.com/';
const api = 'https://api.pexels.com/v1/videos/';
function check(ok, reason) {
  if (!ok) throw new Error('Stock: ' + reason);
}
function allowed(link, media = false) {
  const url = URL.parse(link);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  if (!media) return ['www.pexels.com', 'pexels.com'].includes(url.hostname) &&
    /^\/(?:[\w-]+\/)?video\//.test(url.pathname);
  return (['videos.pexels.com','static-videos.pexels.com'].includes(url.hostname) ||
    (url.hostname === 'player.vimeo.com' && url.pathname.startsWith('/external/'))) &&
    /\.mp4$/i.test(url.pathname);
}
async function *bounded(response, limit) {
  check(response.ok && response.body && !response.redirected, 'HTTP ' + response.status);
  check(!(Number(response.headers.get('content-length')) > limit), 'response too large');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    check(size <= limit, 'response too large');
    yield chunk;
  }
  check(size, 'empty response');
}
async function request(endpoint, { fetchImpl = fetch, key = process.env.PEXELS_API_KEY, signal }) {
  check(typeof key === 'string' && key.trim(), 'missing PEXELS_API_KEY');
  const response = await fetchImpl(api + endpoint, { headers: { Authorization: key },
    redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]) });
  const chunks = [];
  for await (const bytes of bounded(response, 4 * 1024 ** 2)) chunks.push(bytes);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function describe(video) {
  check(Number.isSafeInteger(video.id) && video.id > 0 && allowed(video.url) &&
    typeof video.user?.name === 'string' && video.user.name.trim(), 'missing video attribution');
  return { id: video.id, author: video.user.name.trim(), source: video.url, duration: video.duration };
}

export async function searchPexels(query, opts = {}) {
  check(typeof query === 'string' && query.trim() && query.length <= 180, 'invalid query');
  const params = new URLSearchParams({ query: query.trim(), per_page: '12' });
  const page = await request('search?' + params, opts);
  return { credit, videos: page.videos.map(describe) };
}

async function download(id, file, opts) {
  const video = await request('videos/' + id, opts);
  const { author, source } = describe(video);
  check(String(video.id) === String(id), 'unexpected Pexels video');
  const variants = video.video_files.filter(v => v.file_type === 'video/mp4' &&
    Number.isSafeInteger(v.width) && v.width > 0 && v.width <= 1920 && allowed(v.link, true));
  const variant = variants.sort((a, b) => b.width - a.width)[0];
  check(variant, 'no approved MP4 variant up to 1920 px');
  const signal = AbortSignal.any([AbortSignal.timeout(180000), ...(opts.signal ? [opts.signal] : [])]);
  // Deliberately omit all authorization headers from CDN requests.
  const response = await (opts.fetchImpl ?? fetch)(variant.link, { redirect: 'error', signal });
  await pipeline(bounded(response, 512 * 1024 ** 2), createWriteStream(file, { flags: 'wx' }), { signal });
  return { author, source, license: 'Pexels License https://www.pexels.com/license/' };
}

// Only the video track is retained. Force the MOV demuxer for local MP4 files.
async function strip(source, output, signal) {
  check((await lstat(source)).isFile(), 'regular MP4 required');
  const opts = { env: { PATH: process.env.PATH }, signal, killSignal: 'SIGKILL', timeout: 180000 };
  const input = ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0', '-i'];
  await run('ffmpeg', ['-nostdin', '-xerror', ...input, source, '-map', '0:V:0', '-an', '-sn', '-dn',
    '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'copy', '-movflags', '+faststart', output], opts);
  const { stdout } = await run('ffprobe', [...input, output, '-show_entries',
    'stream=codec_type,duration,width,height', '-of', 'json'], opts);
  const { streams } = JSON.parse(stdout);
  check(streams.length === 1 && streams[0].codec_type === 'video' && Number(streams[0].duration) > 0 &&
    streams[0].width && streams[0].height, 'expected a playable video track');
}

export async function importStock(opts) {
  const { dir, local, pexels, signal, tags = [] } = opts;
  check(Boolean(local) !== Boolean(pexels), 'choose one local file or Pexels id');
  if (pexels) check(/^[1-9]\d{0,14}$/.test(pexels), 'numeric Pexels video id required');
  const id = opts.id ?? (pexels ? 'pexels-' + pexels : '');
  check(typeof id === 'string' && /^[\w-]{1,80}$/.test(id) &&
    Array.isArray(tags) && tags.every(tag => typeof tag === 'string' && tag.trim()), 'invalid id/tags');
  const root = resolve(dir), path = join(root, 'stock.json'), folder = join(root, 'stock');
  await mkdir(folder, { recursive: true });
  check((await lstat(folder)).isDirectory(), 'regular stock folder required');
  const lock = join(root, '.stock.lock');
  await mkdir(lock);
  try {
    const catalog = await loadJSON(path).catch(err => {
      if (err.code === 'ENOENT') return { assets: [] };
      throw err;
    });
    check(Array.isArray(catalog.assets) && !validateCatalog(catalog.assets).has(id), 'invalid catalog or duplicate id');
    const work = await mkdtemp(join(lock, 'import-'));
    const original = local ? resolve(local) : join(work, 'original.mp4');
    const details = local ? { author: opts.author, license: opts.license, source: opts.source } :
      await download(pexels, original, opts);
    const asset = { id, file: 'stock/' + id + '.mp4', ...details, tags, changes: 'Video only, audio removed' };
    catalog.assets.push(asset);
    validateCatalog(catalog.assets);
    const pending = join(work, 'catalog.json'), clean = join(work, 'clean.mp4');
    const json = JSON.stringify(catalog, null, 2) + '\n';
    check(Buffer.byteLength(json) <= 4 * 1024 ** 2, 'catalog too large');
    await writeFile(pending, json);
    await strip(original, clean, signal);
    signal?.throwIfAborted();
    const target = join(root, asset.file);
    await link(clean, target); // no replacement of existing footage
    try { await rename(pending, path); }
    catch (error) { await rm(target, { force: true }); throw error; }
    return { ...(pexels ? { credit } : {}), catalog: path, asset };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const { values, positionals: [action, input, ...rest] } = parseArgs({
      allowPositionals: true,
      options: Object.fromEntries(['dir', 'id', 'tags', 'author', 'license', 'source'].map(k => [k, { type: 'string' }])),
    });
    check(!rest.length && input && ['search', 'local', 'pexels'].includes(action), 'expected search <query> | local <file> | pexels <id>');
    const result = action === 'search' ? await searchPexels(input) : await importStock({
      ...values, [action]: input, dir: values.dir ?? '.', tags: values.tags?.split(',').map(t => t.trim()),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
