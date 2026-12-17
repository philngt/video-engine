import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runAgent } from './agent.mjs';
import { verifyVideo } from './artifact.mjs';
import { splitMessage } from './telegram.mjs';

const help = [
  'Nhắn trực tiếp để trò chuyện với Codex.',
  '/story <đề bài> — viết kịch bản theo Video Engine',
  '/video <đề bài> — dựng MP4 nếu chủ máy đã bật',
  '/status — xem việc đang chạy',
  '/cancel — dừng và bỏ các việc đang chờ',
  '/new — dừng việc và xóa ngữ cảnh hội thoại',
].join('\n');

function parseMessage(message, owner, username) {
  if (message?.chat?.type !== 'private' || message.chat.id !== owner ||
      message.from?.id !== owner || message.from.is_bot !== false ||
      message.via_bot || message.forward_origin || message.business_connection_id) return;
  const body = message.text?.trim();
  if (!body) return { command: 'help' };
  if (!body.startsWith('/')) return { command: 'chat', text: body };
  const match = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(body);
  if (!match) return { command: 'help' };
  if (match[2] && match[2].toLowerCase() !== username.toLowerCase()) return;
  return { command: match[1].toLowerCase(), text: match[3]?.trim() };
}

async function send(operation, signal) {
  signal.throwIfAborted();
  try {
    return await operation();
  } catch (error) {
    // Only a confirmed rate-limit rejection is safe to repeat.
    if (error.status !== 429 || !error.retryAfter || error.retryAfter > 60) throw error;
    await sleep(error.retryAfter * 1000, undefined, { signal });
    return operation();
  }
}

const unavailable = 'Dựng phim đang tắt. Bạn vẫn có thể dùng /story để soạn kịch bản.';
const labels = { chat: 'trả lời', story: 'viết kịch bản', video: 'dựng phim' };

export function createBot({ config, api, username, state, signal, agent = runAgent,
  log = console.warn, fatal }) {
  const { owner, bin, model, dataDir } = config;
  const { data, save } = state;
  let worker;
  let current;

  async function say(text, cancel = signal) {
    for (const part of splitMessage(text)) {
      await send(() => api.sendMessage(owner, part, cancel), cancel);
    }
  }

  async function notice(text, cancel = signal) {
    try { await say(text, cancel); }
    catch { if (!cancel.aborted) log('Không gửi được thông báo Telegram.'); }
  }

  async function perform(task, cancel) {
    const video = task.mode === 'video';
    if (video && !config.video) return notice(unavailable);
    const deadline = AbortSignal.timeout(video ? 40 * 60_000 : 180_000);
    const request = AbortSignal.any([signal, cancel, deadline]);
    const dir = await mkdtemp(join(dataDir, video ? 'film-' : 'chat-'));
    const jobId = dir.slice(dataDir.length + 1);
    let stage = 'agent';
    try {
      if (video) await notice('Đang dựng ' + jobId + '. Dùng /status hoặc /cancel.', request);
      request.throwIfAborted();
      const answer = await agent({
        bin, model, jobDir: dir, mode: task.mode, text: task.text,
        history: data.history, signal: request,
      });
      request.throwIfAborted();
      const reply = answer.length > 12000 ? answer.slice(0, 11990) + '…' : answer;
      if (video) {
        stage = 'video';
        const clip = await verifyVideo(dir, request);
        stage = 'upload';
        await send(() => api.sendVideo(owner, clip, request), request);
      }
      stage = 'reply';
      await say(reply, request);
      request.throwIfAborted();
      data.history = [...data.history, { user: task.text, assistant: reply }].slice(-6);
    } catch (error) {
      if (signal.aborted || cancel.aborted) return;
      log('Tác vụ gặp lỗi ở bước ' + stage + '.');
      if (deadline.aborted) return notice('Đã hết thời gian. Hãy thử lại với yêu cầu ngắn hơn.');
      if (stage === 'video') {
        const why = error.code === 'VIDEO_TOO_LARGE' ? 'Video vượt giới hạn 50 MB.' :
          'Chưa có MP4 H.264 hợp lệ. Kiểm tra FFprobe và môi trường dựng phim.';
        return notice(why + ' Thư mục trên máy chủ là ' + jobId + '.');
      }
      if (stage === 'upload' || stage === 'reply') {
        return notice('Chưa xác nhận gửi đủ kết quả.' + (video ? ' Kiểm tra ' + jobId + '.' : ''));
      }
      return notice('Codex chưa trả lời được. Hãy kiểm tra đăng nhập, model và kết nối trên máy chủ.');
    } finally {
      if (!video) await rm(dir, { recursive: true, force: true });
    }
  }

  async function drain() {
    while (!signal.aborted && data.queue.length) {
      const task = data.queue.shift();
      data.current = task.mode;
      current = new AbortController();
      save();
      await perform(task, current.signal);
      current = null;
      if (signal.aborted) return;
      data.current = null;
      save();
    }
  }

  function schedule() {
    if (worker || signal.aborted || !data.queue.length) return;
    worker = drain().then(() => {
      worker = null;
      schedule();
    }, error => {
      worker = null;
      fatal(error);
    });
  }

  async function start() {
    if (data.current) {
      data.current = null;
      save();
      await notice('Tác vụ trước bị gián đoạn khi server dừng. Gửi lại nếu vẫn cần.');
    }
    schedule();
  }

  async function accept(update) {
    const id = update.update_id;
    if (!Number.isSafeInteger(id) || id < data.offset) return;
    data.offset = id + 1;
    data.updatedAt = Date.now();
    const msg = parseMessage(update.message, owner, username);
    let feedback;
    if (msg) {
      const { command, text } = msg;
      if (command === 'new' || command === 'cancel') {
        current?.abort();
        data.queue = [];
        data.current = null;
        if (command === 'new') data.history = [];
        feedback = command === 'new' ? 'Đã mở hội thoại mới.' : 'Đã hủy các tác vụ.';
      } else if (command === 'status') {
        const status = data.current ? 'Đang ' + labels[data.current] + '.' : 'Đang rảnh.';
        feedback = status + ' Đang chờ ' + data.queue.length + ' yêu cầu. Dựng phim ' +
          (config.video ? 'đã bật.' : 'đang tắt.');
      } else if (command === 'video' && !config.video) {
        feedback = unavailable;
      } else if (!Object.hasOwn(labels, command) || !text || text.length > 4096) {
        feedback = help;
      } else if (data.queue.length >= 4) {
        feedback = 'Hàng chờ đã đầy. Dùng /status hoặc /cancel.';
      } else {
        data.queue.push({ mode: command, text });
      }
    }
    save();
    schedule();
    if (feedback) await notice(feedback);
  }

  return { start, accept, async idle() { while (worker) await worker; } };
}
