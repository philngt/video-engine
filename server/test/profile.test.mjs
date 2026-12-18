import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { videoProfile } from '../profile.mjs';
import { openState } from '../state.mjs';

test('default voice is independent of chat language and a waiver only applies to a single brief', () => {
  const expected = {
    voice: { engine: 'VieNeu-TTS', preset: 'Adam' },
    language: 'follow-chat', requireNarration: true,
  };
  assert.deepEqual(videoProfile(), expected);
  for (const text of ['--silent Một chiếc lá', 'KHÔNG LỜI: Một chiếc lá',
    'Một chiếc lá, không cần giọng đọc.', 'A leaf, no narration']) {
    assert.equal(videoProfile(text).requireNarration, false);
  }
  for (const text of ['Tính hỏi “Ủa, không cần giọng đọc?”', 'Make a film about “--silent”',
    'Một bản nhạc không lời, thêm lời kể', 'He said “hello, no narration”', '同じ話でお願い']) {
    assert.deepEqual(videoProfile(text), expected);
  }
});

async function fixture(t, agent) {
  const dataDir = await mkdtemp(join(tmpdir(), 'profile-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const messages = [], videos = [];
  const state = openState(dataDir);
  const bot = createBot({
    config: { owner: 42, dataDir, video: true, voiceDir: join(dataDir, 'no-install') }, state, agent, signal: new AbortController().signal,
    log() {}, fatal: assert.fail, api: {
      setMyCommands(chat, commands) { this.commands = commands; },
      getMyCommands() { return this.commands; },
      setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
      sendMessage(chat, message) { messages.push(message); },
      sendVideo(chat, blob) { videos.push(blob); },
    },
  });
  async function send(text) {
    await bot.accept({ update_id: state.data.offset, message: {
      chat: { type: 'private', id: 42 }, from: { id: 42, is_bot: false }, text,
    } });
    await bot.idle();
    return messages.at(-1);
  }
  return { send, state, videos, dataDir };
}

test('voice setup failures get actionable replies and never become successful turns', async t => {
  const results = ['VOICE_UNAVAILABLE', 'VOICE_UNSUPPORTED'];
  const { send, state, videos } = await fixture(t, () => results.shift());
  assert.match(await send('/status'), /Adam.*ngôn ngữ/);
  assert.match(await send('/video Một chiếc lá'), /VieNeu-TTS.*Python.*setup:voice/);
  assert.match(await send('/video Một chiếc lá, đọc bằng tiếng Nhật'), /ngôn ngữ.*chưa được hỗ trợ/);
  assert.deepEqual(videos, []);
  assert.deepEqual(state.data.history, []);
});

test('silent MP4 passes only for an explicit opt-out, never inherited by a follow-up', async t => {
  const clip = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.25',
    '-c:v', 'libx264', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  if (clip.status !== 0 || !spawnSync('ffprobe', ['-protocols']).stdout?.toString().match(/^\s*fd\s*$/m)) {
    return t.skip('Requires libx264 and ffprobe fd');
  }
  const { send, videos } = await fixture(t, async ({ jobDir }) => {
    await writeFile(join(jobDir, 'final.mp4'), clip.stdout);
    return 'Xong';
  });
  assert.equal(await send('/video Làm phim chiếc lá, không cần giọng đọc'), 'Xong');
  assert.match(await send('/video Làm tiếp với giọng Adam'), /narration\.wav/);
  assert.equal(videos.length, 1);
});

test('if host inference works, recommend the sandbox check instead of reinstalling',
  { skip: process.platform === 'win32' }, async t => {
    const { send, dataDir, videos } = await fixture(t, () => 'VOICE_UNAVAILABLE');
    const bin = join(dataDir, 'no-install', 'venv', 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, 'python'), `#!${process.execPath}
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('voice');
for (const file of ['00.wav', '01.wav']) writeFileSync('voice/' + file, Buffer.alloc(256));
`, { mode: 0o700 });
    const notice = await send('/video Chuyện đi làm');
    assert.match(notice, /Adam.*check:voice -- --sandbox/);
    assert.doesNotMatch(notice, /setup:voice/);
    assert.deepEqual(videos, []);
  });
