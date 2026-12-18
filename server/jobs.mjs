import { linkStory } from './state.mjs';
import { modelLabel } from './picker.mjs';

const lanes = ['chat', 'video'];
const laneOf = job => job.mode === 'video' ? 'video' : 'chat';
const titles = { chat: 'Chat', video: 'Video', story: 'Kịch bản' };
const states = { failed: 'lỗi', cancelled: 'đã hủy', interrupted: 'gián đoạn', done: 'xong' };
const label = { chat: 'trả lời', story: 'viết kịch bản', video: 'dựng phim' };
const order = (a, b) => (a.id ?? 0) - (b.id ?? 0);
const history = (data, id) => data.history.filter(turn => (turn.id ?? 0) < id)
  .map(({ user, assistant }) => ({ user, assistant }));
const retryable = job => job && job.status !== 'done' && !job.retriedAs && !job.delivered;

export function jobId(value) {
  if (!/^#?[1-9]\d*$/.test(value)) return;
  const id = Number(value.replace('#', ''));
  if (Number.isSafeInteger(id)) return id;
}

function title(job) {
  const text = !job.status && job.text?.replace(/\s+/gu, ' ').trim();
  const brief = text ? Array.from(text).slice(0, 48).join('') + (Array.from(text).length > 48 ? '…' : '')
    : job.fileId ? 'Ảnh' : '';
  return '#' + job.id + ' ' + titles[job.mode] + (brief ? ' · ' + brief : '');
}

// Chat and /story share a serial conversation. Video has its own bounded FIFO.
// Reserve slots synchronously. Aborted work keeps its slot until cleanup completes.
export function jobQueues({ state, config, signal, perform, activity, fatal, permitted }) {
  const { data, save } = state;
  const slots = { chat: 1, video: config.videoWorkers ?? 1 };
  const limits = { chat: config.chatQueueLimit ?? 4, video: config.videoQueueLimit ?? 4 };
  const live = new Map();
  const busy = lane => [...live.values()].filter(entry => entry.lane === lane).length;

  function enqueue(input, original) {
    const lane = laneOf(input);
    const queue = data.queues[lane];
    if (queue.length >= limits[lane]) return 'Hàng chờ ' + lane + ' đã đầy. Xem /queue để chọn việc cần hủy.';
    const task = { id: data.nextId++, mode: input.mode, text: input.text, model: input.model };
    if (input.fileId) task.fileId = input.fileId;
    if (original) {
      task.retryOf = original.id;
      original.retriedAs = task.id;
      task.context = original.context;
      delete original.context;
      delete original.fileId;
    }
    if (lane === 'video' && !task.context) {
      // Pin the brief now. Later chat and other workers must not change an enqueued film.
      task.context = history(data, task.id);
      linkStory(data, task);
    }
    queue.push(task);
    const retry = original ? 'Chạy lại #' + original.id + ' với mã #' + task.id + '. ' : '';
    if (task.waitFor) return retry + 'Video #' + task.id + ' chờ kịch bản #' + task.waitFor + ' · vị trí ' + queue.length + '.';
    if (busy(lane) >= slots[lane]) {
      const waiting = lane === 'video' ? 'hàng video' : 'hàng chat và kịch bản';
      return retry + titles[task.mode] + ' #' + task.id + ' đang chờ ở vị trí ' + queue.length +
        ' trong ' + waiting + '. Xem /queue.';
    }
    return retry.trim() || undefined;
  }

  function archive(task, status, answer) {
    if (status === 'done' && answer !== undefined) {
      // Keep conversation order independent of which renderer finished first.
      data.history = [...data.history, { id: task.id, user: task.text, assistant: answer }]
        .sort(order).slice(-6);
    }
    if (task.mode === 'story') {
      if (status === 'done') data.lastStory = task.id;
      for (const waiting of data.queues.video.filter(j => j.waitFor === task.id)) {
        delete waiting.waitFor;
        if (status === 'done') waiting.context = [...task.context, { user: task.text, assistant: answer }].slice(-6);
        else waiting.missingStory = task.id;
      }
    }
    task.status = status;
    if (status === 'done' || task.delivered) {
      delete task.context;
      delete task.fileId;
      delete task.text;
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
        live.get(task.id)?.controller.abort();
        activity.set(task.id, null);
        if (!reset) archive(task, task.delivered ? 'done' : 'cancelled');
      }
    }
    if (reset) {
      data.history = [];
      data.recent = [];
      delete data.lastStory;
    }
    return found;
  }

  // Call only at startup, before any new worker is started.
  function recover() {
    const notes = [];
    if (data.interruptedLegacy) {
      notes.push('Tác vụ cũ bị gián đoạn. Hãy gửi lại đề bài nếu vẫn cần.');
      delete data.interruptedLegacy;
    }
    for (const task of data.running.splice(0)) {
      archive(task, 'interrupted');
      notes.push('#' + task.id + ' bị gián đoạn khi server dừng. ' +
        (task.delivered ? 'Phim đã gửi.' : 'Kiểm tra kết quả trước khi dùng /retry ' + task.id + '.'));
    }
    if (notes.length) save();
    return notes.join('\n');
  }

  async function run(task, controller) {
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
      archive(task, answer === undefined ? 'failed' : 'done', answer);
      save();
    } finally {
      activity.set(task.id, null);
      live.delete(task.id);
    }
  }

  function schedule() {
    if (signal.aborted) return;
    for (const lane of lanes) {
      const queue = data.queues[lane];
      while (queue.length && busy(lane) < slots[lane]) {
        const index = queue.findIndex(job => !job.waitFor);
        if (index < 0) break;
        const [task] = queue.splice(index, 1);
        task.context ??= history(data, task.id);
        task.startedAt = Date.now();
        data.running.push(task);
        const entry = { lane, controller: new AbortController() };
        live.set(task.id, entry);
        entry.promise = run(task, entry.controller).then(schedule, fatal);
      }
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
        (job.waitFor ? ' · chờ #' + job.waitFor : '') + ' · ' + modelLabel(job.model)));
    }
    if (data.recent.length) lines.push('Gần đây');
    for (const job of data.recent) {
      lines.push(title(job) + ' · ' + states[job.status] + (job.retriedAs ? ' → #' + job.retriedAs :
        job.delivered && job.status !== 'done' ? ' · phim đã gửi' : retryable(job) ? ' · /retry ' + job.id : ''));
    }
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

  return { enqueue, cancel, schedule, recover, listing, status,
    retry(id) {
      const old = data.recent.find(task => task.id === id);
      if (!retryable(old)) return 'Không thể chạy lại #' + id + '. Kiểm tra /queue.';
      if (old.mode === 'video' && !config.video) return 'Dựng phim đang tắt.';
      if ((old.model || config.models?.length) && !permitted(old.model)) {
        return 'Model của #' + id + ' không còn được phép. Chọn /model và gửi lại đề bài.';
      }
      if (old.missingStory || old.waitFor) {
        const dependency = old.waitFor ?? (old.missingStory === true ? 0 : old.missingStory);
        const writing = [...data.running, ...data.queues.chat].some(j => j.mode === 'story' && j.id >= dependency);
        const ready = data.history.some(turn => turn.id === data.lastStory && turn.id >= dependency);
        if (!writing && !ready) return 'Cần viết lại kịch bản bằng /story trước khi dùng /retry ' + id + '.';
      }
      return enqueue(old, old);
    },
    async idle() {
      while (live.size) await Promise.all([...live.values()].map(entry => entry.promise));
    },
  };
}
