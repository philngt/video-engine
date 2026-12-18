import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chatActivity } from './activity.mjs';
import { jobId, jobQueues } from './jobs.mjs';
import { runAgent } from './agent.mjs';
import { produceVideo } from './production.mjs';
import { MAX_IMAGE_BYTES, splitMessage, validFileId } from './telegram.mjs';
import { prepareImage } from './image.mjs';
import { helpText, syncMenu } from './commands.mjs';
import { modelLabel, modelPicker } from './picker.mjs';
import { qualityFromEnv, videoProfile } from './profile.mjs';
import { checkVoice, voicePaths } from './voice.mjs';

const imageHint = 'Gửi 1 ảnh JPEG, PNG hoặc WebP tối đa 10 MB kèm chú thích /video và đề bài.';

function fromOwner(message, owner) {
  return message?.chat?.type === 'private' && message.chat.id === owner &&
    message.from?.id === owner && message.from.is_bot === false &&
    !message.via_bot && !message.forward_origin && !message.business_connection_id;
}

function imageId(message) {
  // Telegram's photo array contains sizes of one photo, not a group of photos.
  let file;
  if (Array.isArray(message.photo)) {
    const area = p => p?.width * p?.height || 0;
    file = message.photo.reduce((best, p) => area(p) >= area(best) ? p : best, null);
  } else if (['image/jpeg', 'image/png', 'image/webp'].includes(message.document?.mime_type)) {
    file = message.document;
  }
  if (!validFileId(file?.file_id)) return;
  if (file.file_size !== undefined && (!Number.isSafeInteger(file.file_size) ||
      file.file_size <= 0 || file.file_size > MAX_IMAGE_BYTES)) return;
  return file.file_id;
}

function hasMedia(message) {
  return message?.photo || message?.document || message?.sticker || message?.animation ||
    message?.video || message?.audio || message?.voice || message?.video_note;
}

function parseMessage(message, owner, username, brief) {
  if (!fromOwner(message, owner)) return;
  const reply = message.reply_to_message;
  const attached = hasMedia(message);
  const body = attached ? message.caption : message.text;
  const input = typeof body === 'string' ? body.trim() : '';
  const match = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(input);
  if (match?.[2] && match[2].toLowerCase() !== username.toLowerCase()) return;
  if (message.media_group_id) return { hint: 'Chưa hỗ trợ album. ' + imageHint, group: message.media_group_id };
  let command = input ? 'chat' : 'help';
  if (input.startsWith('/')) command = match?.[1].toLowerCase() || 'help';
  else if (brief && reply?.message_id === brief.id && ['story', 'video'].includes(brief.mode)) {
    command = brief.mode;
  }
  const text = match ? match[3]?.trim() || '' : input;
  // Captions must never act as administrative commands, even in a forced reply.
  if (attached && command !== 'video') {
    return { hint: 'Để dựng phim, trả lời ảnh bằng /video kèm đề bài hoặc gửi ảnh có chú thích /video.' };
  }
  if (command === 'video' && (attached || hasMedia(reply))) {
    const source = attached ? message : reply;
    const fileId = fromOwner(source, owner) && imageId(source);
    if (!fileId) return { hint: 'Cần ảnh do bạn gửi trực tiếp. ' + imageHint };
    return { command, text, fileId };
  }
  return { command, text };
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
  const albums = new Set();
  let menuReady = false;
  let retryAt = 0;
  const activity = chatActivity(api, owner, signal);
  const jobs = jobQueues({ config, state, signal, perform, activity, fatal, permitted: picker.permitted });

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
      activity.messageSent();
    }
  }

  async function notice(text, cancel = signal) {
    try { await say(text, cancel); }
    catch { if (!cancel.aborted) log('Không gửi được thông báo Telegram.'); }
  }

  async function perform(task, cancel, onStage) {
    const video = task.mode === 'video';
    const hasImage = video && Object.hasOwn(task, 'fileId');
    const model = task.model ?? picker.active();
    const tag = '#' + task.id;
    const failure = message => {
      if (signal.aborted || cancel.aborted) return;
      activity.set(task.id, null);
      const hint = task.delivered ? 'Phim đã gửi.' : 'Dùng /retry ' + task.id + ' để thử lại.';
      return notice(tag + ' · ' + message + ' ' + hint, AbortSignal.any([signal, cancel]));
    };
    if (task.missingStory) return failure('Chưa có kịch bản. Hãy viết lại bằng /story trước.');
    if ((model || config.models?.length) && !picker.permitted(model)) return failure('Model của tác vụ đã bị gỡ. Chọn lại bằng /model.');
    if (video && !config.video) return failure(unavailable);
    const quality = config.quality ?? qualityFromEnv();
    const deadline = AbortSignal.timeout(video ? quality.timeoutMinutes * 60_000 : 180_000);
    const request = AbortSignal.any([signal, cancel, deadline]);
    let dir, folder;
    let stage = 'agent';
    try {
      dir = await mkdtemp(join(dataDir, video ? 'film-' : 'chat-'));
      folder = dir.slice(dataDir.length + 1);
      request.throwIfAborted();
      if (video) {
        task.folder = folder;
        await notice('Đang dựng ' + folder + ' · ' + tag + '. Xem /queue hoặc hủy bằng /cancel ' + task.id + '.', request);
      }
      request.throwIfAborted();
      if (hasImage) {
        stage = 'image';
        onStage('xử lý ảnh');
        const bytes = await api.downloadImage(task.fileId, request);
        request.throwIfAborted();
        await prepareImage(dir, bytes, request);
        request.throwIfAborted();
        stage = 'agent';
      }
      const job = {
        bin, model, voiceDir: config.voiceDir, jobDir: dir, mode: task.mode, text: task.text,
        hasImage, history: task.context, signal: request,
      };
      const { answer, clip } = video ? await produceVideo(job, {
        agent, quality, reviewModel: config.reviewModel, onStage, progress: text => notice(tag + ' · ' + text, request),
      }) : { answer: await agent(job) };
      request.throwIfAborted();
      const reply = answer.length > 12000 ? answer.slice(0, 11990) + '…' : answer;
      if (video) {
        stage = 'video';
        if (hasImage && reply === 'IMAGE_UNSUPPORTED') {
          return failure('Chưa đọc được nội dung ảnh. Gửi lại ảnh rõ hơn hoặc chọn /model có hỗ trợ hình ảnh.');
        }
        if (reply === 'VOICE_UNAVAILABLE') {
          // Distinguish a missing installation from a failure inside the agent.
          const paths = voicePaths(config.voiceDir);
          try {
            await checkVoice(paths, { signal: request });
          } catch (error) {
            request.throwIfAborted();
            const reason = error.cause ? error.message : 'Không chạy được phép thử ngoại tuyến.';
            log('VieNeu-TTS ' + reason);
            return failure('Không tạo được lời bằng VieNeu-TTS. ' + reason + ' Trong thư mục server, chạy npm run setup:voice bằng tài khoản chạy bot.');
          }
          return failure(videoProfile().voice.preset + ' đọc được trên máy chủ nhưng tác vụ ' + folder +
            ' chưa thu được lời. Chạy npm run check:voice -- --sandbox trong thư mục server để kiểm tra quyền của Codex.');
        }
        if (reply === 'VOICE_UNSUPPORTED') {
          return failure('Giọng hoặc ngôn ngữ bạn chọn chưa được hỗ trợ trên máy chủ. Chọn giọng phù hợp hoặc cài thêm bộ đọc cho ngôn ngữ đó.');
        }
        if (!clip) throw new Error('No reviewed film');
        stage = 'upload';
        onStage('gửi video', 'upload_video');
        await send(() => api.sendVideo(owner, clip, request, 'Video ' + tag), request);
        task.delivered = true;
        request.throwIfAborted();
      }
      stage = 'reply';
      onStage('gửi phản hồi', null);
      await say(reply, request);
      request.throwIfAborted();
      return reply;
    } catch (error) {
      if (signal.aborted || cancel.aborted) return;
      log('Tác vụ gặp lỗi ở bước ' + stage + '.');
      if (deadline.aborted) return failure('Đã hết thời gian. Hãy thử lại với yêu cầu ngắn hơn.');
      if (stage === 'image') return failure('Không tải hoặc xử lý được ảnh. ' + imageHint);
      if (stage === 'video' || (video && String(error.code).startsWith('VIDEO_'))) {
        const why = error.code === 'VIDEO_TOO_LARGE' ? 'Video vượt giới hạn 50 MB.' :
          error.code === 'VIDEO_NARRATION' ? 'Chưa xác nhận được lời đọc. Kiểm tra narration.wav, tiếng trong MP4 và FFmpeg.' :
          error.code === 'VIDEO_REVIEW' ? 'Chưa duyệt được hình. Kiểm tra model hỗ trợ ảnh qua /model hoặc VIDEO_REVIEW_MODEL.' :
          error.code === 'VIDEO_ALIGNMENT' ? 'Chưa đối chiếu được nội dung. Kiểm tra model dựng có hỗ trợ đầu ra JSON.' :
          error.code === 'VIDEO_SCRIPT' ? 'Thiếu lời đọc trong lines.txt hoặc tệp không hợp lệ. Kiểm tra UTF-8 và giới hạn 32 KiB.' :
          error.code === 'VIDEO_QUALITY' ? 'Hình hoặc nội dung chưa đạt sau các lượt kiểm tra. Xem qa-*.json và ảnh trích trên máy chủ.' :
          error.code === 'VIDEO_PLAN' ? 'Thiếu hồ sơ film.md để kiểm tra và dựng lại MP4.' :
          'Chưa có MP4 H.264 hợp lệ. Kiểm tra FFprobe và môi trường dựng phim.';
        return failure(why + ' Thư mục trên máy chủ là ' + folder + '.');
      }
      if (stage === 'upload' || stage === 'reply') {
        return failure('Chưa xác nhận gửi đủ kết quả.' + (video ? ' Kiểm tra ' + folder + '.' : ''));
      }
      return failure('Codex chưa trả lời được. Hãy kiểm tra đăng nhập, model và kết nối trên máy chủ.' +
        (hasImage ? ' Dùng /model để chọn model hỗ trợ hình ảnh.' : ''));
    } finally {
      if (hasImage && dir) await rm(join(dir, 'reference.png'), { force: true })
        .catch(() => log('Chưa xóa được ảnh tham chiếu của ' + folder + '.'));
      if (!video && dir) await rm(dir, { recursive: true, force: true });
    }
  }

  async function start() {
    await registerMenu();
    const recovery = jobs.recover();
    if (recovery) await notice(recovery);
    jobs.schedule();
  }

  async function accept(update) {
    const id = update.update_id;
    if (!Number.isSafeInteger(id) || id < data.offset) return;
    const msg = parseMessage(update.message, owner, username, data.brief);
    let feedback, markup, askMode;
    if (msg?.hint) {
      if (!albums.has(msg.group)) feedback = msg.hint;
      if (msg.group) {
        albums.add(msg.group);
        if (albums.size > 32) albums.delete(albums.values().next().value);
      }
    } else if (msg) {
      const { command, text, fileId } = msg;
      if (command === 'start' || (!menuReady && !['cancel', 'new', 'status'].includes(command))) {
        await registerMenu();
      }
      if (command === 'queue') {
        feedback = jobs.listing();
      } else if (command === 'retry' || (command === 'cancel' && text)) {
        const target = jobId(text);
        if (!target) feedback = 'Dùng /' + command + ' <mã>. Xem mã trong /queue.';
        else if (command === 'retry') feedback = jobs.retry(target);
        else feedback = jobs.cancel(target) ? 'Đã hủy #' + target + '.' : 'Không tìm thấy việc đang chạy hoặc đang chờ #' + target + '.';
      } else if (command === 'new' || command === 'cancel') {
        jobs.cancel(undefined, command === 'new');
        delete data.brief;
        markup = { remove_keyboard: true };
        feedback = command === 'new' ? 'Đã mở hội thoại mới.' : 'Đã hủy các tác vụ.';
      } else if (command === 'model') {
        ({ text: feedback, markup } = await picker.choose(text));
      } else if (command === 'start' || command === 'help') {
        feedback = helpText(config.video);
        if (!menuReady) feedback += '\nChưa nạp được menu. Bạn vẫn có thể gõ lệnh trực tiếp.';
      } else if (command === 'status') {
        feedback = jobs.status();
        feedback += '\nYêu cầu mới dùng ' + modelLabel(picker.active()) + '.';
        if (config.video) {
          feedback += '\nPhim mặc định dùng giọng ' + videoProfile().voice.preset + ' và ngôn ngữ bạn đang chat.';
          feedback += '\nHoạt hình ' + videoProfile().visual.style + ', cà khịa nhẹ nếu phù hợp.';
          feedback += '\nDuyệt hình bằng ' + (config.reviewModel || 'model dựng phim trong phiên riêng') + '.';
        }
      } else if (command === 'video' && !config.video) {
        feedback = unavailable;
      } else if ((command === 'story' || command === 'video') && !text && !fileId) {
        delete data.brief;
        askMode = command;
        feedback = command === 'story' ? 'Bạn muốn viết kịch bản về chủ đề gì?' : 'Bạn muốn dựng phim gì?';
        feedback += command === 'video' ? ' Trả lời trực tiếp bằng đề bài hoặc 1 ảnh kèm chú thích tùy chọn.' :
          ' Trả lời trực tiếp tin nhắn này bằng đề bài.';
        markup = { force_reply: true, input_field_placeholder: 'Nhập đề bài…' };
      } else if (!Object.hasOwn(labels, command) || (!text && !fileId) || text.length > 4096) {
        feedback = helpText(config.video);
      } else {
        if (command !== 'chat') delete data.brief;
        const task = { mode: command, text, model: picker.active() };
        if (fileId) task.fileId = fileId;
        feedback = jobs.enqueue(task);
      }
    }
    data.offset = id + 1;
    data.updatedAt = Date.now();
    save();
    jobs.schedule();
    if (!feedback) return;
    if (!markup) return notice(feedback);
    let sent;
    try {
      sent = await send(() => api.sendMessage(owner, feedback, signal, markup), signal);
    } catch {
      if (!signal.aborted) log('Không gửi được tùy chọn Telegram.');
      return;
    }
    activity.messageSent();
    if (askMode && Number.isSafeInteger(sent?.message_id)) {
      data.brief = { mode: askMode, id: sent.message_id };
      save();
    }
  }

  return { start, accept, idle: jobs.idle };
}
