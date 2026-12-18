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

test('sends transient typing and video upload actions without retries or message text', async () => {
  const calls = [];
  const api = bot(async (url, init) => {
    assert.ok(url.endsWith('/sendChatAction'));
    assert.equal(init.method, 'POST');
    calls.push(JSON.parse(init.body));
    return ok(calls.length <= 2);
  });
  assert.equal(await api.sendChatAction(7, 'typing'), true);
  assert.equal(await api.sendChatAction(7, 'upload_video'), true);
  assert.deepEqual(calls, [{ chat_id: 7, action: 'typing' }, { chat_id: 7, action: 'upload_video' }]);
  await assert.rejects(api.sendChatAction(7, 'sendMessage'), { status: 400 });
  await assert.rejects(api.sendChatAction(7, 'typing', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 2);
  await assert.rejects(api.sendChatAction(7, 'typing'), { status: 502 });
  assert.equal(calls.length, 3);
});

test('publishes and reads back commands and menu button for only the requested chat', async () => {
  const chatId = 4_500_000_123;
  const commands = [{ command: 'story', description: 'Viết kịch bản' }];
  const scope = { type: 'chat', chat_id: chatId };
  const calls = [];
  const replies = [true, true, commands, { type: 'commands' }, true, []];
  const api = bot(async (url, init) => {
    calls.push([url.split('/').at(-1), JSON.parse(init.body)]);
    return ok(replies.shift());
  });
  assert.equal(await api.setMyCommands(chatId, commands), true);
  assert.equal(await api.setChatMenuButton(chatId), true);
  assert.deepEqual(await api.getMyCommands(chatId), commands);
  assert.deepEqual(await api.getChatMenuButton(chatId), { type: 'commands' });
  assert.equal(await api.deleteMyCommands(chatId), true);
  assert.deepEqual(await api.getMyCommands(chatId), []);
  assert.deepEqual(calls, [
    ['setMyCommands', { scope, commands }],
    ['setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } }],
    ['getMyCommands', { scope }],
    ['getChatMenuButton', { chat_id: chatId }],
    ['deleteMyCommands', { scope }],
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
  assert.equal(call.body.has('caption'), false);
  const video = call.body.get('video');
  assert.equal(video.type, 'video/mp4');
  assert.equal(video.name, 'video.mp4');
  assert.equal(await video.text(), 'fake-video');
  await assert.rejects(api.sendVideo(17, new Blob([], { type: 'video/mp4' })), { status: 413 });
  await assert.rejects(api.sendVideo(17, '/tmp/final.mp4'), { status: 0 });
});

test('video uploads can identify a job using an optional plain text caption', async () => {
  const file = new Blob(['fake-video'], { type: 'video/mp4' });
  const uploads = [];
  const api = bot(async (_url, { body }) => {
    uploads.push(body);
    return ok({ message_id: 23 });
  });
  await api.sendVideo(17, file, undefined, 'Phim #12');
  assert.equal(uploads[0].get('caption'), 'Phim #12');
  assert.equal(uploads[0].has('parse_mode'), false);
  assert.equal(await uploads[0].get('video').text(), 'fake-video');
  for (const caption of ['a'.repeat(1025), {}, 42]) {
    await assert.rejects(api.sendVideo(17, file, undefined, caption), { status: 400 });
  }
  assert.equal(uploads.length, 1);
});

test('downloads the resolved Telegram file in order without exposing the token to redirects', async () => {
  const calls = [];
  const api = bot(async (url, init) => {
    calls.push({ url, ...init });
    if (init.method === 'POST') return ok({ file_path: 'photos/file_21.jpg', file_size: 4 });
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(Uint8Array.of(1, 2));
        stream.enqueue(Uint8Array.of(3, 4));
        stream.close();
      },
    }));
  });
  assert.deepEqual(await api.downloadImage('photo_A-0'), Buffer.from([1, 2, 3, 4]));
  assert.deepEqual(calls.map(c => [c.url, c.method, c.redirect]), [
    [`https://api.telegram.org/bot${token}/getFile`, 'POST', 'error'],
    [`https://api.telegram.org/file/bot${token}/photos/file_21.jpg`, 'GET', 'error'],
  ]);
  assert.deepEqual(JSON.parse(calls[0].body), { file_id: 'photo_A-0' });
  assert.equal(calls[1].body, undefined);
});

test('rejects malformed IDs and unsafe or oversized getFile results before downloading', async () => {
  let calls = 0;
  let info;
  const api = bot(async () => { calls++; return ok(info); });
  for (const id of [null, 2, {}, '', 'file/id', 'a\nb', 'https://example.com']) {
    await assert.rejects(api.downloadImage(id), { status: 400 });
  }
  assert.equal(calls, 0);
  const paths = [null, '', '/photos/x', '//example.com', 'a/../b', 'x\\y', '%2e%2e/file',
    'file.png#secret', 'photos/./test', 'https://example.com/foo', 'x?token=secret'];
  for (const path of paths) {
    info = { file_path: path };
    await assert.rejects(api.downloadImage('photo'), { status: 502 });
  }
  info = { file_path: 'documents/file_2.png', file_size: 10_000_001 };
  await assert.rejects(api.downloadImage('photo'), { status: 413 });
  assert.equal(calls, paths.length + 1);
});

test('checks declared and actual image sizes and stops reading on overflow', async () => {
  const api = (file, size) => bot(async (_, init) => init.method === 'POST'
    ? ok({ file_path: 'documents/photo.webp', file_size: size }) : file);
  for (const body of [new Response(''), new Response('ok', { headers: { 'content-length': '4' } }),
    new Response(null, { status: 204 }), new Response('partial', { status: 206 })]) {
    await assert.rejects(api(body).downloadImage('id'), { status: 502 });
  }
  await assert.rejects(api(new Response('x'), 4).downloadImage('id'), { status: 502 });
  const big = new Response('x', { headers: { 'content-length': '10000001' } });
  await assert.rejects(api(big).downloadImage('id'), { status: 413 });
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(10_000_000));
      controller.enqueue(Uint8Array.of(8));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(api(new Response(stream)).downloadImage('id'), { status: 413 });
  assert.equal(cancelled, true);
  assert.deepEqual(await api(new Response('abc')).downloadImage('id'), Buffer.from('abc'));
});

test('redacts image transport errors, timeouts and cancellation', async t => {
  const api = fn => bot(async (url, init) => init.method === 'POST'
    ? ok({ file_path: 'photos/file.jpg' }) : fn(url, init));
  const failure = api(url => { throw new Error(url); });
  await assert.rejects(failure.downloadImage('id'), { status: 0, message: 'Telegram request failed' });
  const controller = new AbortController();
  const aborted = api(() => {
    controller.abort(new Error(token));
    return new Response('private');
  });
  await assert.rejects(aborted.downloadImage('id', controller.signal), {
    name: 'AbortError', status: 0, message: 'Telegram request failed',
  });
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => ms === 30_000 ? AbortSignal.abort() : timeout(ms));
  await assert.rejects(failure.downloadImage('id'), { name: 'TimeoutError', status: 0 });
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
