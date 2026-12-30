import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chatActivity } from './activity.mjs';
import { conversation, telegramId } from './state.mjs';
import { createScheduler, jobId, jobQueues } from './jobs.mjs';
import { monitorJob } from './budget.mjs';
import { runAgent } from './agent.mjs';
import { prepareRenderers, produceVideo, ReplanRequired } from './production.mjs';
import { MAX_IMAGE_BYTES, splitMessage, validFileId } from './telegram.mjs';
import { prepareImage } from './image.mjs';
import { helpText, syncMenu } from './commands.mjs';
import { modelLabel, modelPicker } from './picker.mjs';
import { saveJSON } from './documentary/media.mjs';
import { strategyReport } from './strategy/index.mjs';
import { scopeBrief } from './strategy/job.mjs';
import { direct } from './director.mjs';
import { produceDocumentary } from './documentary/bot.mjs';
import { projectBrief, projectRecord, restoreProject } from './projects.mjs';
import { runtimeFromEnv } from './runtime.mjs';
import { chooseProfile, profileBrief, qualityFromEnv, videoProfile, visualSummary } from './profile.mjs';
import { checkVoice, voicePaths } from './voice.mjs';

const imageHint = 'Gửi 1 ảnh JPEG, PNG hoặc WebP tối đa 10 MB kèm chú thích /video và đề bài.';

function fromUser(message, chatId) {
  return Number.isSafeInteger(chatId) && chatId > 0 && message?.chat?.type === 'private' && message.chat.id === chatId &&
    message.from?.id === chatId && message.from.is_bot === false &&
    !message.via_bot && !message.sender_chat && !message.business_connection_id &&
    !message.forward_origin && !message.forward_date && !message.forward_from && !message.is_automatic_forward;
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

function parseMessage(message, chatId, username, brief, data) {
  if (!fromUser(message, chatId)) return;
  const reply = message.reply_to_message;
  const attached = hasMedia(message);
  const body = attached ? message.caption : message.text;
  const input = typeof body === 'string' ? body.trim() : '';
  const match = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(input);
  if (match?.[2] && match[2].toLowerCase() !== username.toLowerCase()) return;
  if (message.media_group_id) return { hint: 'Chưa hỗ trợ album. ' + imageHint, group: message.media_group_id };
  let command = input ? 'chat' : 'help';
  let replyProfile;
  if (input.startsWith('/')) command = match?.[1].toLowerCase() || 'help';
  else if (brief && reply?.message_id === brief.id && ['story', 'video', 'adduser', 'removeuser'].includes(brief.mode)) {
    command = brief.mode;
    replyProfile = brief.profile;
  }
  const text = match ? match[3]?.trim() || '' : input;
  // Captions must never act as administrative commands, even in a forced reply.
  if (attached && command !== 'video') {
    return { hint: 'Để dựng phim, trả lời ảnh bằng /video kèm đề bài hoặc gửi ảnh có chú thích /video.' };
  }
  if (command !== 'video' && command !== 'story') return { command, text };
  const documentary = command === 'video' && /^--documentary(?:\s|$)/i.test(text);
  const bodyText = documentary ? text.slice('--documentary'.length).trimStart() : text;
  const scoped = scopeBrief(bodyText);
  if (scoped.hint) return scoped;
  const project = command === 'video' ? projectBrief(scoped.text, data, reply) : { text:scoped.text };
  if (project.hint) return project;
  const inputBrief = profileBrief(project.text);
  if (inputBrief.hint) return inputBrief;
  if (Object.keys(scoped.scope).length && !inputBrief.text && !attached) return {hint:'Nhập đề bài sau mã chiến lược.'};
  const result = { command, ...scoped.scope, text: inputBrief.text, profile: inputBrief.profile ?? replyProfile };
  if (project.project) result.project = project.project;
  if (documentary || (project.project?.mode === 'video' && projectRecord(data, project.project.id)?.documentary)) {
    if (!result.text || (project.project?.mode === 'video' && !projectRecord(data, project.project.id)?.documentary)) {
      return { hint: 'Dùng /video --documentary kèm đề bài hoặc mã một phim dài.' };
    }
    result.documentary = true;
  }
  if (command === 'video' && (attached || (hasMedia(reply) && !(result.project && reply?.from?.is_bot)))) {
    const source = attached ? message : reply;
    const fileId = fromUser(source, chatId) && imageId(source);
    if (!fileId) return { hint: 'Cần ảnh do bạn gửi trực tiếp. ' + imageHint };
    result.fileId = fileId;
  }
  return result;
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

function createChat({ config, api, username, state, signal, chatId, scheduler, manage, agent = runAgent, discover,
  log = console.warn, fatal }) {
  const { bin, dataDir } = config;
  const admin = chatId === config.owner;
  const { data, save } = state;
  const picker = modelPicker(config, data, signal, discover);
  const albums = new Set();
  let menuReady = false;
  let retryAt = 0;
  const activity = chatActivity(api, chatId, signal);
  const jobs = jobQueues({ config, state, scheduler, signal, perform, activity, fatal, permitted: picker.permitted });

  async function registerMenu() {
    if (Date.now() < retryAt) return false;
    try {
      await syncMenu(api, config, AbortSignal.any([signal, AbortSignal.timeout(admin ? 12000 : 4000)]), chatId);
      menuReady = true;
    } catch (error) {
      menuReady = false;
      retryAt = Date.now() + (error.retryAfter || 0) * 1000;
      if (!signal.aborted) log('Chưa đồng bộ được menu. Nhắn /start trong cuộc trò chuyện đó để thử lại.');
    }
    return menuReady;
  }

  async function say(text, cancel = signal, ids) {
    for (const part of splitMessage(text)) {
      const sent = await send(() => api.sendMessage(chatId, part, cancel), cancel);
      if (Number.isSafeInteger(sent?.message_id)) ids?.push(sent.message_id);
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
    const failure = (message, diagnostic = message) => {
      if (signal.aborted || cancel.aborted) return;
      activity.set(task.id, null);
      if (video) {
        // Show only a short, server-authored reason on explicit /queue requests.
        task.failure = message;
        log('Video ' + tag + (task.folder ? ' · ' + task.folder : '') + ' · ' + diagnostic);
        return;
      }
      return notice(tag + ' · ' + message + ' Dùng /retry ' + task.id + ' để thử lại.', AbortSignal.any([signal, cancel]));
    };
    if (task.missingStory) return failure('Chưa có kịch bản. Hãy viết lại bằng /story trước.');
    if ((model || config.models?.length) && !picker.permitted(model)) return failure('Model của tác vụ đã bị gỡ. Chọn lại bằng /model.');
    if (video && !config.video) return failure(unavailable);
    const models = new Map([model, config.reviewModel].filter(Boolean).map(id => [id, picker.capabilities(id)]));
    if (hasImage && models.get(model)?.images === false) {
      return failure('Model đã chọn chỉ nhận văn bản. Dùng /model để chọn model đọc được ảnh rồi gửi lại yêu cầu.');
    }
    if (video && models.get(config.reviewModel || model)?.images === false) {
      return failure('Model duyệt chưa hỗ trợ ảnh.', 'Kiểm tra /model hoặc VIDEO_REVIEW_MODEL.');
    }
    const runtime = { ...runtimeFromEnv(), ...config.runtime, models };
    const quality = config.quality ?? qualityFromEnv();
    const deadline = AbortSignal.timeout(video ? quality.timeoutMinutes * 60_000 : task.mode === 'story' ? 360_000 : 180_000);
    const budget = video ? monitorJob(config,task,save) : null;
    const invoke = budget ? budget.agent(agent) : agent;
    const request = AbortSignal.any([signal, cancel, deadline, ...(budget ? [budget.signal] : [])]);
    let dir, folder, binding;
    let stage = 'agent';
    try {
      request.throwIfAborted();
      dir = await mkdtemp(join(dataDir, video ? 'film-' : 'chat-'));
      folder = dir.slice(dataDir.length + 1);
      request.throwIfAborted();
      if (video) {
        task.folder = folder;
        budget.attach(folder);
        // The selector resolves "auto" into a concrete profile. Only the
        // sender's original preference constrains subsequent directions.
        task.requestedProfile ??= task.profile;
      }
      if (video && task.editId && !task.documentary) {
        stage = 'restore';
        onStage('mở bản sao dự án #' + task.editId);
        await restoreProject(data, task.editId, dataDir, dir, request);
        request.throwIfAborted();
        stage = 'agent';
      }
      if (hasImage) {
        stage = 'image';
        onStage('xử lý ảnh');
        const bytes = await api.downloadImage(task.fileId, request);
        request.throwIfAborted();
        await prepareImage(dir, bytes, request);
        request.throwIfAborted();
        stage = 'agent';
      }
      if (video && task.recovery) {
        await writeFile(join(dir, 'qa-recovery.json'), JSON.stringify(task.recovery, null, 2) + '\n',
          { signal: request, flag: 'wx', mode: 0o600 });
      }
      const job = {
        bin, model, profile: task.profile, runtime, quality, voiceDir: config.voiceDir, voiceBackend: config.voiceBackend,
        jobDir: dir, mode: task.mode,
        text: task.text, hasImage, history: task.context, signal: request,
      };
      if (video) {
        job.renderers = await prepareRenderers(dir);
        request.throwIfAborted();
      }
      if (task.mode !== 'chat') {
        binding = await direct(job, task, invoke, onStage, log, {
          owner:admin,channelFile:config.channelFile,configFile:config.strategyFile,
          historyFile:config.channelHistory,series:config.strategySeries,
        });
        onStage(labels[task.mode]);
      }
      const planLimit = binding?.strategy.snapshot.groups.production.maxPlans;
      if (video && planLimit && task.usage.plans > planLimit) return failure('Đã hết số phương án theo chiến lược.');
      request.throwIfAborted();
      if (video) stage = 'render';
      const previous = task.documentary && (task.resumeFolder || projectRecord(data, task.editId)?.folder);
      const options = { agent:invoke, quality, reviewModel: config.reviewModel, onStage };
      const { answer, clip } = task.documentary ? await produceDocumentary(job, {
        ...options, ...binding, owner:admin, previous: /^film-[a-z0-9]{6}$/i.test(previous) ? join(dataDir, previous) : undefined,
        resume: !!task.resumeFolder,
      }) : video ? await produceVideo(job, options) : { answer: await agent(job) };
      request.throwIfAborted();
      if (video && clip && !task.documentary) {
        const ids = (job.direction.scenes ?? []).map((_,i) => String(i+1));
        await saveJSON(join(dir,'strategy.json'),strategyReport(binding.strategy,ids,{trialMode:'unconfirmed'}));
      }
      const reply = task.mode !== 'story' && answer.length > 12000 ? answer.slice(0, 11990) + '…' : answer;
      if (video) {
        stage = 'video';
        if (hasImage && reply === 'IMAGE_UNSUPPORTED') {
          return failure('Chưa đọc được nội dung ảnh. Gửi lại ảnh rõ hơn hoặc chọn /model có hỗ trợ hình ảnh.');
        }
        if (reply === 'VOICE_UNAVAILABLE') {
          // Distinguish a missing installation from a failure inside the agent.
          const paths = voicePaths(config.voiceDir, process.env, config.voiceBackend);
          try {
            await checkVoice(paths, { signal: request });
          } catch (error) {
            request.throwIfAborted();
            const reason = error.cause ? error.message : 'Không chạy được phép thử ngoại tuyến.';
            return failure('Giọng đọc chưa sẵn sàng.', 'VieNeu-TTS ' + reason + ' Chạy npm run setup:voice bằng tài khoản chạy bot.');
          }
          return failure('Chưa thu được lời đọc.', videoProfile().voice.preset +
            ' đọc được trên máy chủ. Chạy npm run check:voice -- --sandbox để kiểm tra quyền của Codex.');
        }
        if (reply === 'VOICE_UNSUPPORTED') {
          return failure('Giọng hoặc ngôn ngữ bạn chọn chưa được hỗ trợ.');
        }
        if (!clip) throw new Error('No reviewed film');
        await budget.beforeUpload();
        request.throwIfAborted();
        stage = 'upload';
        task.uploadStarted = true;
        onStage('gửi video', 'upload_video');
        const sent = await send(() => api.sendVideo(chatId, clip, request), request);
        if (Number.isSafeInteger(sent?.message_id)) task.messageIds = [sent.message_id];
        task.delivered = true;
        if (task.documentary) log('Bản gốc ' + tag + ' · ' + folder + '/release/master.mp4');
        onStage('đã gửi video', null);
        activity.messageSent();
        // Keep the render summary for follow-up edits, never send it as a second message.
        return reply;
      }
      stage = 'reply';
      onStage('gửi phản hồi', null);
      await say(reply, request, task.mode === 'chat' ? undefined : task.messageIds ??= []);
      request.throwIfAborted();
      return reply;
    } catch (error) {
      if (signal.aborted || cancel.aborted) return;
      if (budget?.signal.aborted && !task.uploadStarted) return failure(budget.signal.reason.message);
      if (stage === 'render' && !task.uploadStarted) {
        const round = task.usage.plans;
        const rejected = error instanceof ReplanRequired ? error.failure : deadline.aborted ? {
          code: 'VIDEO_TIMEOUT', phase: 'render',
          issues: ['Phương án vượt thời gian dựng. Giảm chi phí kết xuất, đo thử một cảnh khó trước khi dựng cả phim.'],
        } : undefined;
        if (rejected?.needsResearch) delete task.evidence;
        const maxPlans = binding?.strategy.snapshot.groups.production.maxPlans;
        if (rejected && round < (config.videoMaxPlans ?? 3) && (!maxPlans || round < maxPlans)) {
          if (task.documentary) {
            // Only the host-created outline and verified cuts can be resumed.
            // Reassess the script from scratch after a factual correction.
            if (rejected.needsResearch) delete task.resumeFolder;
            else task.resumeFolder = folder;
            return { replan: rejected };
          }
          // Discard only this attempt's private workspace. Never copy code,
          // links or pre-rendered outputs from a failed attempt into the next.
          try {
            await rm(dir, { recursive: true, force: true });
            dir = undefined;
          } catch {
            return failure('Không dọn được bản dựng cũ.');
          }
          log('Video ' + tag + ' · phương án ' + round + ' · ' + rejected.code + ' · đổi phương án.');
          return { replan: rejected };
        }
      }
      if (task.documentary) log('Phim dài ' + tag + ' · ' + folder + ' · ' + (error.code || stage));
      if (!video) log('Tác vụ gặp lỗi ở bước ' + stage + '.');
      if (stage === 'upload') return failure('Chưa xác nhận gửi phim. Kiểm tra chat trước khi thử lại.');
      if (deadline.aborted) return failure('Đã hết thời gian. Hãy thử lại với yêu cầu ngắn hơn.');
      if (stage === 'restore') return failure('Không mở được dự án gốc hoặc tệp quá lớn, thiếu hay không an toàn.');
      if (stage === 'image') return failure('Không tải hoặc xử lý được ảnh. ' + imageHint);
      if (error.code === 'VIDEO_STRATEGY') return failure('Cấu hình chiến lược không hợp lệ. Kiểm tra bằng npm run strategy.');
      if (stage === 'video' || (video && String(error.code).startsWith('VIDEO_'))) {
        const why = error.code === 'VIDEO_TOO_LARGE' ? 'Video vượt giới hạn 50 MB.' :
          error.code === 'VIDEO_NARRATION' ? 'Chưa xác nhận được lời đọc.' :
          error.code === 'VIDEO_REVIEW' ? 'Chưa duyệt được hình.' :
          error.code === 'VIDEO_ALIGNMENT' ? 'Chưa đối chiếu được nội dung.' :
          error.code === 'VIDEO_SPEECH' ? 'Bản đọc chưa khớp với kịch bản hoặc giọng đã chọn.' :
          error.code === 'VIDEO_SCRIPT' ? 'Thiếu lời đọc hoặc lời đọc không hợp lệ.' :
          error.code === 'VIDEO_QUALITY' ? 'Hình hoặc nội dung chưa đạt sau các lượt kiểm tra.' :
          error.code === 'VIDEO_CAST' ? 'Thiếu mô hình nhân vật hoặc tệp đã thay đổi sau khi duyệt.' :
          error.code === 'VIDEO_PLAN' ? 'Thiếu kế hoạch dựng phim.' :
          'Chưa có MP4 hợp lệ.';
        return failure(why, (error.code || 'VIDEO_FILE') + ' · ' + why);
      }
      if (stage === 'reply') return failure('Chưa xác nhận gửi đủ kết quả.');
      if (video) return failure('Chưa dựng được phim.');
      return failure('Codex chưa trả lời được. Hãy kiểm tra đăng nhập, model và kết nối trên máy chủ.');
    } finally {
      budget?.close();
      if (hasImage && dir) await rm(join(dir, 'reference.png'), { force: true })
        .catch(() => log('Chưa xóa được ảnh tham chiếu của ' + folder + '.'));
      if (!video && dir) await rm(dir, { recursive: true, force: true });
    }
  }

  async function recover() {
    const recovery = jobs.recover();
    if (recovery) await notice(recovery);
  }

  function stopVideo() {
    for (const task of [...data.running, ...data.queues.video]) {
      if (task.mode === 'video') jobs.cancel(task.id);
    }
    if (data.brief?.mode === 'video') delete data.brief;
  }

  function close() {
    jobs.cancel(undefined, true);
    jobs.detach();
  }

  async function accept(message, commit) {
    const msg = parseMessage(message, chatId, username, data.brief, data);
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
      if (command === 'id') {
        feedback = 'ID Telegram của bạn là ' + chatId + '.';
      } else if (['users', 'adduser', 'removeuser'].includes(command)) {
        if (!admin) {
          feedback = 'Chỉ chủ bot có quyền quản lý thành viên.';
        } else if (!text && command !== 'users') {
          delete data.brief;
          askMode = command;
          feedback = command === 'adduser'
            ? 'Nhờ người cần thêm nhắn /id cho bot. Trả lời tin này bằng ID để cấp quyền chat, hoặc ID video để cho phép cả dựng phim.'
            : 'Trả lời tin này bằng ID cần thu hồi. Bot sẽ hủy tác vụ và xóa phiên của người đó.';
          markup = { force_reply: true, input_field_placeholder: 'Nhập ID Telegram…' };
        } else {
          delete data.brief;
          return notice(await manage(command, text, commit));
        }
      } else if (command === 'queue') {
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
      } else if (command === 'profile') {
        ({ text: feedback, markup } = chooseProfile(data, text));
      } else if (command === 'start' || command === 'help') {
        feedback = helpText(config.video, admin, data.selectedProfile);
        if (!menuReady) feedback += '\nChưa nạp được menu. Bạn vẫn có thể gõ lệnh trực tiếp.';
      } else if (command === 'status') {
        feedback = jobs.status();
        feedback += '\nYêu cầu mới dùng ' + modelLabel(picker.active()) + '.';
        feedback += '\n' + visualSummary(data.selectedProfile);
        if (config.video) {
          feedback += '\nPhim mặc định dùng giọng ' + videoProfile().voice.preset + ' và ngôn ngữ bạn đang chat.';
          feedback += '\nDuyệt hình bằng ' + (config.reviewModel || 'model dựng phim trong phiên riêng') + '.';
        }
      } else if (command === 'video' && !config.video) {
        feedback = admin ? unavailable : 'Bạn chưa có quyền dựng phim hoặc máy chủ đang tắt tính năng này. Bạn vẫn có thể dùng /story.';
      } else if ((command === 'story' || command === 'video') && !text && !fileId) {
        delete data.brief;
        askMode = command;
        feedback = command === 'story' ? 'Bạn muốn viết kịch bản về chủ đề gì?' : 'Bạn muốn dựng phim gì?';
        if (msg.profile) feedback += ' Phong cách cho lần này là ' + msg.profile + '.';
        feedback += command === 'video' ? ' Trả lời trực tiếp bằng đề bài hoặc 1 ảnh kèm chú thích tùy chọn.' :
          ' Trả lời trực tiếp tin nhắn này bằng đề bài.';
        markup = { force_reply: true, input_field_placeholder: 'Nhập đề bài…' };
      } else if (!Object.hasOwn(labels, command) || (!text && !fileId) || text.length > 4096) {
        feedback = helpText(config.video, admin, data.selectedProfile);
      } else {
        if (command !== 'chat') delete data.brief;
        const task = { mode: command, text, model: picker.active(), profile: msg.profile ?? data.selectedProfile };
        for (const key of ['series','strategyVideo']) if (msg[key]) task[key] = msg[key];
        if (msg.documentary) task.documentary = true;
        if (msg.project) {
          task.project = msg.project;
          task.profileOverride = msg.profile !== undefined;
        }
        if (fileId) task.fileId = fileId;
        feedback = jobs.enqueue(task);
      }
    }
    commit();
    if (!feedback) return;
    if (!markup) return notice(feedback);
    let sent;
    try {
      sent = await send(() => api.sendMessage(chatId, feedback, signal, markup), signal);
    } catch {
      if (!signal.aborted) log('Không gửi được tùy chọn Telegram.');
      return;
    }
    activity.messageSent();
    if (askMode && Number.isSafeInteger(sent?.message_id)) {
      data.brief = { mode: askMode, id: sent.message_id };
      if (msg.profile) data.brief.profile = msg.profile;
      save();
    }
  }

  return { recover, registerMenu, accept, stopVideo, close };
}

// The owner keeps the original session. Each guest has independent state and
// cancellation, with just one polling offset and one scheduler for the bot.
export function createBot(options) {
  const { api, config, username, signal, state, log = console.warn } = options;
  const { data, save } = state;
  const scheduler = createScheduler(config);
  const chats = new Map();
  const idReplies = new Map();

  function mount(chatId, session) {
    const admin = chatId === config.owner;
    const controller = new AbortController();
    const settings = admin ? config : {
      ...config, get video() { return config.video && session.access === 'video'; },
    };
    const chat = createChat({ ...options, chatId, scheduler, config: settings,
      state: { data: session, save }, manage: admin ? manage : undefined,
      signal: AbortSignal.any([signal, controller.signal]) });
    chats.set(chatId, { ...chat, controller });
  }

  mount(config.owner, data);
  for (const [id, member] of Object.entries(data.members)) {
    if (Number(id) === config.owner) throw new Error('Owner cannot be a guest');
    mount(Number(id), member);
  }

  async function manage(command, text, commit) {
    function reply(message) {
      commit();
      return message;
    }
    if (command === 'users') {
      const entries = Object.entries(data.members);
      return reply(['Chủ bot · ' + config.owner, 'Thành viên (' + entries.length + ')',
        ...entries.map(([id, member]) => id + ' · ' + member.access),
        'chat gồm trò chuyện và viết kịch bản. video cho phép thêm dựng phim.'].join('\n'));
    }
    const [raw, access, extra] = text.split(/\s+/);
    const id = telegramId(raw);
    const remove = command === 'removeuser';
    if (!id || extra || (access && (remove || !['chat', 'video'].includes(access)))) {
      return reply('Dùng /' + command + ' <ID>' + (remove ? '' : ' [chat|video]') + '. Lấy ID số bằng /id.');
    }
    if (id === config.owner) return reply('Không thể thay đổi quyền của chủ bot.');
    const member = data.members[id];
    if (remove) {
      if (!member) return reply('ID ' + id + ' chưa có trong danh sách.');
      const chat = chats.get(id);
      chat.controller.abort();
      chat.close();
      chats.delete(id);
      delete data.members[id];
      commit();
      try {
        await api.deleteMyCommands(id, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
      } catch {
        if (!signal.aborted) log('Đã thu hồi quyền nhưng chưa xóa được menu Telegram.');
      }
      return 'Đã thu hồi quyền của ' + id + ', hủy tác vụ và xóa phiên của người này.';
    }
    const role = access ?? member?.access ?? 'chat';
    if (!member) {
      data.members[id] = { ...conversation(), access: role };
      mount(id, data.members[id]);
    } else if (role !== member.access) {
      member.access = role;
      if (role === 'chat') chats.get(id).stopVideo();
    }
    commit();
    const ready = await chats.get(id).registerMenu();
    return 'Quyền của ' + id + ' là ' + role + '.' +
      (role === 'video' && !config.video ? ' Dựng phim đang tắt trên máy chủ.' : '') +
      (ready ? '' : ' Nhờ người này nhắn /start để nạp lại menu.');
  }

  async function start() {
    await chats.get(config.owner).registerMenu();
    for (const chat of chats.values()) await chat.recover();
    scheduler.schedule();
  }

  async function replyId(chatId) {
    try {
      await api.sendMessage(chatId, 'ID Telegram của bạn là ' + chatId +
        '. Gửi ID này cho chủ bot để được cấp quyền.', AbortSignal.any([signal, AbortSignal.timeout(4000)]));
    } catch {
      if (!signal.aborted) log('Không gửi được ID Telegram.');
    }
  }

  async function accept(update) {
    const id = update.update_id;
    if (!Number.isSafeInteger(id) || id < data.offset) return;
    function commit() {
      data.offset = id + 1;
      data.updatedAt = Date.now();
      save();
      scheduler.schedule();
    }
    const message = update.message;
    const chatId = message?.chat?.id;
    if (!fromUser(message, chatId)) return commit();
    const chat = chats.get(chatId);
    if (chat) return chat.accept(message, commit);
    // ID discovery does not create a session or invoke an agent.
    const msg = parseMessage(message, chatId, username);
    commit();
    // Bound public requests and keep polling for /cancel and /removeuser.
    if (!['start', 'id'].includes(msg?.command) || idReplies.has(chatId) || idReplies.size >= 4) return;
    idReplies.set(chatId, replyId(chatId).finally(() => idReplies.delete(chatId)));
  }

  async function idle() {
    await Promise.all([scheduler.idle(), ...idReplies.values()]);
  }

  return { start, accept, idle };
}
