import assert from 'node:assert/strict';
import test from 'node:test';
import { createTelegram, splitMessage } from '../telegram.mjs';

const token = '123:fake-token';
const bot = fetchImpl => createTelegram(token, { fetchImpl });
const ok = result => Response.json({ ok: true, result });

test('polls only for messages and sends exactly one plain-text reply', async () => {
  const requests = [];
  const replies = [{ id: 123 }, { url: '' }, [{ update_id: 7 }], { message_id: 12 }];
  const api = bot(async (url, init) => {
    requests.push({ url, ...init });
    return ok(replies.shift());
  });
  assert.equal((await api.getMe()).id, 123);
  assert.equal((await api.getWebhookInfo()).url, '');
  assert.deepEqual(await api.getUpdates(7), [{ update_id: 7 }]);
  assert.equal((await api.sendMessage(55, '<b>*Chào*</b>')).message_id, 12);
  assert.deepEqual(requests.map(r => r.url),
    ['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage']
      .map(method => `https://api.telegram.org/bot${token}/${method}`));
  for (const req of requests) {
    assert.equal(req.method, 'POST');
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers['content-type'], 'application/json');
  }
  assert.deepEqual(JSON.parse(requests[2].body), { offset: 7, timeout: 25, allowed_updates: ['message'] });
  assert.deepEqual(JSON.parse(requests[3].body), {
    chat_id: 55, text: '<b>*Chào*</b>', link_preview_options: { is_disabled: true },
  });
});

test('can request a reply when the user selects a command without a brief', async () => {
  let body;
  const api = bot(async (_url, init) => {
    body = JSON.parse(init.body);
    return ok({ message_id: 15 });
  });
  const sent = await api.sendMessage(7, 'Gửi đề bài', undefined, { force_reply: true, input_field_placeholder: 'Nhập đề bài…' });
  assert.equal(sent.message_id, 15);
  assert.deepEqual(body.reply_markup, { force_reply: true, input_field_placeholder: 'Nhập đề bài…' });
});

test('publishes and reads back commands and menu button for only the requested chat', async () => {
  const chatId = 4_500_000_123;
  const commands = [{ command: 'story', description: 'Viết kịch bản' }];
  const scope = { type: 'chat', chat_id: chatId };
  const calls = [];
  const replies = [true, true, commands, { type: 'commands' }, []];
  const api = bot(async (url, init) => {
    calls.push([url.split('/').at(-1), JSON.parse(init.body)]);
    return ok(replies.shift());
  });
  assert.equal(await api.setMyCommands(chatId, commands), true);
  assert.equal(await api.setChatMenuButton(chatId), true);
  assert.deepEqual(await api.getMyCommands(chatId), commands);
  assert.deepEqual(await api.getChatMenuButton(chatId), { type: 'commands' });
  assert.deepEqual(await api.getMyCommands(chatId), []);
  assert.deepEqual(calls, [
    ['setMyCommands', { scope, commands }],
    ['setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } }],
    ['getMyCommands', { scope }],
    ['getChatMenuButton', { chat_id: chatId }],
    ['getMyCommands', { scope }],
  ]);
});

test('rejects unexpected result types and redacts menu registration errors', async () => {
  const replies = [false, {}, true, [], true, true];
  const api = bot(async () => ok(replies.shift()));
  await assert.rejects(api.setMyCommands(7, []), { status: 502 });
  await assert.rejects(api.setChatMenuButton(7), { status: 502 });
  await assert.rejects(api.getMyCommands(7), { status: 502 });
  await assert.rejects(api.getChatMenuButton(7), { status: 502 });
  await assert.rejects(api.getUpdates(0), { status: 502 });
  await assert.rejects(api.sendMessage(7, 'text'), { status: 502 });
  const denied = bot(async () => Response.json({ ok: false, error_code: 400, description: token }));
  await assert.rejects(denied.setMyCommands(7, []), { status: 400, message: 'Telegram request failed' });
  await assert.rejects(denied.setChatMenuButton(7, AbortSignal.abort()), { name: 'AbortError' });
});

test('splits Vietnamese text, emojis and long words without losing text', () => {
  assert.deepEqual(splitMessage(''), []);
  assert.deepEqual(splitMessage('x'.repeat(3800)), ['x'.repeat(3800)]);
  for (const unit of ['🤖', '👩🏽‍💻', 'e\u0302\u0301', '🇻🇳']) {
    const text = 'a'.repeat(3799) + unit + ' Con thuyền '.repeat(810);
    const pieces = splitMessage(text);
    assert.ok(pieces[1].startsWith(unit));
    assert.equal(pieces.join(''), text);
    assert.ok(pieces.every(part => part.length <= 3800 && part.isWellFormed()));
  }
  const pathological = 'e' + '\u0302'.repeat(8000);
  assert.deepEqual(splitMessage(pathological).map(s => s.length), [3800, 3800, 401]);
});

test('sends a checked MP4 snapshot as a multipart upload', async () => {
  const file = new Blob(['fake-video'], { type: 'video/mp4' });
  let call;
  const api = bot(async (url, init) => {
    call = { url, ...init };
    return ok({ message_id: 2 });
  });
  assert.equal((await api.sendVideo(17, file)).message_id, 2);
  assert.ok(call.url.endsWith('/sendVideo'));
  assert.ok(call.body instanceof FormData);
  assert.equal(call.headers, undefined);
  assert.equal(call.body.get('chat_id'), '17');
  const video = call.body.get('video');
  assert.equal(video.type, 'video/mp4');
  assert.equal(video.name, 'video.mp4');
  assert.equal(await video.text(), 'fake-video');
  await assert.rejects(api.sendVideo(17, new Blob([], { type: 'video/mp4' })), { status: 413 });
  await assert.rejects(api.sendVideo(17, '/tmp/final.mp4'), { status: 0 });
});

test('preserves the API status and retry delay while redacting errors', async () => {
  const sensitive = token + '/secret';
  const api = bot(async () => Response.json({
    ok: false, error_code: 429, parameters: { retry_after: 17 }, description: sensitive,
  }));
  await assert.rejects(api.sendMessage(8, sensitive), { status: 429, retryAfter: 17, message: 'Telegram request failed' });
  const proxy = bot(async () => new Response(sensitive, { status: 503, headers: { 'retry-after': '5' } }));
  await assert.rejects(proxy.getMe(), { status: 503, retryAfter: 5, message: 'Telegram request failed' });
  const offline = bot(async url => { throw new Error(url); });
  await assert.rejects(offline.getMe(), { status: 0, message: 'Telegram request failed' });
  await assert.rejects(bot(async () => ok({})).getUpdates(1), { status: 502 });
  await assert.rejects(bot(async () => new Response('<html>')).getMe(), { status: 502 });
});

test('cancels in-flight polling and enforces deadlines without exposing the abort reason', async t => {
  const controller = new AbortController();
  const api = bot(async (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const result = api.getUpdates(0, controller.signal);
  controller.abort(new Error(token));
  await assert.rejects(result, { name: 'AbortError', status: 0, message: 'Telegram request failed' });
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  await assert.rejects(api.getMe(), { name: 'TimeoutError', status: 0 });
});
