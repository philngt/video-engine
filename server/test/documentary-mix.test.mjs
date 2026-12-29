import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareTranscript, masterEpisode, mediaDuration } from '../documentary/mix.mjs';
import { loadChannel, packageEpisode } from '../documentary/channel.mjs';

const codecs = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout;
const skip = codecs?.includes('libx264 ') && codecs.includes(' aac ') ? false : 'Requires FFmpeg with x264 and AAC';
const target = { width: 160, height: 90, fps: 24 };

function generate(...args) {
  const proc = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', ...args],
    { timeout: 30000, encoding: 'utf8' });
  assert.equal(proc.status, 0, proc.stderr);
}

async function media(t) {
  const dir = await mkdtemp(join(tmpdir(), "episode ' ghép-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'source.mp4'), voice = join(dir, 'voice.wav');
  generate('testsrc2=s=160x90:r=24:d=1', '-c:v', 'libx264', '-threads', '1', path);
  generate('sine=frequency=512:d=0.92', voice);
  return { dir, path, voice };
}

test('documentary mix streams compatible video, replaces audio and offsets cues and shots', { skip }, async t => {
  const { dir, path, voice } = await media(t);
  const second = join(dir, 'second.mp4');
  generate('sine=d=1', '-i', path, '-c:v', 'copy', '-c:a', 'aac', second);
  assert.equal(await mediaDuration(voice), 0.92);
  const { master, preview, duration, chapters, qa } = await masterEpisode({
    dir, ...target,
    inputs: [
      { path, voice, title: 'Một', cues: [{ start: 0, end: 0.8, text: 'Mở đầu.' }] },
      { path: second, title: 'Hai', shots: [{ id: 'b', start: 0.2, end: 1 }], lines: 'Hai.\nBa.' },
    ],
    music: voice, effects: [{ path: voice, start: 1.35, gain: 0.3 }],
  });
  assert.equal(qa.videoCopy, true);
  assert.equal(duration, 2);
  assert.equal(await mediaDuration(master), duration);
  assert.equal(await mediaDuration(preview), duration);
  assert.ok((await stat(preview)).size <= 50_000_000);
  assert.deepEqual(chapters[1], { title: 'Hai', start: 1, end: 2, shots: [{ id: 'b', start: 1.2, end: 2 }] });
  assert.equal(qa.chapters[1].captions, 'estimated');
  assert.ok(qa.master.peakDb > -45);
  assert.match(await readFile(join(dir, 'captions.srt'), 'utf8'),
    /00:00:00,800\nMở đầu\.\n\n2\n00:00:01,000 --> 00:00:01,571\nHai\./);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'mix-qa.json'), 'utf8')), qa);
});

test('documentary mix normalizes mixed frame rates and permits intentionally silent chapters', { skip }, async t => {
  const { dir, path } = await media(t);
  const result = await masterEpisode({ dir, inputs: [{ path, title: 'A' }, { path, title: 'B' }],
    fps: 30, width: 192, height: 108 });
  assert.equal(result.qa.videoCopy, false);
  assert.equal(result.qa.chapters[0].frames, 30);
  assert.equal(await mediaDuration(result.master), 2);
  assert.ok(!(await readdir(dir)).includes('captions.srt'));
});

const drawtext = spawnSync('ffmpeg', ['-filters'], { encoding: 'utf8' }).stdout?.includes('drawtext');
test('legacy corner disclosure remains on every frame in both exports',
  { skip: skip || (!drawtext && 'Requires FFmpeg drawtext') }, async t => {
    const { dir } = await media(t);
    const path = join(dir, 'black.mp4');
    generate('color=black:s=320x180:r=12:d=1', '-c:v', 'libx264', '-threads', '1', path);
    const result = await masterEpisode({ dir, disclosureStyle: 'corner', width: 320, height: 180, fps: 12, inputs: [
      { path, claim: 'fact', sourceIds: [1, 5, 7] },
      { path, claim: 'hypothesis', sourceIds: [1] },
      { path, claim: 'fiction' },
    ] });
    assert.equal(result.qa.videoCopy, false);
    assert.deepEqual(result.qa.chapters.map(c => c.label), ['NGUỒN [1] [5] +1', 'GIẢ THUYẾT', 'HƯ CẤU']);
    for (const output of [result.master, result.preview]) {
      const frames = spawnSync('ffmpeg', ['-v', 'error', '-i', output, '-an', '-vf', 'crop=160:36:160:0',
        '-f', 'rawvideo', '-pix_fmt', 'gray', '-threads', '1', '-'], { timeout: 30000 });
      assert.equal(frames.status, 0, frames.stderr.toString());
      const size = 160 * 36;
      assert.equal(frames.stdout.length, 36 * size);
      for (let i = 0; i < 36; i++) {
        const pixels = frames.stdout.subarray(i * size, (i + 1) * size);
        assert.ok(pixels.filter(v => v > 100).length > 30, 'Missing badge at frame ' + i);
      }
    }
  });

function brightFrames(output, width, height, x, y) {
  const { status, stderr, stdout } = spawnSync('ffmpeg', ['-v', 'error', '-i', output, '-an', '-vf',
    'crop=' + [width, height, x, y].join(':'), '-f', 'rawvideo', '-pix_fmt', 'gray', '-threads', '1', '-'],
    { timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(status, 0, stderr.toString());
  const size = width * height;
  return Array.from({ length: stdout.length / size }, (_, i) =>
    stdout.subarray(i * size, (i + 1) * size).filter(v => v > 100).length > 20);
}

test('credits use indexed hosts, survive fast cuts, reset on a new chapter and leave captions clear',
  { skip: skip || (!drawtext && 'Requires FFmpeg drawtext') }, async t => {
    const { dir } = await media(t);
    const path = join(dir, 'footage.mp4');
    generate('color=black:s=320x180:r=8:d=2', '-c:v', 'libx264', '-threads', '1', path);
    const source = { id: 1, url: 'https://www.example.org/report', summary: 'notes to keep private' };
    const fact = { path, chapter: 1, claim: 'fact', sourceIds: [1] };
    const inputs = [fact, fact, fact, { ...fact, chapter: 2, point: { kind: 'chart' } },
      { path, claim: 'hypothesis', sourceIds: [1] }, { path, claim: 'fiction' }];
    const { master, preview, qa, duration } = await masterEpisode({
      dir, width: 320, height: 180, fps: 8, evidenceSources: [source], inputs,
    });
    assert.deepEqual(qa.chapters.map(c => c.labelFrames), [16, 12, 0, 16, 16, 16]);
    assert.deepEqual(qa.chapters.map(c => c.label),
      ['example.org [1]', 'example.org [1]', 'example.org [1]', 'example.org [1]', 'Giả thuyết', 'Hư cấu']);
    for (const output of [master, preview]) {
      assert.deepEqual(brightFrames(output, 180, 24, 0, 128),
        Array.from({ length: 96 }, (_, i) => i < 28 || i >= 64));
      assert.deepEqual(brightFrames(output, 160, 30, 160, 0),
        Array.from({ length: 96 }, (_, i) => i >= 48 && i < 64));
      assert.ok(brightFrames(output, 320, 28, 0, 152).every(lit => !lit));
    }
    const evidence = { sources: [source], entries: inputs.map(({ claim, sourceIds }, i) =>
      ({ start: i * 2, end: i * 2 + 2, claim, sourceIds })) };
    const clips = await packageEpisode({ dir, master, duration,
      chapters: [{ title: 'One', start: 0, end: 6 }, { title: 'Two', start: 6, end: 12 }],
      episode: { title: 'Điện', evidence, shorts: [{ start: 4, end: 7 }] } });
    const meta = JSON.parse(await readFile(clips.metadata, 'utf8'));
    assert.deepEqual(meta.shorts[0].sources, [{ id: 1, url: source.url }]);
    assert.deepEqual(meta.shorts[0].openingCredit, { text: 'example.org [1]', duration: 2 });
    assert.deepEqual(brightFrames(clips.shorts[0], 510, 48, 40, 944),
      Array.from({ length: 24 }, (_, i) => i < 16));
    assert.ok(!JSON.stringify({ qa, meta }).includes(source.summary));
  });

test('small graphics retain source IDs when the hostname would cover the title',
  { skip: skip || (!drawtext && 'Requires FFmpeg drawtext') }, async t => {
    const { dir, path } = await media(t);
    const result = await masterEpisode({
      dir, ...target, language: 'en',
      evidenceSources: [{ id: 2, url: 'https://www.documentation.example.org/report' }],
      inputs: [{ path, claim: 'fact', sourceIds: [2], point: { kind: 'terminal' } }],
    });
    assert.equal(result.qa.chapters[0].label, 'Source [2]');
    assert.equal(result.qa.chapters[0].labelPosition, 'upper-right');
  });

test('source numbers cannot escape the indexed public evidence or switch off disclosure', async () => {
  assert.equal((await loadChannel()).disclosureStyle, 'credit');
  const attempt = (evidenceSources, disclosureStyle) => masterEpisode({
    dir: tmpdir(), inputs: [{ claim: 'fact', sourceIds: [1] }], evidenceSources, disclosureStyle,
  });
  await assert.rejects(attempt([], 'disabled'), /invalid disclosure/);
  await assert.rejects(attempt([{ id: 1, url: 'https://user@example.org/' }]), /evidence source/);
  await assert.rejects(attempt([{ id: 2, url: 'https://example.org/' }]), /invalid source ids/);
  const duplicate = { id: 1, url: 'https://example.org/' };
  await assert.rejects(attempt([duplicate, duplicate]), /evidence source/);
});

test('a fact needs a source number and labels never accept arbitrary filter text', async () => {
  const attempt = (input, font) => masterEpisode({ dir: tmpdir(), inputs: [input], font });
  await assert.rejects(attempt({ claim: 'fact' }), /requires source ids/);
  await assert.rejects(attempt({ claim: 'fact', sourceIds: [0] }), /invalid source ids/);
  await assert.rejects(attempt({ claim: 'fact', sourceIds: ['1:fontcolor=red'] }), /invalid source ids/);
  await assert.rejects(attempt({ claim: 'hypothesis:alpha=0' }), /invalid editorial claim/);
  await assert.rejects(attempt({ claim: 'fiction' }, '/tmp/X.ttf:fontfile=Y.ttf'), /invalid editorial font/);
});

test('documentary mix rejects broken voice, missing audio, cue overlap and cancellation', { skip }, async t => {
  const { dir, path, voice } = await media(t);
  const episode = extra => masterEpisode({ dir, ...target, inputs: [{ path, title: 'X', ...extra }] });
  await assert.rejects(episode({ lines: 'Có lời.' }), /no audio/);
  const tooLong = join(dir, 'long.wav'), silent = join(dir, 'silent.wav');
  generate('sine=d=1.5', tooLong);
  generate('anullsrc=d=1', silent);
  await assert.rejects(episode({ voice: tooLong }), /overruns/);
  await assert.rejects(episode({ voice: silent }), /silent narration/);
  await assert.rejects(episode({ voice, cues: [
    { start: 0, end: 0.7, text: 'A' }, { start: 0.6, end: 1, text: 'B' },
  ] }), /invalid cue/);
  await assert.rejects(masterEpisode({ dir, ...target, inputs: [{ path }], signal: AbortSignal.abort() }),
    { name: 'AbortError' });
  assert.ok(!(await readdir(dir)).some(file => /^(?:\.mix-|master|preview)/.test(file)));
});

test('word error audit normalizes Vietnamese accents, case and punctuation, preserving missing words', () => {
  assert.deepEqual(compareTranscript('Xin chào, thế giới!', 'XIN CHÀO THẾ GIỚI'.normalize('NFD')),
    { words: 4, errors: 0, wer: 0 });
  assert.equal(compareTranscript('Hôm nay có nắng', 'hôm nay nắng').wer, 0.25);
  assert.equal(compareTranscript('Tạm biệt', '').wer, 1);
});
