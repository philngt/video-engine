import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runAgent } from './agent.mjs';
import { verifyVideo } from './artifact.mjs';
import { splitMessage } from './telegram.mjs';
import { helpText, syncMenu } from './commands.mjs';
import { modelLabel, modelPicker } from './picker.mjs';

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

export function createBot({ config, api, username, state, signal, agent = runAgent, discover,
  log = console.warn, fatal }) {
  const { owner, bin, dataDir } = config;
  const { data, save } = state;
  const picker = modelPicker(config, data, signal, discover);
  let menuReady = false;
  let retryAt = 0;
  let worker;
  let current;

  async function registerMenu() {
    if (Date.now() < retryAt) return false;
    try {
      await syncMenu(api, config, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
      menuReady = true;
    } catch (error) {
      menuReady = false;
      retryAt = Date.now() + (error.retryAfter || 0) * 1000;
      if (!signal.aborted) log('Chưa đồng bộ được menu. Nhắn /start hoặc chạy npm run commands để thử lại.');
    }
    return menuReady;
  }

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
    const model = task.model ?? picker.active();
    if ((model || config.models?.length) && !picker.permitted(model)) return notice('Model của tác vụ đã bị gỡ. Chọn lại bằng /model.');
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
      data.currentModel = task.model ?? picker.active();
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
    await registerMenu();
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
    const msg = parseMessage(update.message, owner, username);
    let feedback, markup, askMode;
    if (msg) {
      let { command, text } = msg;
      if (command === 'chat' && data.brief && ['story', 'video'].includes(data.brief.mode) &&
          update.message.reply_to_message?.message_id === data.brief.id) {
        command = data.brief.mode;
        delete data.brief;
      }
      if (command === 'start' || (!menuReady && !['cancel', 'new', 'status'].includes(command))) {
        await registerMenu();
      }
      if (command === 'new' || command === 'cancel') {
        current?.abort();
        data.queue = [];
        delete data.brief;
        markup = { remove_keyboard: true };
        data.current = null;
        if (command === 'new') data.history = [];
        feedback = command === 'new' ? 'Đã mở hội thoại mới.' : 'Đã hủy các tác vụ.';
      } else if (command === 'model') {
        ({ text: feedback, markup } = await picker.choose(text));
      } else if (command === 'start' || command === 'help') {
        feedback = helpText(config.video);
        if (!menuReady) feedback += '\nChưa nạp được menu. Bạn vẫn có thể gõ lệnh trực tiếp.';
      } else if (command === 'status') {
        const status = data.current ? 'Đang ' + labels[data.current] + '.' : 'Đang rảnh.';
        feedback = status + ' Đang chờ ' + data.queue.length + ' yêu cầu. Dựng phim ' +
          (config.video ? 'đã bật.' : 'đang tắt.');
        if (data.current) feedback += '\nĐang dùng ' + modelLabel(data.currentModel) + '.';
        feedback += '\nYêu cầu mới dùng ' + modelLabel(picker.active()) + '.';
      } else if (command === 'video' && !config.video) {
        feedback = unavailable;
      } else if ((command === 'story' || command === 'video') && !text) {
        delete data.brief;
        askMode = command;
        feedback = command === 'story' ? 'Bạn muốn viết kịch bản về chủ đề gì?' : 'Bạn muốn dựng phim gì?';
        feedback += ' Trả lời trực tiếp tin nhắn này bằng đề bài.';
        markup = { force_reply: true, input_field_placeholder: 'Nhập đề bài…' };
      } else if (!Object.hasOwn(labels, command) || !text || text.length > 4096) {
        feedback = helpText(config.video);
      } else if (data.queue.length >= 4) {
        feedback = 'Hàng chờ đã đầy. Dùng /status hoặc /cancel.';
      } else {
        if (command !== 'chat') delete data.brief;
        data.queue.push({ mode: command, text, model: picker.active() });
      }
    }
    data.offset = id + 1;
    data.updatedAt = Date.now();
    save();
    schedule();
    if (!feedback) return;
    if (!markup) return notice(feedback);
    let sent;
    try {
      sent = await send(() => api.sendMessage(owner, feedback, signal, markup), signal);
    } catch {
      if (!signal.aborted) log('Không gửi được tùy chọn Telegram.');
      return;
    }
    if (askMode && Number.isSafeInteger(sent?.message_id)) {
      data.brief = { mode: askMode, id: sent.message_id };
      save();
    }
  }

  return { start, accept, async idle() { while (worker) await worker; } };
}
