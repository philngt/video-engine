import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir } from 'node:fs/promises';
import { join } from 'node:path';

const filmFolder = /^film-[a-zA-Z0-9]{6}$/;
const validId = id => Number.isSafeInteger(id) && id > 0;
const activeStory = (data, id) => [...data.running, ...data.queues.chat].some(job =>
  job.mode === 'story' && job.id === id);

export function validProjects({ projects, nextId }) {
  if (projects === undefined) return true;
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return false;
  return Object.entries(projects).every(([id, entry]) =>
    /^[1-9]\d*$/u.test(id) && Number(id) < nextId && typeof entry?.request === 'string' &&
    (entry.mode === 'story' ? typeof entry.answer === 'string' :
      entry.mode === 'video' && typeof entry.folder === 'string' && filmFolder.test(entry.folder)) &&
    (entry.messageIds === undefined || (Array.isArray(entry.messageIds) && entry.messageIds.every(validId))));
}

// A project ID only has meaning in one conversation. Never look up a folder
// globally or take an ID, filename or path from a model's text.
export function projectRecord(data, id) {
  if (!validId(id)) return;
  const saved = data.projects?.[id];
  if (saved) return saved;
  // Pre-upgrade users can still revise delivered films or use a retained script.
  const old = data.recent.find(job => job.id === id);
  const turn = data.history.find(item => item.id === id);
  if (old?.mode === 'video' && old.delivered && filmFolder.test(old.folder)) {
    return { mode: 'video', folder: old.folder, profile: old.profile, request: turn?.user ?? '' };
  }
  if (turn && (data.lastStory === id || old?.mode === 'story')) {
    return { mode: 'story', profile: turn.profile, request: turn.user, answer: turn.assistant };
  }
}

export function rememberProject(data, task, answer) {
  const { mode, id, text, profile, direction, messageIds, folder, storyId, editId } = task;
  const entry = { mode, request: text, profile };
  for (const key of ['series','strategyVideo']) if (task[key]) entry[key] = task[key];
  const scope = task.strategyPin?.policy?.context;
  if (scope?.series) entry.series = scope.series;
  if (mode === 'story' && typeof answer === 'string') entry.answer = answer;
  else if (mode === 'video' && task.delivered && filmFolder.test(folder)) {
    entry.folder = folder;
    if (scope?.video) entry.strategyVideo = scope.video;
    // Keep a resolved default distinct from a user-selected profile on edit.
    if (task.requestedProfile === 'auto') entry.automaticProfile = true;
    if (task.documentary) entry.documentary = true;
    if (storyId) entry.storyId = storyId;
    if (editId) entry.parentId = editId;
  } else return;
  if (direction) entry.direction = direction;
  if (task.sources || task.previousSources) entry.sources = task.sources || task.previousSources;
  if (task.evidence?.length) entry.evidence = task.evidence;
  if (messageIds?.length) entry.messageIds = messageIds.filter(validId);
  (data.projects ??= {})[id] = entry;
}

const syntax = 'Dùng /video --story 12 để dựng từ kịch bản hoặc /video --edit 15 Đổi cảnh cuối để sửa phim. Chỉ chọn một mã.';
const missing = 'Không tìm thấy dự án này trong hội thoại. Xem /queue và kiểm tra mã kịch bản hoặc phim đã gửi.';

// Scan just the leading switches. Keep --profile, --still and --silent intact
// for their own parsers. A quoted example later in the brief has no effect.
export function projectBrief(text, data, reply) {
  let project;
  let rest = text;
  const prefix = [];
  for (;;) {
    const option = /^--(story|edit|silent|still|profile)(?=\s|$)/iu.exec(rest);
    if (!option) break;
    const key = option[1].toLowerCase();
    rest = rest.slice(option[0].length).trimStart();
    if (key === 'story' || key === 'edit') {
      const value = /^#?([1-9]\d*)(?=\s|$)/u.exec(rest);
      if (project || !value || !validId(Number(value[1]))) return { hint: syntax };
      project = { mode: key === 'story' ? 'story' : 'video', id: Number(value[1]) };
      rest = rest.slice(value[0].length).trimStart();
    } else {
      prefix.push(option[0]);
      if (key === 'profile') {
        const name = /^\S+/u.exec(rest)?.[0];
        if (!name || name.startsWith('--')) return { hint: 'Dùng --profile <mã>. Xem /profile.' };
        prefix.push(name);
        rest = rest.slice(name.length).trimStart();
      }
    }
  }
  if (!project && reply?.from?.is_bot && validId(reply.message_id) && !reply.forward_origin) {
    const matches = entry => entry.messageIds?.includes(reply.message_id);
    // A reader can reply to the first chunk while a long script is still
    // being sent. Wait for the whole script before using that reference.
    const running = data.running.find(job => job.mode === 'story' && matches(job));
    if (running) project = { mode: 'story', id: running.id };
    else {
      const ref = Object.entries(data.projects ?? {}).find(([, entry]) => matches(entry));
      if (ref) project = { mode: ref[1].mode, id: Number(ref[0]) };
    }
  }
  if (!project) return { text };
  const { mode, id } = project;
  if (projectRecord(data, id)?.mode !== mode && !(mode === 'story' && activeStory(data, id))) return { hint: missing };
  if (mode === 'video' && !rest) return { hint: 'Ghi phần cần sửa. Ví dụ /video --edit ' + id + ' Đổi góc máy ở cảnh cuối.' };
  return { project, text: [...prefix, rest || 'Dựng theo kịch bản đã chọn.'].join(' ') };
}

export function attachStory(task, id, story) {
  inheritScope(task,story);
  task.storyId = id;
  task.storyText = story.answer;
  if (story.direction) task.previousDirection = story.direction;
  if (story.sources) task.previousSources = story.sources;
  if (story.evidence) task.evidence = story.evidence;
  if (task.profile === 'auto' && story.profile) task.storyProfile = story.profile;
}

// Bind an explicit reference at enqueue time so new messages cannot switch
// the selected script or revision while the film is in the queue.
export function pinProject(data, task, { project, profileOverride }) {
  if (!project) return;
  const { id, mode } = project;
  const entry = projectRecord(data, id);
  if (mode === 'story' && activeStory(data, id)) {
    task.waitFor = id;
    task.storyId = id;
    return;
  }
  if (!entry || entry.mode !== mode) return missing;
  if (mode === 'story') {
    task.context = [{ user: entry.request, assistant: entry.answer }];
    attachStory(task, id, entry);
  } else {
    task.context = [];
    inheritScope(task,entry);
    task.editId = id;
    task.previousBrief = entry.request;
    if (entry.direction) task.previousDirection = entry.direction;
    if (entry.sources) task.previousSources = entry.sources;
    if (entry.evidence) task.evidence = entry.evidence;
    if (!profileOverride && entry.profile) {
      task.profile = entry.profile;
      if (entry.automaticProfile) task.requestedProfile = 'auto';
    }
    const story = projectRecord(data, entry.storyId);
    if (story?.mode === 'story') {
      task.storyId = entry.storyId;
      task.storyText = story.answer;
    }
  }
}

function inheritScope(task,entry) {
  if (task.series && task.series !== entry.series) return;
  for (const key of ['series','strategyVideo']) if (entry[key]) task[key] ??= entry[key];
}

const omit = /^(?:strategy\.json|make-video|three|model-tools|node_modules|__pycache__|venv|(?:draft-|final-)?frames(?:[-_](?:draft|final))?|qa-.*|(?:previous-)?(?:cast|draft|final)\.mp4|reference\.png|(?:cast|review)-times\.json)$/iu;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function check(ok) {
  if (!ok) throw new Error('Invalid or oversized video project');
}

// Restore only into a server-created empty job, before any model is invoked.
// Linux traversal stays relative to opened directory handles. Reject links,
// FIFOs, device nodes and files modified between inspection and copying.
export async function restoreProject(data, id, dataDir, jobDir, signal) {
  signal.throwIfAborted();
  const project = projectRecord(data, id);
  check(project?.mode === 'video' && filmFolder.test(project.folder));
  const root = join(dataDir, project.folder);
  check(jobDir !== root && (await lstat(jobDir)).isDirectory());
  let remaining = 1024 ** 3, entries = 8192;
  const buffer = Buffer.allocUnsafe(256 * 1024);
  async function copyFile(source, target, before) {
    check(before.isFile() && before.nlink === 1 && before.size <= remaining);
    remaining -= before.size;
    const input = await open(source, readFlags);
    try {
      const stable = async () => {
        const stat = await input.stat();
        check(stat.isFile() && stat.nlink === 1 && stat.ino === before.ino && stat.dev === before.dev &&
          stat.size === before.size && stat.ctimeMs === before.ctimeMs);
      };
      await stable();
      const output = await open(target, 'wx', 0o600);
      try {
        for (let left = before.size; left > 0;) {
          signal.throwIfAborted();
          const { bytesRead } = await input.read(buffer, 0, Math.min(left, buffer.length));
          check(bytesRead > 0);
          await output.writeFile(buffer.subarray(0, bytesRead));
          left -= bytesRead;
        }
        await stable();
      } finally { await output.close(); }
    } finally { await input.close(); }
  }
  async function walk(source, target, depth) {
    signal.throwIfAborted();
    check(depth <= 12 && (await lstat(source)).isDirectory());
    const dir = await open(source, readFlags | constants.O_DIRECTORY);
    try {
      const base = process.platform === 'linux' ? '/proc/self/fd/' + dir.fd : source;
      for await (const { name } of await opendir(base)) {
        signal.throwIfAborted();
        check(--entries >= 0);
        if (name.startsWith('.') || omit.test(name)) continue;
        const src = join(base, name), dest = join(target, name);
        const stat = await lstat(src);
        if (stat.isDirectory()) {
          await mkdir(dest, { mode: 0o700 });
          await walk(src, dest, depth + 1);
        } else await copyFile(src, dest, stat);
      }
    } finally { await dir.close(); }
  }
  await walk(root, jobDir, 0);
  const film = await lstat(join(jobDir, 'film.md'));
  check(film.isFile() && film.nlink === 1 && film.size > 0);
}
