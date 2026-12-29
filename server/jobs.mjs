import { linkStory } from './state.mjs';
import { modelLabel } from './picker.mjs';
import { profileId, profileMode } from './profile.mjs';
import { attachStory, pinProject, projectRecord, rememberProject } from './projects.mjs';

const lanes = ['chat', 'video'];
const laneOf = job => job.mode === 'video' ? 'video' : 'chat';
const titles = { chat: 'Chat', video: 'Video', story: 'Kịch bản' };
const states = { failed: 'lỗi', cancelled: 'đã hủy', interrupted: 'gián đoạn', done: 'xong' };
const label = { chat: 'trả lời', story: 'viết kịch bản', video: 'dựng phim' };
const order = (a, b) => (a.id ?? 0) - (b.id ?? 0);
const history = (data, id) => data.history.filter(turn => (turn.id ?? 0) < id)
  .map(({ user, assistant }) => ({ user, assistant }));
const retryable = job => job && job.status !== 'done' && !job.retriedAs && !job.delivered;

// Keep the original job and its pinned inputs. The renderer gets a clean
// workspace on the next turn, with a bounded history of what did not work.
function changePlan(task, rejection) {
  const { profile, style, brief, artDirection, camera, acting, characterDesign,
    narration, motion, format, referenceSummary, assets, cast } = task.direction;
  const strategy = { profile, style, brief, artDirection, camera, acting, characterDesign };
  if (task.direction.scenes?.length) {
    strategy.scenes = task.direction.scenes.map(({ mode, tools }) => ({ mode, tools }));
  }
  const round = (task.recovery?.round ?? 1) + 1;
  const constraints = task.recovery?.constraints ?? { narration, motion, format, referenceSummary, assets };
  // Retain the first nonempty cast, including jobs resumed from older queues.
  if (!constraints.cast?.length && cast?.length) constraints.cast = [...cast];
  task.recovery = {
    round,
    constraints,
    failures: [...(task.recovery?.failures ?? []), { ...rejection, strategy }].slice(-4),
  };
  task.profile = task.requestedProfile;
  for (const key of ['direction', 'profileFallback', 'folder', 'startedAt', 'stage']) delete task[key];
  // Slow down persistently failing jobs without holding a worker.
  if (round >= 4) task.readyAt = Date.now() + Math.min(300_000, 15_000 * 2 ** (round - 4));
}

export function jobId(value) {
  if (!/^#?[1-9]\d*$/.test(value)) return;
  const id = Number(value.replace('#', ''));
  if (Number.isSafeInteger(id)) return id;
}

function title(job) {
  const text = !job.status && job.text?.replace(/\s+/gu, ' ').trim();
  const brief = text ? Array.from(text).slice(0, 48).join('') + (Array.from(text).length > 48 ? '…' : '')
    : job.fileId ? 'Ảnh' : '';
  const style = job.mode === 'chat' ? '' : ' · ' + profileMode(job.profile) + (job.profileFallback ? ' (dự phòng)' : '');
  const plan = job.recovery && !job.status ? ' · phương án ' + job.recovery.round : '';
  return '#' + job.id + ' ' + titles[job.mode] + (brief ? ' · ' + brief : '') + style + plan;
}

// Every chat has its own IDs, queues and conversation, but all share the
// server's worker and backlog limits. Rotate independently in each lane.
export function createScheduler(config) {
  const slots = { chat: 1, video: config.videoWorkers ?? 1 };
  const limits = { chat: config.chatQueueLimit ?? 4, video: config.videoQueueLimit ?? 4 };
  const chats = [];
  const last = {};
  const workers = new Set();
  const busy = lane => [...workers].filter(entry => entry.lane === lane).length;
  let timer;

  function register(chat) {
    chats.push(chat);
    return function detach() {
      const index = chats.indexOf(chat);
      if (index < 0) return;
      chats.splice(index, 1);
      for (const lane of lanes) {
        if (last[lane] === chat) last[lane] = chats[index - 1];
      }
    };
  }

  function full(lane, task) {
    const waiting = chats.reduce((n, chat) => n + chat.queues[lane].length, 0);
    if (waiting < limits[lane]) return false;
    // A deferred replan may fill the backlog while a worker is idle.
    // Admit a ready film into that slot, keeping the overall capacity fixed.
    return lane !== 'video' || Boolean(task?.waitFor) || waiting + busy(lane) >= limits[lane] + slots[lane] ||
      !chats.some(chat => chat.queues.video.some(job => job.readyAt > Date.now()));
  }

  function next(lane, now) {
    const first = chats.indexOf(last[lane]) + 1;
    for (let i = 0; i < chats.length; i++) {
      const chat = chats[(first + i) % chats.length];
      if (chat.signal.aborted) continue;
      const index = chat.queues[lane].findIndex(job => !job.waitFor && !(job.readyAt > now));
      if (index >= 0) return { chat, index };
    }
  }

  function schedule() {
    clearTimeout(timer);
    const now = Date.now();
    for (const lane of lanes) {
      while (busy(lane) < slots[lane]) {
        const ready = next(lane, now);
        if (!ready) break;
        const { chat, index } = ready;
        last[lane] = chat;
        // Revocation detaches a chat but never frees a worker mid-cleanup.
        const entry = { lane };
        workers.add(entry);
        entry.promise = chat.run(lane, index).then(() => {
          workers.delete(entry);
          schedule();
        }, error => {
          workers.delete(entry);
          chat.fatal(error);
        });
      }
    }
    // A worker finishing will schedule again. Otherwise wake at the earliest
    // deferred plan, including ones restored from a saved queue at startup.
    if (busy('video') < slots.video) {
      let wake = Infinity;
      for (const chat of chats) {
        if (chat.signal.aborted) continue;
        for (const job of chat.queues.video) {
          if (!job.waitFor && job.readyAt > now) wake = Math.min(wake, job.readyAt);
        }
      }
      if (Number.isFinite(wake)) {
        timer = setTimeout(schedule, Math.min(300_000, wake - now));
        timer.unref?.();
      }
    }
  }

  async function idle() {
    while (workers.size) await Promise.all([...workers].map(entry => entry.promise));
  }

  return { slots, limits, busy, full, register, schedule, idle };
}

export function jobQueues({ state, config, signal, perform, activity, fatal, permitted,
  scheduler = createScheduler(config) }) {
  const { data, save } = state;
  const { slots, limits, busy, full, schedule, idle } = scheduler;
  const detach = scheduler.register({ queues: data.queues, signal, run, fatal });
  const live = new Map();

  function enqueue(input, original) {
    const lane = laneOf(input);
    const queue = data.queues[lane];
    const task = { id: data.nextId, mode: input.mode, text: input.text, model: input.model,
      profile: profileMode(input.profile) };
    for (const key of ['series','strategyVideo']) if (input[key]) task[key] = input[key];
    if (input.fileId) task.fileId = input.fileId;
    if (input.mode === 'video' && input.documentary) {
      task.documentary = true;
      if (original?.folder) task.resumeFolder = original.folder;
    }
    if (original) {
      task.retryOf = original.id;
      task.context = original.context;
      if (original.profileFallback) task.profileFallback = true;
      for (const key of ['storyProfile', 'storyId', 'storyText', 'editId', 'previousBrief', 'previousDirection',
        'direction', 'previousSources', 'sources', 'evidence', 'requestedProfile', 'recovery', 'investigation', 'strategyPin']) {
        if (Object.hasOwn(original, key)) task[key] = original[key];
      }
    }
    if (lane === 'video' && !task.context) {
      // Pin the brief now. Later chat and other workers must not change an enqueued film.
      if (input.project || task.storyId) {
        const hint = pinProject(data, task, input.project ? input : { project: { mode: 'story', id: task.storyId } });
        if (hint) return hint;
      } else {
        task.context = history(data, task.id);
        linkStory(data, task);
      }
    }
    if (full(lane, task)) return 'Hàng chờ ' + lane + ' đã đầy. ' +
      (queue.length ? 'Xem /queue để chọn việc cần hủy.' : 'Hãy thử lại sau.');
    if (original) {
      original.retriedAs = task.id;
      delete original.strategyPin;
      delete original.investigation;
      delete original.evidence;
      delete original.context;
      delete original.fileId;
    }
    data.nextId++;
    if (lane === 'video') task.queuedAt = Date.now();
    queue.push(task);
    // Accepted video jobs have exactly one possible outgoing message, the approved MP4.
    if (lane === 'video') return;
    const retry = original ? 'Chạy lại #' + original.id + ' với mã #' + task.id + '. ' : '';
    if (busy(lane) >= slots[lane]) {
      return retry + titles[task.mode] + ' #' + task.id + ' đang chờ ở vị trí ' + queue.length +
        ' trong hàng chat và kịch bản. Xem /queue.';
    }
    return retry.trim() || undefined;
  }

  function archive(task, status, answer) {
    if (status === 'done' || task.delivered) rememberProject(data, task, answer);
    if (status === 'done' && answer !== undefined) {
      // Keep conversation order independent of which renderer finished first.
      const turn = { id: task.id, user: task.text, assistant: answer };
      if (task.mode === 'story') turn.profile = profileId(task.profile);
      data.history = [...data.history, turn].sort(order).slice(-6);
    }
    if (task.mode === 'story') {
      if (status === 'done') data.lastStory = task.id;
      for (const waiting of data.queues.video.filter(j => j.waitFor === task.id)) {
        delete waiting.waitFor;
        if (status === 'done') {
          const history = waiting.storyId ? [] : task.context;
          waiting.context = [...history, { user: task.text, assistant: answer }].slice(-6);
          attachStory(waiting, task.id, projectRecord(data, task.id));
        } else waiting.missingStory = task.id;
      }
    }
    if (task.usage) {
      delete task.usage.folders;
    }
    task.status = status;
    if (status === 'done' || task.delivered) {
      delete task.context;
      delete task.fileId;
      delete task.text;
      for (const key of ['storyText', 'previousBrief', 'previousDirection', 'direction',
        'previousSources', 'sources', 'evidence', 'messageIds', 'recovery', 'requestedProfile', 'uploadStarted', 'investigation', 'strategyPin']) delete task[key];
    }
    if (task.missingStory || task.waitFor) delete task.context;
    data.recent = [task, ...data.recent].slice(0, 20);
  }

  function cancel(id, reset = false) {
    let found = false;
    for (const tasks of [data.running, data.queues.chat, data.queues.video]) {
      for (const task of [...tasks]) {
        if (id !== undefined && task.id !== id) continue;
        tasks.splice(tasks.indexOf(task), 1);
        found = true;
        live.get(task.id)?.abort();
        activity.set(task.id, null);
        if (!reset) archive(task, task.delivered ? 'done' : 'cancelled');
      }
    }
    if (reset) {
      data.history = [];
      data.recent = [];
      delete data.lastStory;
      delete data.projects;
    }
    return found;
  }

  // Call only at startup, before any new worker is started.
  function recover() {
    if (!data.interruptedLegacy && !data.running.length) return;
    const notes = [];
    if (data.interruptedLegacy) {
      if (data.interruptedLegacy !== 'video') notes.push('Tác vụ cũ bị gián đoạn. Hãy gửi lại đề bài nếu vẫn cần.');
      delete data.interruptedLegacy;
    }
    for (const task of data.running.splice(0)) {
      // Resume an automatic replan only when we know upload never started.
      if (task.mode === 'video' && (task.recovery || task.documentary) && !task.uploadStarted && !task.delivered) {
        if (task.documentary && task.folder) task.resumeFolder = task.folder;
        data.queues.video.push(task);
        continue;
      }
      archive(task, 'interrupted');
      if (task.mode !== 'video') {
        notes.push('#' + task.id + ' bị gián đoạn khi server dừng. Kiểm tra kết quả trước khi dùng /retry ' + task.id + '.');
      }
    }
    save();
    return notes.join('\n');
  }

  async function run(lane, index) {
    const [task] = data.queues[lane].splice(index, 1);
    delete task.readyAt;
    task.context ??= history(data, task.id);
    task.startedAt = Date.now();
    if (lane === 'video') {
      const wait = Math.max(0,task.startedAt-(task.queuedAt ?? task.startedAt));
      task.waitMs = (task.waitMs ?? 0) + wait;
      delete task.queuedAt;
    }
    data.running.push(task);
    const controller = new AbortController();
    live.set(task.id, controller);
    const aborted = () => signal.aborted || controller.signal.aborted;
    function stage(value, action = 'typing') {
      if (aborted()) return;
      task.stage = value;
      activity.set(task.id, action);
      save();
    }
    try {
      stage(label[task.mode]);
      const answer = await perform(task, controller.signal, stage);
      if (aborted()) return;
      data.running.splice(data.running.indexOf(task), 1);
      if (lane === 'video' && answer?.replan && !task.uploadStarted && !task.delivered) {
        changePlan(task, answer.replan);
        task.queuedAt = Date.now();
        // An existing job keeps its place in the system even when the
        // admission limit is full. Give other ready jobs a turn first.
        data.queues.video.push(task);
      } else archive(task, answer === undefined ? 'failed' : 'done', answer);
      save();
    } finally {
      activity.set(task.id, null);
      live.delete(task.id);
    }
  }

  function listing() {
    const lines = [];
    for (const lane of lanes) {
      const running = data.running.filter(task => laneOf(task) === lane);
      const queue = data.queues[lane];
      lines.push((lane === 'chat' ? 'Chat và kịch bản' : 'Video') +
        ' · chạy ' + running.length + '/' + slots[lane] + ' · chờ ' + queue.length + '/' + limits[lane]);
      for (const job of running) {
        const elapsed = Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000));
        lines.push(title(job) + ' · ' + job.stage + ' · ' + elapsed + 's · ' + modelLabel(job.model));
      }
      queue.forEach((job, i) => lines.push((i + 1) + '. ' + title(job) +
        (job.readyAt > Date.now() ? ' · thử tiếp sau ' + Math.ceil((job.readyAt - Date.now()) / 1000) + 's' : '') +
        (job.waitFor ? ' · chờ #' + job.waitFor : '') + ' · ' + modelLabel(job.model)));
    }
    if (data.recent.length) lines.push('Gần đây');
    for (const job of data.recent) {
      const reason = job.status === 'failed' && job.failure ? ' · ' + job.failure : '';
      const usage = job.usage ? ' · ' + job.usage.plans + ' phương án, ' + job.usage.calls +
        ' lượt agent, ' + Math.ceil((job.usage.elapsedMs || 0)/1000) + 's, chờ ' +
        Math.ceil((job.waitMs || 0)/1000) + 's, đỉnh ' + Math.ceil((job.usage.peakBytes || 0)/1048576) + ' MiB' : '';
      lines.push(title(job) + ' · ' + states[job.status] + reason + usage + (job.retriedAs ? ' → #' + job.retriedAs :
        job.delivered && job.documentary ? ' · bản xem thử đã gửi · ' + job.folder + '/release/master.mp4' :
        job.delivered && job.status !== 'done' ? ' · phim đã gửi' : retryable(job) ? ' · /retry ' + job.id : ''));
    }
    const retained = Object.keys(data.projects ?? {}).filter(id => !data.recent.some(task => task.id === Number(id)));
    if (retained.length) lines.push('Dự án trước đó', ...retained.slice(-20).reverse().map(id =>
      '#' + id + ' ' + titles[data.projects[id].mode] + ' · ' + (data.projects[id].mode === 'story' ? '--story' : '--edit')));
    lines.push('Hủy một việc bằng /cancel <mã>.');
    return lines.join('\n');
  }

  function status() {
    const count = data.queues.chat.length + data.queues.video.length;
    const running = data.running.map(job => '#' + job.id + ' ' + job.stage).join(', ');
    const lines = [(running ? 'Đang ' + data.running.map(j => label[j.mode]).join(', ') : 'Đang rảnh') +
      '. Đang chờ ' + count + ' yêu cầu. Dựng phim ' + (config.video ? 'đã bật.' : 'đang tắt.')];
    lines.push('Chờ chat và kịch bản ' + data.queues.chat.length + '/' + limits.chat +
      ' · Chờ video ' + data.queues.video.length + '/' + limits.video + ' · Số luồng dựng ' + slots.video + '.');
    if (running) lines.push(running, 'Đang dùng ' + data.running.map(j => modelLabel(j.model)).join(', ') + '.');
    return lines.join('\n');
  }

  return { enqueue, cancel, schedule, idle, detach, recover, listing, status,
    retry(id) {
      const old = data.recent.find(task => task.id === id);
      if (!retryable(old)) return 'Không thể chạy lại #' + id + '. Kiểm tra /queue.';
      if (old.mode === 'video' && !config.video) return 'Dựng phim đang tắt.';
      if ((old.model || config.models?.length) && !permitted(old.model)) {
        return 'Model của #' + id + ' không còn được phép. Chọn /model và gửi lại đề bài.';
      }
      if (old.missingStory || old.waitFor) {
        const dependency = old.waitFor ?? (old.missingStory === true ? 0 : old.missingStory);
        if (old.storyId && old.missingStory) return 'Kịch bản #' + old.storyId + ' chưa hoàn tất. Dùng /video --story với mã kịch bản mới.';
        const writing = [...data.running, ...data.queues.chat].some(j => j.mode === 'story' && j.id >= dependency);
        const ready = data.lastStory >= dependency && projectRecord(data, data.lastStory)?.mode === 'story';
        if (!writing && !ready) return 'Cần viết lại kịch bản bằng /story trước khi dùng /retry ' + id + '.';
      }
      return enqueue(old, old);
    },
  };
}
