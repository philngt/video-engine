import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachStory, projectRecord, validProjects } from './projects.mjs';

export function conversation() {
  return { nextId: 1, history: [], queues: { chat: [], video: [] },
    running: [], recent: [] };
}

function fresh() {
  // Keep existing v2 owner data in place. Members have no polling offset.
  return { version: 2, offset: 0, ...conversation(), members: {} };
}

export function telegramId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return;
  const id = Number(value);
  if (id < 2 ** 52) return id;
}

function validConversation(data) {
  return Number.isSafeInteger(data?.nextId) && data.nextId > 0 && validProjects(data) &&
    [data.queues?.chat, data.queues?.video, data.running, data.recent, data.history].every(Array.isArray);
}

// An implicit link is a convenience, never a reason to replace a supplied
// script or treat a quoted example as an instruction. Explicit IDs bypass this.
const quotations = /^\s*>[^\n]*|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60]*\x60|“[^”]*”|‘[^’]*’|«[^»]*»|「[^」]*」|"(?:\\.|[^"\\])*"|(?<!\p{L})'[^'\n]*'(?!\p{L})/gmu;
const supplied = /(?:kịch bản|nội dung|script|story)\s*(?:(?:này\s*)?:|(?:như )?sau(?: đây)?(?!\p{L})|(?:ở |bên )?dưới(?!\p{L})|below\b)|following (?:script|story)/iu;
const linked = /kịch bản (?:trên|vừa|đó|này|trước|cũ|mới viết)(?!\p{L})|(?:theo|từ) kịch bản\s*$|nội dung (?:vừa|mới) (?:viết|soạn)|(?:above|previous|that|this|last) (?:script|story)\b|script above|what you just wrote/iu;
const excluded = /(?:^|\s)(?:không|đừng|chớ|bỏ qua|loại bỏ|thay thế|khỏi|do not|don['’]t|ignore|without|skip|disregard|instead of)(?:\s|$)/iu;

function refersToStory(text) {
  const brief = text.normalize('NFC').replace(quotations, ' … ').replace(/[^\S\n]+/gu, ' ');
  if (supplied.test(brief)) return false;
  return brief.split(/[,.!?;\n]/u).some(clause => {
    const match = linked.exec(clause);
    if (!match) return false;
    const before = clause.slice(0, match.index).replace(/không (?:lời|chữ|nhạc|giọng đọc)|without (?:narration|music)/giu, ' ');
    return !excluded.test(before);
  });
}

export function linkStory(data, video, lostStory = false) {
  if (!refersToStory(video.text)) return;
  const story = [...data.running, ...data.queues.chat].findLast(job => job.mode === 'story');
  if (story) video.waitFor = story.id;
  else if (lostStory) video.missingStory = true;
  else if (data.lastStory) {
    const previous = projectRecord(data, data.lastStory);
    if (previous?.mode === 'story') attachStory(video, data.lastStory, previous);
  }
}

// v1 persisted only the mode of the running task. Its input cannot be replayed.
function migrate({ current, currentModel, queue, version, ...rest }) {
  const data = { ...fresh(), ...rest };
  if (current) data.interruptedLegacy = current;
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
    if (!Object.hasOwn(data, 'members')) data.members = {};
    if (data.version !== 2 || !validConversation(data) || !Number.isSafeInteger(data.offset) || data.offset < 0 ||
        !data.members || typeof data.members !== 'object' || Array.isArray(data.members) ||
        Object.entries(data.members).some(([id, member]) => !telegramId(id) ||
          !['chat', 'video'].includes(member?.access) || !validConversation(member))) {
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
