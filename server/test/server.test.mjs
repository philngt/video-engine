import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viewer, alignment, retell } from '../fixtures/replies.mjs';
import { configFromEnv } from '../config.mjs';
import { listen, preflight } from '../main.mjs';
import { createTelegram } from '../telegram.mjs';

const env = { TELEGRAM_BOT_TOKEN: '12345:' + 'x'.repeat(32), TELEGRAM_OWNER_ID: '9876' };

test('fail closed on missing credentials, bad ID, options or render permissions', () => {
  const c = configFromEnv(env);
  assert.equal(c.video, false);
  assert.equal(c.owner, 9876);
  for (const bad of [{ TELEGRAM_BOT_TOKEN: '' }, { TELEGRAM_OWNER_ID: '' },
    { TELEGRAM_OWNER_ID: '-100' }, { TELEGRAM_OWNER_ID: '5e1' }, { VIDEO_ENABLED: 'yes' },
    { CODEX_BIN: './run' }, { CODEX_MODEL: '--fake' }]) {
    assert.throws(() => configFromEnv({ ...env, ...bad }), e => !e.message.includes(env.TELEGRAM_BOT_TOKEN));
  }
});

test('the visual reviewer must be a valid, permitted model and does not change the renderer', () => {
  assert.equal(configFromEnv(env).reviewModel, '');
  const allowed = { ...env, CODEX_MODELS: 'writer,vision.1', CODEX_MODEL: 'writer' };
  const config = configFromEnv({ ...allowed, VIDEO_REVIEW_MODEL: 'vision.1', VIDEO_REPAIRS: '0' });
  assert.equal(config.model, 'writer');
  assert.equal(config.reviewModel, 'vision.1');
  assert.equal(config.quality.repairs, 0);
  assert.throws(() => configFromEnv({ ...allowed, VIDEO_REVIEW_MODEL: 'blocked' }), /VIDEO_REVIEW_MODEL/);
  for (const value of ['--flag', 'a/b', 'default', 'two words']) {
    assert.throws(() => configFromEnv({ ...env, VIDEO_REVIEW_MODEL: value }), /VIDEO_REVIEW_MODEL/);
  }
});

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'telegram-server-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'mock-codex');
  await writeFile(bin, `#!${process.execPath}
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2);
if (args.join(' ') === 'login status') process.exit(0);
const comparison = args.some(a => a.endsWith('alignment.schema.json'));
const listener = args.some(a => a.endsWith('retell.schema.json'));
const selection = args.some(a => a.endsWith('profile.schema.json'));
const review = !selection && !comparison && !listener && args.includes('--output-schema');
if (args[args.indexOf('--model') + 1] !== (review || listener ? 'first' : 'picked')) process.exit(3);
const prompt = readFileSync(0, 'utf8');
if (selection) {
  if (!prompt.includes('paper-cutout')) process.exit(13);
  writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ profile: 'paper-cutout' }));
  process.exit(0);
}
if (listener) {
  writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(retell)});
  process.exit(0);
}
if (comparison) {
  if (!prompt.includes('"characterStyle":"paper-cutout"')) process.exit(10);
  if (args.includes('--image') || !prompt.includes('Đã viết phim mưa') || !prompt.includes('theo kịch bản trên')) process.exit(9);
  writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({
    ...${alignment}, comprehension: JSON.parse(prompt.split('\\n').at(-1)).comparison.retell ? 'clear' : 'not-assessed',
  }));
  process.exit(0);
}
if (review) {
  if (prompt.includes('paper-cutout')) process.exit(11);
  if (prompt.includes('phim mưa') || prompt.includes('theo kịch bản trên')) process.exit(6);
  const count = JSON.parse(prompt.split('\\n').at(-1)).metrics.times.length;
  writeFileSync(args[args.indexOf('-o') + 1], (${viewer.toString()})(count));
  process.exit(0);
}
const request = JSON.parse(prompt.split('\\n').at(-1));
if (!prompt.includes('"language":"follow-chat"') || !prompt.includes('"preset":"Adam"')) process.exit(4);
if (!prompt.includes('"characterStyle":"paper-cutout"')) process.exit(12);
let reply = 'Đã viết ' + request.request;
if (request.request === 'theo kịch bản trên') {
  const story = request.history.at(-1);
  if (!existsSync('make-video/SKILL.md') || !existsSync('make-video/assets/default-profile.json') ||
      !existsSync('make-video/assets/visual-profiles.json') ||
      story?.user !== 'phim mưa, làm bằng tiếng Anh' || story.assistant !== '[storyText]' || request.storyText !== 'Đã viết ' + story.user) process.exit(2);
  if (!prompt.includes('make-video/references/contracts/telegram-render.md') ||
      !prompt.includes('--voice Adam') || !prompt.includes('narration.wav')) process.exit(5);
  const draft = request.phase === 'draft';
  const size = draft ? '480x270:r=12' : '1280x720:r=24';
  writeFileSync('film.md', story.user);
  writeFileSync('lines.txt', 'Rain is falling.');
  execFileSync('ffmpeg', ['-y','-v','error','-f','lavfi','-i','sine=frequency=240:r=48000:d=1.5','narration.wav']);
  execFileSync('ffmpeg', ['-y','-v','error','-f','lavfi','-i','testsrc2=s=' + size + ':d=1.5','-i','narration.wav',
    '-f','lavfi','-i','sine=frequency=997:r=48000:d=1.5','-filter_complex','[1:a][2:a]amix=weights=1 0.1',
    '-c:v','libx264','-preset','ultrafast','-threads','1','-c:a','aac',request.phase + '.mp4']);
  reply = draft ? 'Bản nháp riêng' : 'Đã dựng xong';
}
writeFileSync(args[args.indexOf('-o') + 1], reply);
`, { mode: 0o700 });
  return configFromEnv({ ...env, CODEX_BIN: bin, BOT_DATA_DIR: root });
}

const posix = { skip: process.platform === 'win32', timeout: 30000 };
const me = { id: 12345, username: 'test_bot', is_bot: true };
test('preflight does not remove an existing webhook', posix, async t => {
  const config = await setup(t);
  const api = { getMe: async () => me, getWebhookInfo: async () => ({ url: 'https://example.com' }) };
  await assert.rejects(preflight(config, api, AbortSignal.timeout(4000)), /webhook/);
});

test('polling returns the requested story, then only the uncaptioned MP4 for the waiting video', posix, async t => {
  const codecs = spawnSync('ffmpeg', ['-encoders']).stdout?.toString();
  const fd = bin => spawnSync(bin, ['-protocols']).stdout?.toString().match(/^\s*fd\s*$/m);
  if (!codecs?.includes('libx264 ') || !codecs.includes(' aac ') || !fd('ffmpeg') || !fd('ffprobe')) {
    return t.skip('Needs FFmpeg with libx264, AAC and fd support');
  }
  const config = await setup(t);
  config.video = true;
  config.models = ['first', 'picked'];
  config.reviewModel = 'first';
  const control = new AbortController();
  const { signal } = control;
  const offsets = [], sent = [], registrations = [];
  const videos = [], actions = [];
  let keyboard;
  const update = (id, text) => ({ update_id: id, message: {
    chat: { type: 'private', id: 9876 }, from: { id: 9876, is_bot: false }, text,
  } });
  const api = createTelegram(config.token, { fetchImpl: async (url, init) => {
    const result = value => Response.json({ ok: true, result: value });
    if (url.endsWith('/getMe')) return result(me);
    if (url.endsWith('/getWebhookInfo')) return result({ url: '' });
    if (url.endsWith('/setMyCommands')) {
      registrations.push(JSON.parse(init.body));
      return result(true);
    }
    if (url.endsWith('/setChatMenuButton')) return result(true);
    if (url.endsWith('/getMyCommands')) return result(registrations.at(-1).commands);
    if (url.endsWith('/getChatMenuButton')) return result({ type: 'commands' });
    if (url.endsWith('/getUpdates')) {
      offsets.push(JSON.parse(init.body).offset);
      if (offsets.length === 1) return result([update(7, '/profile paper-cutout'), update(8, '/model'), update(9, '/model picked'),
        update(10, '/story phim mưa, làm bằng tiếng Anh'), update(11, '/video theo kịch bản trên')]);
      if (offsets.length === 2) return result([update(11, '/video theo kịch bản trên')]);
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error())));
    }
    if (url.endsWith('/sendChatAction')) {
      actions.push(JSON.parse(init.body).action);
      return result(true);
    }
    if (url.endsWith('/sendVideo')) {
      const file = init.body.get('video');
      videos.push([init.body.get('chat_id'), file.type, Buffer.from(await file.arrayBuffer()).toString('ascii', 4, 8),
        init.body.get('caption')]);
      setTimeout(() => control.abort(), 40);
      return result({ message_id: 11 });
    } else if (url.endsWith('/sendMessage')) {
      const { chat_id, text, reply_markup } = JSON.parse(init.body);
      if (reply_markup?.keyboard) keyboard = reply_markup.keyboard;
      sent.push([chat_id, text]);
    }
    return result({ message_id: 10 });
  } });
  const username = await preflight(config, api, signal);
  const timer = setTimeout(() => control.abort(), 24000);
  try { await listen({ config, api, username, signal }); }
  finally { clearTimeout(timer); }
  assert.deepEqual(offsets, [0, 12, 12]);
  assert.equal(registrations.length, 1);
  assert.deepEqual(registrations[0].scope, { type: 'chat', chat_id: 9876 });
  assert.deepEqual(registrations[0].commands.map(c => c.command),
    ['story', 'video', 'model', 'profile', 'queue', 'status', 'cancel', 'retry', 'new', 'help', 'start', 'id', 'adduser', 'users', 'removeuser']);
  assert.deepEqual(keyboard.flat().map(b => b.text), ['/model first', '/model picked', '/model default']);
  assert.ok(sent.every(([id]) => id === 9876));
  assert.doesNotMatch(JSON.stringify(sent), /Bản nháp riêng|Mẫu thử chuyển động/);
  assert.match(sent[0][1], /paper-cutout/);
  assert.match(sent[2][1], /picked/);
  sent.splice(0, 3);
  assert.ok(actions.includes('typing') && actions.includes('upload_video'));
  assert.deepEqual(sent, [[9876, 'Đã viết phim mưa, làm bằng tiếng Anh']]);
  assert.deepEqual(videos, [['9876', 'video/mp4', 'ftyp', null]]);
  const state = JSON.parse(await readFile(join(config.dataDir, 'session.json'), 'utf8'));
  assert.equal(state.offset, 12);
  assert.equal(state.history.length, 2);
  assert.deepEqual(state.history.at(-1), { id: 2, user: 'theo kịch bản trên', assistant: 'Đã dựng xong' });
  assert.deepEqual(state.projects[2].messageIds, [11]);
  assert.deepEqual(state.running, []);
  assert.deepEqual(state.queues, { video: [], chat: [] });
  assert.deepEqual(state.recent.map(item => item.status), ['done', 'done']);
});

test('setup identifies only a matching private challenge and never auto-enrolls', async () => {
  const { identify } = await import('../identify.mjs');
  const lines = [];
  const api = {
    getMe: async () => me, getWebhookInfo: async () => ({ url: '' }),
    getUpdates: async () => ['other', lines[1], lines[1]].map((text, i) => ({
      update_id: 40 + i,
      message: { text, from: { id: i + 1, is_bot: false }, chat: { id: i + 1, type: i === 1 ? 'group' : 'private' } },
    })),
  };
  assert.equal(await identify(api, s => lines.push(s)), 3);
  assert.match(lines[1], /^\/start [a-f0-9]{24}$/);
});

test('model allowlist trims names, rejects flags and checks the default', () => {
  assert.deepEqual(configFromEnv({ ...env, CODEX_MODELS: 'one, two,one' }).models, ['one', 'two']);
  for (const bad of ['--model', 'a/b', 'two words', 'one,', 'default']) {
    assert.throws(() => configFromEnv({ ...env, CODEX_MODELS: bad }), /CODEX_MODELS/);
  }
  assert.throws(() => configFromEnv({ ...env, CODEX_MODEL: 'x', CODEX_MODELS: 'y,z' }), /CODEX_MODELS/);
});
