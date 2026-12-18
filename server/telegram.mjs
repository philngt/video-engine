const TEXT_LIMIT = 3800;
export const MAX_IMAGE_BYTES = 10_000_000;
const graphemes = new Intl.Segmenter('vi', { granularity: 'grapheme' });

export function validFileId(fileId) {
  return typeof fileId === 'string' && /^[A-Za-z0-9_-]{1,1024}={0,2}$/.test(fileId);
}

export function splitMessage(text) {
  if (!text) return [];
  if (text.length <= TEXT_LIMIT) return [text];

  const parts = [];
  let part = '';
  let boundary = 0;
  function append(unit) {
    if (part.length + unit.length > TEXT_LIMIT) {
      // Prefer a recent word boundary, but leave room for the whole next grapheme.
      const cut = boundary >= TEXT_LIMIT / 2 && part.length - boundary + unit.length <= TEXT_LIMIT
        ? boundary : part.length;
      parts.push(part.slice(0, cut));
      part = part.slice(cut);
      boundary = 0;
    }
    part += unit;
    if (/^\s+$/u.test(unit)) boundary = part.length;
  }

  for (const { segment } of graphemes.segment(text)) {
    if (segment.length <= TEXT_LIMIT) append(segment);
    else for (const point of segment) append(point); // Pathological combining sequence.
  }
  if (part) parts.push(part);
  return parts;
}

// Neither fetch errors (which may include the bot URL), local paths nor response
// bodies belong in logs. Preserve only the information needed to decide on retries.
function failure(status = 0, retryAfter, name = 'TelegramError') {
  const error = new Error('Telegram request failed');
  error.name = name;
  error.status = status;
  if (Number.isSafeInteger(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter;
  return error;
}

function validResult(method, result) {
  if (['setMyCommands', 'deleteMyCommands', 'setChatMenuButton', 'sendChatAction'].includes(method)) return result === true;
  if (method === 'getUpdates' || method === 'getMyCommands') return Array.isArray(result);
  return result !== null && typeof result === 'object' && !Array.isArray(result);
}

export function createTelegram(token, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9:_-]+$/.test(token)) {
    throw new Error('Invalid Telegram token');
  }
  const base = `https://api.telegram.org/bot${token}/`;

  async function request(method, params, signal, timeoutMs = 15_000) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let status = 0;
    let retryAfter;
    try {
      cancel.throwIfAborted();
      const multipart = params instanceof FormData;
      const response = await fetchImpl(base + method, {
        method: 'POST',
        redirect: 'error',
        signal: cancel,
        headers: multipart ? undefined : { 'content-type': 'application/json' },
        body: multipart ? params : JSON.stringify(params),
      });
      status = response.ok ? 502 : response.status;
      retryAfter = Number(response.headers?.get?.('retry-after'));
      const data = await response.json();
      cancel.throwIfAborted();
      if (response.ok && data?.ok === true && validResult(method, data.result)) return data.result;
      if (Number.isInteger(data?.error_code)) status = data.error_code;
      retryAfter = data?.parameters?.retry_after ?? retryAfter;
    } catch {
      if (signal?.aborted) throw failure(0, undefined, 'AbortError');
      if (deadline.aborted) throw failure(0, undefined, 'TimeoutError');
    }
    throw failure(status, retryAfter);
  }

  // Resolve the temporary Telegram path only when the job starts. Never hand
  // the agent a URL, user filename, token, or an unbounded response body.
  async function downloadImage(fileId, signal) {
    if (!validFileId(fileId)) throw failure(400);
    const { file_path: path, file_size: size } = await request('getFile', { file_id: fileId }, signal);
    if (typeof path !== 'string' || path.length > 1024 ||
        !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(path)) throw failure(502);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 1)) throw failure(502);
    if (size > MAX_IMAGE_BYTES) throw failure(413);

    const deadline = AbortSignal.timeout(30_000);
    const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let status = 0;
    let response;
    try {
      cancel.throwIfAborted();
      response = await fetchImpl(`https://api.telegram.org/file/bot${token}/${path}`, {
        method: 'GET', redirect: 'error', signal: cancel,
      });
      status = response.ok ? 502 : response.status;
      if (response.status !== 200 || !response.body) throw failure();
      const length = response.headers.get('content-length');
      if (length !== null && !/^\d+$/.test(length)) throw failure();
      if (Number(length) > MAX_IMAGE_BYTES) throw failure(413);
      const bytes = Buffer.alloc(size ?? MAX_IMAGE_BYTES);
      let count = 0;
      for await (const chunk of response.body) {
        cancel.throwIfAborted();
        if (count + chunk.length > bytes.length) throw failure(413);
        bytes.set(chunk, count);
        count += chunk.length;
      }
      cancel.throwIfAborted();
      if (!count || (size !== undefined && count !== size) ||
          (length !== null && !response.headers.has('content-encoding') && count !== Number(length))) {
        throw failure();
      }
      return bytes.subarray(0, count);
    } catch (error) {
      response?.body?.cancel?.().catch(() => {});
      if (signal?.aborted) throw failure(0, undefined, 'AbortError');
      if (deadline.aborted) throw failure(0, undefined, 'TimeoutError');
      throw failure(error?.status === 413 ? 413 : status);
    }
  }

  return {
    downloadImage,
    getMe: signal => request('getMe', {}, signal),
    getWebhookInfo: signal => request('getWebhookInfo', {}, signal),
    setMyCommands: (chatId, commands, signal) => request('setMyCommands', {
      scope: { type: 'chat', chat_id: chatId }, commands,
    }, signal),
    deleteMyCommands: (chatId, signal) => request('deleteMyCommands', {
      scope: { type: 'chat', chat_id: chatId },
    }, signal),
    getMyCommands: (chatId, signal) => request('getMyCommands', {
      scope: { type: 'chat', chat_id: chatId },
    }, signal),
    setChatMenuButton: (chatId, signal) => request('setChatMenuButton', {
      chat_id: chatId, menu_button: { type: 'commands' },
    }, signal),
    getChatMenuButton: (chatId, signal) => request('getChatMenuButton', { chat_id: chatId }, signal),
    getUpdates: (offset, signal) => request('getUpdates', {
      offset, timeout: 25, allowed_updates: ['message'],
    }, signal, 40_000),
    async sendChatAction(chatId, action, signal) {
      if (action !== 'typing' && action !== 'upload_video') throw failure(400);
      return request('sendChatAction', { chat_id: chatId, action }, signal, 4_000);
    },
    sendMessage: (chatId, text, signal, replyMarkup) => request('sendMessage', {
      chat_id: chatId, text, link_preview_options: { is_disabled: true },
      reply_markup: replyMarkup,
    }, signal),
    async sendVideo(chatId, video, signal, caption) {
      if (signal?.aborted) throw failure(0, undefined, 'AbortError');
      if (!(video instanceof Blob) || video.type !== 'video/mp4') throw failure();
      if (!video.size || video.size > 50_000_000) throw failure(413);
      if (caption !== undefined && (typeof caption !== 'string' || caption.length > 1024)) throw failure(400);
      const form = new FormData();
      form.set('chat_id', String(chatId));
      form.set('video', video, 'video.mp4');
      if (caption) form.set('caption', caption);
      return request('sendVideo', form, signal, 180_000);
    },
  };
}
