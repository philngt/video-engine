import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function fresh() {
  return { version: 2, offset: 0, nextId: 1, history: [], queues: { chat: [], video: [] },
    running: [], recent: [] };
}

// Only a film that explicitly references an unfinished script waits for it.
export function linkStory(data, video, lostStory = false) {
  if (!/kịch bản (?:trên|vừa|đó|này)|(?:theo|từ) kịch bản|(?:above|previous|that|this) (?:script|story)|script above/iu.test(video.text)) return;
  const story = [...data.running, ...data.queues.chat].findLast(job => job.mode === 'story');
  if (story) video.waitFor = story.id;
  else if (lostStory) video.missingStory = true;
}

// v1 persisted only the mode of the running task. Its input cannot be replayed.
function migrate({ current, currentModel, queue, version, ...rest }) {
  const data = { ...fresh(), ...rest };
  if (current) data.interruptedLegacy = true;
  for (const job of queue) {
    const lane = job.mode === 'video' ? 'video' : 'chat';
    const task = { ...job, id: data.nextId++ };
    if (lane === 'video') linkStory(data, task, current === 'story');
    data.queues[lane].push(task);
  }
  return data;
}

// One process per bot. The Telegram offset and job state share an atomic snapshot.
export function openState(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'session.json');
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
    if (data.version === 1) data = migrate(data);
    if (data.version !== 2 || !Number.isSafeInteger(data.nextId) || data.nextId < 1 ||
        ![data.queues?.chat, data.queues?.video, data.running, data.recent, data.history].every(Array.isArray)) {
      throw new Error('Unknown state format');
    }
    // After a week of inactivity Telegram can choose a new random update ID.
    if (Date.now() - data.updatedAt > 6 * 86400_000) data.offset = 0;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    data = fresh();
  }
  function save() {
    writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600, flush: true });
    renameSync(path + '.tmp', path);
  }
  return { data, save };
}
