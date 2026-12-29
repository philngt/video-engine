import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importStock, searchPexels } from '../documentary/stock.mjs';

const key = 'mock-key';
const page = 'https://www.pexels.com/video/12345/';
const cdn = 'https://videos.pexels.com/video-files/12345/hd.mp4';
const item = (link = cdn) => ({
  id: 12345, url: page, user: { name: 'Film Studio' }, duration: 2,
  video_files: [{ file_type: 'video/mp4', width: 1280, link }],
});
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'stock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('Pexels search uses v1, encodes user text and returns credit without CDN URLs', async () => {
  const result = await searchPexels('lab & ocean', { key, fetchImpl: async (url, opts) => {
    assert.equal(url, 'https://api.pexels.com/v1/videos/search?query=lab+%26+ocean&per_page=12');
    assert.equal(opts.headers.Authorization, key);
    assert.equal(opts.redirect, 'error');
    return Response.json({ videos: [item()] });
  } });
  assert.match(result.credit, /https:\/\/www.pexels.com/);
  assert.deepEqual(result.videos, [{ id: 12345, source: page, author: 'Film Studio', duration: 2 }]);
  await assert.rejects(searchPexels('lab', { key: '' }), /PEXELS_API_KEY/);
});

test('Pexels only accepts numeric ids and approved HTTPS MP4 files, leaving no partial catalog', async t => {
  const dir = await directory(t);
  let count = 0;
  const opts = { dir, key, pexels: '12345', fetchImpl: async () => {
    count++;
    return Response.json(item('https://videos.pexels.com.attacker.example/video.mp4'));
  } };
  await assert.rejects(importStock({ ...opts, pexels: '../query' }), /numeric/);
  assert.equal(count, 0);
  await assert.rejects(importStock(opts), /approved MP4/);
  assert.equal(count, 1);
  await assert.rejects(importStock({ ...opts, fetchImpl: async url => url === cdn ?
    new Response('video', { headers: { 'content-length': '600000000' } }) : Response.json(item()) }), /too large/);
  assert.deepEqual(await readdir(dir), ['stock']);
  assert.deepEqual(await readdir(join(dir, 'stock')), []);
});

test('approved local and explicitly selected Pexels video share a catalog and retain no audio', async t => {
  if (!spawnSync('ffmpeg', ['-encoders']).stdout?.toString().includes(' aac ')) return t.skip('Requires FFmpeg and AAC');
  const dir = await directory(t), local = join(dir, 'sample.mp4');
  const proc = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.5',
    '-f', 'lavfi', '-i', 'sine=d=0.5', '-c:v', 'mpeg4', '-c:a', 'aac', local], { encoding: 'utf8' });
  assert.equal(proc.status, 0, proc.stderr);
  const opts = { dir, local, author: 'A', license: 'Own', source: 'Private studio', id: 'lab', tags: ['lab'] };
  await assert.rejects(importStock({ ...opts, author: '' }), /author/);
  const first = await importStock(opts);
  await assert.rejects(importStock(opts), /duplicate/);
  const second = await importStock({ dir, key, pexels: '12345', fetchImpl: async (url, config) => {
    if (url === cdn) {
      assert.equal(config.headers, undefined);
      assert.equal(config.redirect, 'error');
      return new Response(await readFile(local));
    }
    assert.equal(url, 'https://api.pexels.com/v1/videos/videos/12345');
    assert.equal(config.headers.Authorization, key);
    return Response.json(item());
  } });
  const stored = JSON.parse(await readFile(first.catalog, 'utf8'));
  assert.deepEqual(stored.assets, [first.asset, second.asset]);
  assert.equal(second.asset.file, 'stock/pexels-12345.mp4');
  assert.equal(second.asset.source, page);
  assert.equal(second.asset.author, 'Film Studio');
  for (const { file } of stored.assets) {
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0', join(dir, file)], { encoding: 'utf8' });
    assert.equal(probe.stdout.trim(), 'video');
  }
});
