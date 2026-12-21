import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runAgent } from '../agent.mjs';
import { prepareAssets } from '../assets.mjs';
import { MAX_IMAGE_BYTES } from '../telegram.mjs';

const thread = '019bfa14-81f7-7777-8181-125018ba21ff';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAQCAIAAAD4YuoOAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAHElEQVR4nGNgqGegLRq1YNSCUQtGLRi1YChYAAAjLv4BoI4IUAAAAABJRU5ErkJggg==', 'base64');

async function fixture(t, assets = ['Cảnh sân ga buổi sớm']) {
  const dir = await mkdtemp(join(tmpdir(), 'test-film-assets-'));
  const before = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME };
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { force: true, recursive: true });
  });
  process.env.HOME = dir;
  process.env.CODEX_HOME = join(dir, 'test-cli');
  const cache = join(process.env.CODEX_HOME, 'generated_images', thread);
  await mkdir(cache, { recursive: true });
  const controller = new AbortController();
  const job = { jobDir: join(dir, 'film'), signal: controller.signal, runtime: { imageGeneration: true },
    direction: { assets, effort: 'high' }, text: 'not for image generation', model: 'test', bin: 'codex',
    history: [{ user: 'private message' }], voiceDir: 'private voice' };
  await mkdir(job.jobDir);
  return { job, cache, controller };
}

function generator(files, id = thread) {
  return async options => {
    options.onAssetThread(id);
    return JSON.stringify({ files });
  };
}

test('no extra call without a plan or tool permission, or for credentials', async t => {
  const { job } = await fixture(t, []);
  let calls = 0;
  const agent = () => { calls++; };
  assert.equal(await prepareAssets(job, agent), '');
  job.direction.assets = ['API_KEY=private', 'https://private.example.com'];
  assert.match(await prepareAssets(job, agent), /cục bộ/);
  job.direction.assets = ['Cảnh rừng'];
  job.runtime.imageGeneration = false;
  assert.match(await prepareAssets(job, agent), /tắt/);
  assert.equal(calls, 0);
});

test('one isolated call, only validated PNG and JPEG in unique directories, slot order retained', async t => {
  const jpeg = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x16:c=blue',
    '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1']);
  if (jpeg.status !== 0) return t.skip('Missing FFmpeg mjpeg encoder');
  const { job, cache } = await fixture(t, ['Bầu trời', 'Vật bị thiếu', 'Cây', 'API_KEY=private', 'Extra']);
  const names = ['ig_a1-30.png', 'missing.png', 'call_d12.jpg', 'private.png'];
  await writeFile(join(cache, names[0]), png);
  await writeFile(join(cache, names[2]), jpeg.stdout);
  await writeFile(join(cache, names[3]), png);
  await writeFile(join(job.jobDir, 'reference.png'), 'original');
  let options, calls = 0;
  const result = await prepareAssets(job, async input => {
    calls++;
    options = input;
    return generator(names)(input);
  });
  assert.equal(calls, 1);
  assert.equal(options.mode, 'assets');
  assert.equal(options.effort, 'high');
  assert.equal(options.model, job.model);
  assert.notEqual(options.signal, job.signal);
  assert.equal(options.signal.aborted, false);
  assert.equal(options.history, undefined);
  assert.equal(options.voiceDir, undefined);
  assert.notEqual(options.jobDir, job.jobDir);
  await assert.rejects(lstat(options.jobDir), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(options.text), { assets: ['Bầu trời', 'Vật bị thiếu', 'Cây', ''] });
  assert.match(result, /còn thiếu/);
  assert.doesNotMatch(result, /private|ig_a1|call_d12|asset-2|asset-4/);
  const folder = (await readdir(job.jobDir)).find(name => /^assets-[A-Za-z0-9]{6}$/.test(name));
  assert.ok(folder);
  for (const index of [1, 3]) {
    const path = folder + '/asset-' + index + '.png';
    assert.ok(result.includes(path));
    const file = await readFile(join(job.jobDir, path));
    assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(file.readUInt32BE(16), 32);
  }
  assert.equal(await readFile(join(job.jobDir, 'reference.png'), 'utf8'), 'original');
  assert.deepEqual(await readFile(join(cache, names[2])), jpeg.stdout);
  const second = await prepareAssets(job, generator(names));
  assert.ok(!second.includes(folder) && second.includes('asset-1.png'));
  assert.equal((await readdir(job.jobDir)).length, 3);
});

test('never trust a directory or thread ID from the reply, or a different CLI thread', async t => {
  const { job, cache } = await fixture(t);
  await mkdir(join(cache, '..', 'other'));
  await writeFile(join(cache, '..', 'other', 'ig_other.png'), png);
  for (const agent of [
    async () => JSON.stringify({ thread_id: 'other', files: ['ig_other.png'] }),
    generator(['ig_other.png'], '../other'),
    generator(['../other/ig_other.png']),
    generator([join(cache, '..', 'other', 'ig_other.png')]),
    async options => {
      options.onAssetThread(thread);
      return generator(['ig_other.png'], 'other')(options);
    },
    async () => { throw new Error('sensitive CLI error'); },
    async () => 'invalid JSON',
  ]) {
    const result = await prepareAssets(job, agent);
    assert.match(result, /cục bộ/);
    assert.doesNotMatch(result, /other|sensitive/);
  }
  assert.deepEqual(await readdir(job.jobDir), []);
});

test('reject symlinks, hardlinks, non-regular files and oversized files', { skip: process.platform === 'win32' }, async t => {
  const { job, cache } = await fixture(t, ['a', 'b', 'c', 'd']);
  const source = join(cache, '..', 'outside.png');
  await writeFile(source, png);
  await symlink(source, join(cache, 'link.png'));
  await link(source, join(cache, 'hard.png'));
  await mkdir(join(cache, 'dir.png'));
  await writeFile(join(cache, 'huge.png'), png);
  await truncate(join(cache, 'huge.png'), MAX_IMAGE_BYTES + 1);
  const agent = generator(['link.png', 'hard.png', 'dir.png', 'huge.png']);
  assert.match(await prepareAssets(job, agent), /cục bộ/);
  await symlink(cache, join(cache, '..', 'fake'));
  await writeFile(join(cache, 'valid.png'), png);
  const redirected = generator(['valid.png', '', '', ''], 'fake');
  assert.match(await prepareAssets(job, redirected), /cục bộ/);
  assert.deepEqual(await readdir(job.jobDir), []);
});

test('reject disguised WebP, truncated images and images above the decoder pixel limit', async t => {
  const { job, cache } = await fixture(t, ['a', 'b', 'c']);
  await writeFile(join(cache, 'disguised.png'), Buffer.from('RIFF0000WEBP'));
  await writeFile(join(cache, 'broken.jpg'), Buffer.from([255, 216, 255]));
  const huge = Buffer.from(png);
  huge.writeUInt32BE(5000, 16);
  huge.writeUInt32BE(5000, 20);
  await writeFile(join(cache, 'huge.png'), huge);
  const agent = generator(['disguised.png', 'broken.jpg', 'huge.png']);
  assert.match(await prepareAssets(job, agent), /cục bộ/);
  assert.deepEqual(await readdir(job.jobDir), []);
});

test('abort propagates through fallback and cleans the isolated directory', async t => {
  const { job, controller } = await fixture(t);
  let sandbox;
  await assert.rejects(prepareAssets(job, async options => {
    sandbox = options.jobDir;
    controller.abort();
    throw new Error('cancelled');
  }), { name: 'AbortError' });
  await assert.rejects(lstat(sandbox), { code: 'ENOENT' });
  await assert.rejects(prepareAssets(job, generator([])), { name: 'AbortError' });
  assert.deepEqual(await readdir(job.jobDir), []);
});

test('import from the thread identified by codex exec --json with real decoding', { skip: process.platform === 'win32' }, async t => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('Missing FFmpeg');
  const { job } = await fixture(t);
  job.bin = join(process.env.HOME, 'test-codex.mjs');
  await writeFile(job.bin, `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const prompt = readFileSync(0, 'utf8');
const thread_id = ${JSON.stringify(thread)};
const event = JSON.stringify({ type: 'thread.started', thread_id });
process.stdout.write(event.slice(0, 12));
process.stdout.write(event.slice(12) + '\\n');
console.log(JSON.stringify({ type: 'thread.started', thread_id: 'other' }));
writeFileSync(join(process.env.CODEX_HOME, 'trace.json'), JSON.stringify({ args, prompt }));
writeFileSync(join(process.env.CODEX_HOME, 'generated_images', thread_id, 'ig_123.png'),
  Buffer.from('${png.toString('base64')}', 'base64'));
writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ files: ['ig_123.png'] }));
`, { mode: 0o700 });
  const summary = await prepareAssets(job, runAgent);
  assert.match(summary, /assets-[A-Za-z0-9]{6}\/asset-1\.png/);
  const { args, prompt } = JSON.parse(await readFile(join(process.env.CODEX_HOME, 'trace.json'), 'utf8'));
  assert.ok(args.includes('--json'));
  assert.ok(args.some(a => a.startsWith('permissions.assets=') && a.includes('network={enabled=false}') && !a.includes('write')));
  assert.equal(args[args.indexOf('image_generation') - 1], '--enable');
  assert.equal(args[args.indexOf('shell_tool') - 1], '--disable');
  assert.ok(args.includes('web_search="disabled"'));
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)), { assets: job.direction.assets });
  assert.doesNotMatch(prompt, /private message|private voice|not for image generation/);
});

test('replanning reuses only the original verified images without calling the image service again', async t => {
  const { job, cache } = await fixture(t);
  const task = { id: 1 };
  const file = 'original.png';
  await writeFile(join(cache, file), png);
  const first = await prepareAssets(job, generator([file]), task);
  const asset = text => join(job.jobDir, text.match(/assets-\w+\/asset-1\.png/)[0]);
  const expected = await readFile(asset(first));
  await writeFile(asset(first), 'rejected workspace');
  const next = { ...job, recovery: { round: 2 } };
  let calls = 0;
  const generatorSpy = () => { calls++; };
  const reused = await prepareAssets(next, generatorSpy, task);
  assert.deepEqual(await readFile(asset(reused)), expected);
  assert.doesNotMatch(reused, /019bfa14|original/);
  // The same job ID in another chat or after restart is a different task.
  assert.match(await prepareAssets(next, generatorSpy, { id: 1 }), /cục bộ/);
  await writeFile(join(cache, file), Buffer.concat([png, Buffer.from('changed')]));
  assert.match(await prepareAssets(next, generatorSpy, task), /cục bộ/);
  assert.equal(calls, 0);
});
