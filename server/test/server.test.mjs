import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'telegram-server-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'mock-codex');
  await writeFile(bin, `#!${process.execPath}
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2);
if (args.join(' ') === 'login status') process.exit(0);
if (args[args.indexOf('--model') + 1] !== 'picked') process.exit(3);
const prompt = readFileSync(0, 'utf8');
const request = JSON.parse(prompt.split('\\n').at(-1));
if (!prompt.includes('"language":"follow-chat"') || !prompt.includes('"preset":"Adam"')) process.exit(4);
let reply = 'Đã viết ' + request.request;
if (request.request === 'theo kịch bản trên') {
  const story = request.history.at(-1);
  if (!existsSync('make-video/SKILL.md') || !existsSync('make-video/assets/default-profile.json') ||
      story?.user !== 'phim mưa, làm bằng tiếng Anh' || story.assistant !== 'Đã viết ' + story.user) process.exit(2);
  if (!prompt.includes('make-video/references/contracts/telegram-render.md') ||
      !prompt.includes('--voice Adam') || !prompt.includes('narration.wav')) process.exit(5);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=240:r=48000:d=1.5','narration.wav']);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=80x64:d=1.5','-i','narration.wav',
    '-f','lavfi','-i','sine=frequency=997:r=48000:d=1.5','-filter_complex','[1:a][2:a]amix=weights=1 0.1',
    '-c:v','libx264','-c:a','aac','final.mp4']);
  reply = 'Đã dựng xong';
}
writeFileSync(args[args.indexOf('-o') + 1], reply);
`, { mode: 0o700 });
  return configFromEnv({ ...env, CODEX_BIN: bin, BOT_DATA_DIR: root });
}

const posix = { skip: process.platform === 'win32', timeout: 15000 };
const me = { id: 12345, username: 'test_bot', is_bot: true };
test('preflight does not remove an existing webhook', posix, async t => {
  const config = await setup(t);
  const api = { getMe: async () => me, getWebhookInfo: async () => ({ url: 'https://example.com' }) };
  await assert.rejects(preflight(config, api, AbortSignal.timeout(4000)), /webhook/);
});

test('polling through a CLI process and back to Telegram, including a real MP4', posix, async t => {
  const codecs = spawnSync('ffmpeg', ['-encoders']).stdout?.toString();
  const fd = bin => spawnSync(bin, ['-protocols']).stdout?.toString().match(/^\s*fd\s*$/m);
  if (!codecs?.includes('libx264 ') || !codecs.includes(' aac ') || !fd('ffmpeg') || !fd('ffprobe')) {
    return t.skip('Needs FFmpeg with libx264, AAC and fd support');
  }
  const config = await setup(t);
  config.video = true;
  config.models = ['first', 'picked'];
  const control = new AbortController();
  const { signal } = control;
  const offsets = [], sent = [], registrations = [];
  let video, keyboard;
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
      if (offsets.length === 1) return result([update(8, '/model'), update(9, '/model picked'),
        update(10, '/story phim mưa, làm bằng tiếng Anh'), update(11, '/video theo kịch bản trên')]);
      if (offsets.length === 2) return result([update(11, '/video theo kịch bản trên')]);
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error())));
    }
    if (url.endsWith('/sendVideo')) {
      const file = init.body.get('video');
      video = [init.body.get('chat_id'), file.type, Buffer.from(await file.arrayBuffer()).toString('ascii', 4, 8)];
    } else if (url.endsWith('/sendMessage')) {
      const { chat_id, text, reply_markup } = JSON.parse(init.body);
      if (reply_markup?.keyboard) keyboard = reply_markup.keyboard;
      sent.push([chat_id, text]);
      if (text === 'Đã dựng xong') setTimeout(() => control.abort(), 40);
    }
    return result({ message_id: 10 });
  } });
  const username = await preflight(config, api, signal);
  const timer = setTimeout(() => control.abort(), 11000);
  try { await listen({ config, api, username, signal }); }
  finally { clearTimeout(timer); }
  assert.deepEqual(offsets, [0, 12, 12]);
  assert.equal(registrations.length, 1);
  assert.deepEqual(registrations[0].scope, { type: 'chat', chat_id: 9876 });
  assert.deepEqual(registrations[0].commands.map(c => c.command),
    ['story', 'video', 'model', 'status', 'cancel', 'new', 'help', 'start']);
  assert.deepEqual(keyboard.flat().map(b => b.text), ['/model first', '/model picked', '/model default']);
  assert.equal(sent.length, 5);
  assert.match(sent[1][1], /picked/);
  sent.splice(0, 2);
  assert.deepEqual(sent[0], [9876, 'Đã viết phim mưa, làm bằng tiếng Anh']);
  assert.match(sent[1][1], /^Đang dựng film-/);
  assert.deepEqual(sent[2], [9876, 'Đã dựng xong']);
  assert.deepEqual(video, ['9876', 'video/mp4', 'ftyp']);
  const state = JSON.parse(await readFile(join(config.dataDir, 'session.json'), 'utf8'));
  assert.equal(state.offset, 12);
  assert.equal(state.history.length, 2);
  assert.equal(state.current, null);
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
