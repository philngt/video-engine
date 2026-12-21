import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viewer, alignment } from '../fixtures/replies.mjs';
import { createBot } from '../bot.mjs';
import { allowStill, profileBrief, profileId, qualityFromEnv, videoProfile } from '../profile.mjs';
import profiles from '../../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };
import { openState } from '../state.mjs';

test('the fallback keeps 2.5D characters and light teasing across languages and narration opt-outs', () => {
  const expected = {
    visual: {
      style: '2.5D', characterStyle: 'slice-of-life', ...profiles['slice-of-life'],
    },
    tone: 'light-teasing',
    voice: { engine: 'VieNeu-TTS', preset: 'Adam' },
    language: 'follow-chat', requireNarration: true,
  };
  assert.deepEqual(videoProfile(), expected);
  for (const text of ['--silent Một chiếc lá', 'KHÔNG LỜI: Một chiếc lá',
    'Một chiếc lá, không cần giọng đọc.', 'A leaf, no narration']) {
    assert.deepEqual(videoProfile(text), { ...expected, requireNarration: false });
  }
  for (const text of ['Tính hỏi “Ủa, không cần giọng đọc?”', 'Make a film about “--silent”',
    'Một bản nhạc không lời, thêm lời kể', 'He said “hello, no narration”', '同じ話でお願い']) {
    assert.deepEqual(videoProfile(text), expected);
  }
});

test('each catalog entry supplies independent visual direction without changing narration, tone or language', () => {
  const ids = ['slice-of-life', 'editorial', 'storytime', 'paper-cutout', 'cinematic'];
  assert.deepEqual(Object.keys(profiles), ids);
  for (const key of ['name', 'description', 'characterDesign', 'artDirection', 'acting', 'camera', 'review']) {
    const values = ids.map(id => profiles[id][key]);
    assert.ok(values.every(value => typeof value === 'string' && value.trim().length > 0));
    assert.equal(new Set(values).size, ids.length);
  }
  for (const id of ids) {
    const wanted = { ...videoProfile(), visual: { style: '2.5D', characterStyle: id, ...profiles[id] } };
    assert.deepEqual(videoProfile('日本語で', id), wanted);
    assert.deepEqual(videoProfile('--silent A film', id), { ...wanted, requireNarration: false });
  }
  for (const id of [undefined, null, 'retired', 'constructor', '__proto__', ['editorial']]) {
    assert.equal(profileId(id), 'slice-of-life');
  }
});

test('per-request profiles leave the existing motion and voice checks intact and never parse quoted commands', () => {
  for (const input of ['--profile cinematic --silent --still A',
    '--silent --PROFILE CINEMATIC --still A', '--silent --still --profile cinematic\nA']) {
    const { text, profile } = profileBrief(input);
    assert.equal(text, '--silent --still A');
    assert.equal(profile, 'cinematic');
    assert.ok(allowStill(text));
    assert.equal(videoProfile(text, profile).requireNarration, false);
  }
  for (const key of ['default', 'auto']) {
    assert.deepEqual(profileBrief('--profile ' + key), { text: '', profile: 'auto' });
  }
  for (const input of ['--profile', '--profile constructor', '--profile fake A', '--profile cinematic --profile editorial A']) {
    assert.match(profileBrief(input).hint, /\/profile/);
  }
  for (const text of ['A story about --profile editorial', '“--profile cinematic --still”', 'Lời thoại\n--profile storytime']) {
    assert.deepEqual(profileBrief(text), { text });
  }
});

test('only leading switches waive motion and narration, independently and in either order', () => {
  for (const brief of ['--still --silent A portrait', '--SILENT --STILL', '  --still\n--silent']) {
    assert.equal(allowStill(brief), true);
    assert.equal(videoProfile(brief).requireNarration, false);
  }
  assert.equal(allowStill('--still Portrait'), true);
  assert.equal(videoProfile('--still Portrait').requireNarration, true);
  for (const brief of ['--silent Portrait', '--stillness', 'He said “--still”', 'Kể tiếp --still', '']) {
    assert.equal(allowStill(brief), false);
  }
});

test('quality defaults and overrides stay bounded and local to the configuration', () => {
  const defaults = qualityFromEnv();
  assert.deepEqual(defaults, {
    targetShortSide: 1080, targetFps: 30, minShortSide: 720, minFps: 24, repairs: 2, timeoutMinutes: 90,
  });
  assert.deepEqual(qualityFromEnv({
    VIDEO_MIN_SHORT_SIDE: '540', VIDEO_MIN_FPS: '12', VIDEO_REPAIRS: '0', VIDEO_TIMEOUT_MINUTES: '180',
  }), { ...defaults, minShortSide: 540, minFps: 12, repairs: 0, timeoutMinutes: 180 });
  const bounds = {
    VIDEO_MIN_SHORT_SIDE: [144, 2160], VIDEO_MIN_FPS: [1, 60],
    VIDEO_REPAIRS: [0, 6], VIDEO_TIMEOUT_MINUTES: [5, 360],
  };
  for (const [key, [lo, hi]] of Object.entries(bounds)) {
    assert.deepEqual(qualityFromEnv({ [key]: '' }), defaults);
    for (const value of [lo, hi]) assert.doesNotThrow(() => qualityFromEnv({ [key]: String(value) }));
    for (const value of [lo - 1, hi + 1, '1.5', '2e2', 'NaN']) {
      assert.throws(() => qualityFromEnv({ [key]: String(value) }), { message: key });
    }
  }
});

async function fixture(t, agent, videoMaxPlans) {
  const dataDir = await mkdtemp(join(tmpdir(), 'profile-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const messages = [], videos = [], logs = [];
  const state = openState(dataDir);
  const bot = createBot({
    config: { owner: 42, dataDir, video: true, videoMaxPlans, voiceDir: join(dataDir, 'no-install') },
    state, signal: new AbortController().signal,
    agent: job => job.mode === 'profile' ? JSON.stringify({ profile: 'slice-of-life' }) : agent(job),
    log: message => logs.push(message), fatal: assert.fail, api: {
      setMyCommands(chat, commands) { this.commands = commands; },
      getMyCommands() { return this.commands; },
      setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
      sendMessage(chat, message) { messages.push(message); },
      sendVideo(chat, blob) { videos.push(blob); },
    },
  });
  async function send(text) {
    const before = messages.length;
    await bot.accept({ update_id: state.data.offset, message: {
      chat: { type: 'private', id: 42 }, from: { id: 42, is_bot: false }, text,
    } });
    await bot.idle();
    return messages.length === before ? undefined : messages.at(-1);
  }
  return { send, state, videos, dataDir, logs };
}

test('voice failures stay silent with diagnostics on the host and a short reason on demand', async t => {
  const results = ['VOICE_UNAVAILABLE', 'VOICE_UNSUPPORTED'];
  const { send, state, videos, logs } = await fixture(t, () => results.shift());
  const status = await send('/status');
  assert.match(status, /Adam.*ngôn ngữ/);
  for (const reply of [status, await send('/help')]) {
    assert.match(reply, /\bauto\b/i);
    assert.ok(reply.includes(videoProfile().visual.characterStyle));
  }
  await send('/profile slice-of-life');
  for (const reply of [await send('/status'), await send('/help')]) {
    assert.ok(reply.includes(videoProfile().visual.characterDesign));
  }
  await send('/profile auto');
  assert.equal(await send('/video Một chiếc lá'), undefined);
  assert.equal(await send('/video Một chiếc lá, đọc bằng tiếng Nhật'), undefined);
  assert.match(logs.join(' '), /VieNeu-TTS.*Python.*setup:voice/);
  const queue = await send('/queue');
  assert.match(queue, /Giọng đọc chưa sẵn sàng/);
  assert.match(queue, /ngôn ngữ.*chưa được hỗ trợ/);
  assert.doesNotMatch(queue, /film-|Python|setup:voice/);
  assert.deepEqual(videos, []);
  assert.deepEqual(state.data.history, []);
});

test('silent MP4 passes only for an explicit opt-out, never inherited by a follow-up', async t => {
  const clip = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-movflags', 'empty_moov+frag_keyframe',
    '-f', 'mp4', '-'], { maxBuffer: 4 * 1024 * 1024 });
  if (clip.status !== 0 || !spawnSync('ffprobe', ['-protocols']).stdout?.toString().match(/^\s*fd\s*$/m)) {
    return t.skip('Requires libx264 and ffprobe fd');
  }
  const phases = [];
  const { send, videos } = await fixture(t, async ({ mode, phase, jobDir }) => {
    phases.push(mode === 'video' ? phase : mode);
    if (mode === 'alignment') return alignment;
    if (mode === 'review') return viewer();
    await writeFile(join(jobDir, 'lines.txt'), 'Lời đọc');
    await writeFile(join(jobDir, 'film.md'), 'Một chiếc lá chuyển động.');
    await writeFile(join(jobDir, phase + '.mp4'), clip.stdout);
    return 'Xong';
  }, 2);
  assert.equal(await send('/video Làm phim chiếc lá, không cần giọng đọc'), undefined);
  assert.deepEqual(phases, ['draft', 'review', 'alignment', 'final', 'review', 'alignment']);
  assert.equal(await send('/video Làm tiếp với giọng Adam'), undefined);
  assert.equal(phases.filter(p => p === 'draft').length, 3);
  assert.match(await send('/queue'), /Chưa xác nhận được lời đọc/);
  assert.equal(videos.length, 1);
});

test('if host inference works, recommend the sandbox check instead of reinstalling',
  { skip: process.platform === 'win32' }, async t => {
    const { send, dataDir, videos, logs } = await fixture(t, () => 'VOICE_UNAVAILABLE');
    const bin = join(dataDir, 'no-install', 'venv', 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, 'python'), `#!${process.execPath}
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('voice');
for (const file of ['00.wav', '01.wav']) writeFileSync('voice/' + file, Buffer.alloc(256));
`, { mode: 0o700 });
    assert.equal(await send('/video Chuyện đi làm'), undefined);
    assert.match(logs.join(' '), /Adam.*check:voice -- --sandbox/);
    assert.doesNotMatch(logs.join(' '), /setup:voice/);
    assert.doesNotMatch(await send('/queue'), /film-|check:voice|sandbox/);
    assert.deepEqual(videos, []);
  });
