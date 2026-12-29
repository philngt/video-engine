import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { alignment, viewer } from '../fixtures/replies.mjs';
import { jobQueues } from '../jobs.mjs';
import { projectBrief, projectRecord, rememberProject, restoreProject } from '../projects.mjs';
import { conversation, linkStory, openState } from '../state.mjs';

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'project-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function jobs(state, perform) {
  return jobQueues({ state, perform, config: { video: true }, signal: new AbortController().signal,
    fatal: assert.fail, activity: { set() {} }, permitted: () => true });
}

test('leading switches and bot replies bind only projects from the current conversation', () => {
  const a = conversation(), b = conversation();
  rememberProject(a, { id: 1, mode: 'story', text: 'A', messageIds: [8, 9] }, 'A story');
  rememberProject(a, { id: 2, mode: 'video', delivered: true, text: 'A film', messageIds: [10], folder: 'film-abc123' });
  const story = { mode: 'story', id: 1 }, video = { mode: 'video', id: 2 };
  const reply = { message_id: 9, from: { is_bot: true } };
  assert.deepEqual(projectBrief('--silent --story #1 --profile cinematic Thêm mưa', a),
    { text: '--silent --profile cinematic Thêm mưa', project: story });
  assert.deepEqual(projectBrief('--profile editorial --edit 2 --still Đổi màu', a),
    { text: '--profile editorial --still Đổi màu', project: video });
  assert.deepEqual(projectBrief('', a, reply).project, story);
  assert.deepEqual(projectBrief('Đổi màu', a, { ...reply, message_id: 10 }).project, video);
  assert.deepEqual(projectBrief('--story 1', a, { ...reply, message_id: 10 }).project, story);
  for (const text of ['Nhân vật nói “--story 1”', 'Chạy --edit 2', 'Bài mới']) {
    assert.deepEqual(projectBrief(text, a), { text });
  }
  assert.deepEqual(projectBrief('', b, reply), { text: '' });
  assert.deepEqual(projectBrief('', a, { ...reply, from: { is_bot: false } }), { text: '' });
  for (const text of ['--story 2', '--edit 1 a', '--story 100', '--edit 2', '--edit 2 --story 1',
    '--story ../admin', '--story 0', '--story', '--story 999999999999999999', '--edit 2x']) {
    assert.ok(projectBrief(text, a).hint, text);
  }
  assert.ok(projectBrief('--story 1', b).hint);
  assert.ok(projectBrief('--edit 2 test', b).hint);
  b.running.push({ mode: 'story', id: 5, messageIds: [9] });
  assert.deepEqual(projectBrief('', b, reply).project, { mode: 'story', id: 5 });
});

test('a stored project cannot point outside the server film directory or reuse a future job ID', async t => {
  const dir = await temp(t), state = openState(dir);
  state.data.nextId = 2;
  const film = { mode: 'video', request: 'V1', folder: 'film-abc123' };
  for (const projects of [{ 1: { ...film, folder: '../film-abc123' } }, { 2: film },
    { 1: { ...film, messageIds: ['9'] } }, { 1: { mode: 'story', request: 'Missing script' } }]) {
    state.data.projects = projects;
    state.save();
    assert.throws(() => openState(dir), /Unknown state format/);
  }
});

test('full stories and chosen direction survive history rollover and restart; reset removes the bindings', async t => {
  const dir = await temp(t);
  const message = 'Đoạn đầu. '.repeat(2000) + 'Kết thúc bất ngờ.';
  const evidence = [{ url: 'https://example.org/a', summary: 'Tư liệu', reason: 'Tài liệu gốc', reliability: 'primary' }];
  const state = openState(dir);
  const direction = { profile: 'custom', artDirection: 'Nét than' };
  const queue = jobs(state, task => {
    if (task.mode === 'story') {
      task.profile = 'custom';
      task.direction = direction;
      task.sources = 'Nguồn công khai';
      task.evidence = evidence;
      task.messageIds = [8, 9];
      return message;
    }
    return 'Chat';
  });
  queue.enqueue({ mode: 'story', text: 'Truyện' });
  queue.schedule();
  await queue.idle();
  for (let i = 0; i < 24; i++) {
    queue.enqueue({ mode: 'chat', text: 'Không liên quan ' + i });
    queue.schedule();
    await queue.idle();
  }
  queue.detach();
  const loaded = openState(dir);
  assert.equal(loaded.data.history.length, 6);
  assert.ok(!loaded.data.recent.some(job => job.id === 1));
  const again = jobs(loaded, () => assert.fail('not scheduled'));
  assert.match(again.listing(), /#1 Kịch bản/);
  const text = 'Dùng kịch bản trước';
  again.enqueue({ mode: 'video', text });
  again.enqueue({ mode: 'video', ...projectBrief('--story 1', loaded.data) });
  const [natural, explicit] = loaded.data.queues.video;
  for (const film of [natural, explicit]) {
    assert.equal(film.storyText, message);
    assert.equal(film.storyProfile, 'custom');
    assert.deepEqual(film.previousDirection, direction);
    assert.equal(film.previousSources, 'Nguồn công khai');
    assert.deepEqual(film.evidence, evidence);
  }
  assert.deepEqual(explicit.context, [{ user: 'Truyện', assistant: message }]);
  again.cancel(undefined, true);
  loaded.save();
  const clean = openState(dir).data;
  assert.equal(projectRecord(clean, 1), undefined);
  assert.equal(clean.projects, undefined);
  assert.ok(projectBrief('--story 1', clean).hint);
});

test('an explicit pending story stays pinned even if another story is waiting', async () => {
  const data = conversation(), rendered = [];
  const queue = jobs({ data, save() {} }, task => {
    if (task.mode === 'story') return 'Done ' + task.text;
    rendered.push([task.storyId, task.storyText]);
    return 'ok';
  });
  queue.enqueue({ mode: 'story', text: 'First' });
  queue.enqueue({ mode: 'story', text: 'Second' });
  queue.enqueue({ mode: 'video', ...projectBrief('--story 1', data) });
  for (const text of ['Dùng kịch bản trước', 'Dựng theo nội dung vừa viết', 'Dựng phim từ nội dung vừa viết']) {
    const task = { text };
    linkStory(data, task);
    assert.equal(task.waitFor, 2);
  }
  queue.enqueue({ mode: 'video', text: 'Theo nội dung vừa viết' });
  assert.deepEqual(data.queues.video.map(job => job.waitFor), [1, 2]);
  queue.schedule();
  await queue.idle();
  assert.deepEqual(rendered, [[1, 'Done First'], [2, 'Done Second']]);
});

test('a failed revision keeps the selected parent, script, sources and direction through retry', async () => {
  const data = conversation();
  const evidence = [{ url: 'https://example.org/b', summary: 'Báo cáo', reason: 'Đối chiếu', reliability: 'independent' }];
  data.nextId = 3;
  rememberProject(data, { mode: 'story', id: 1, text: 'Script' }, 'Long story');
  rememberProject(data, { id: 2, mode: 'video', text: 'Original', delivered: true, storyId: 1,
    profile: 'cinematic', folder: 'film-abc123', direction: { style: '3D' }, sources: 'Source', evidence });
  const calls = [];
  const queue = jobs({ data, save() {} }, task => {
    calls.push(structuredClone(task));
    task.direction = { style: 'Changed' };
    return undefined;
  });
  const request = { mode: 'video', profile: 'editorial', ...projectBrief('--edit 2 More rain', data) };
  queue.enqueue(request);
  queue.schedule();
  await queue.idle();
  queue.retry(3);
  queue.enqueue({ ...request, profileOverride: true });
  queue.schedule();
  await queue.idle();
  assert.deepEqual(calls.map(task => task.profile), ['cinematic', 'cinematic', 'editorial']);
  assert.deepEqual(calls[1].direction, { style: 'Changed' });
  for (const task of calls) {
    assert.equal(task.editId, 2);
    assert.equal(task.storyText, 'Long story');
    assert.equal(task.previousBrief, 'Original');
    assert.deepEqual(task.previousDirection, { style: '3D' });
    assert.equal(task.previousSources, 'Source');
    assert.deepEqual(task.evidence, evidence);
  }
  assert.equal(data.recent.find(j => j.id === 3).evidence, undefined);
  assert.deepEqual(projectRecord(data, 2).evidence, evidence);
});

test('cancelling one explicit script never redirects a retry to a newer story', async () => {
  const data = conversation();
  const queue = jobs({ data, save() {} }, task => task.mode === 'story' ? 'Another script' : undefined);
  queue.enqueue({ mode: 'story', text: 'Requested' });
  queue.enqueue({ mode: 'video', ...projectBrief('--story 1', data) });
  queue.cancel(1);
  queue.enqueue({ mode: 'story', text: 'Unrelated' });
  queue.schedule();
  await queue.idle();
  assert.match(queue.retry(2), /--story/);
  assert.equal(data.queues.video.length, 0);
});

test('restore copies only editable material, into distinct files, excluding runtime and approval artifacts', async t => {
  const dir = await temp(t), signal = new AbortController().signal;
  const original = await mkdtemp(join(dir, 'film-'));
  const target = await mkdtemp(join(dir, 'film-'));
  const data = conversation();
  rememberProject(data, { mode: 'video', id: 1, text: 'Original', delivered: true, folder: basename(original) });
  for (const name of ['assets', 'voice', 'make-video', 'three', 'model-tools', 'frames', '.git', '.codex']) await mkdir(join(original, name));
  for (const name of ['film.md', 'scene.mjs', 'lines.txt', 'voice/01.wav', 'reference.png', 'qa-final-1.json',
    'cast.py', 'cast.mp4', 'previous-cast.mp4', 'cast-times.json', 'qa-cast-1.jpg',
    'final.mp4', 'draft.mp4', 'previous-final.mp4', 'review-times.json', 'make-video/skill', 'three/render.mjs',
    'model-tools/edge.mjs', 'cast.glb', 'motion.bd',
    '.git/config', '.codex/config.toml', 'frames/0001.png']) await writeFile(join(original, name), 'source');
  const asset = Buffer.alloc(600000, 45);
  await writeFile(join(original, 'assets/backdrop.png'), asset);
  await restoreProject(data, 1, dir, target, signal);
  assert.deepEqual((await readdir(target)).sort(), ['assets', 'cast.glb', 'cast.py', 'film.md', 'lines.txt', 'motion.bd', 'scene.mjs', 'voice']);
  assert.deepEqual(await readFile(join(target, 'assets/backdrop.png')), asset);
  assert.equal(await readFile(join(target, 'voice/01.wav'), 'utf8'), 'source');
  await writeFile(join(target, 'scene.mjs'), 'changed');
  assert.equal(await readFile(join(original, 'scene.mjs'), 'utf8'), 'source');
  await assert.rejects(restoreProject(conversation(), 1, dir, target, signal));
  await assert.rejects(restoreProject(data, 1, dir, target, AbortSignal.abort()), { name: 'AbortError' });
});

test('missing plan, oversized file, unsafe folder, symlink or extra hard link prevents revision', async t => {
  const dir = await temp(t);
  const original = await mkdtemp(join(dir, 'film-'));
  const data = conversation();
  rememberProject(data, { mode: 'video', id: 1, text: 'Original', delivered: true, folder: basename(original) });
  const denied = async () => assert.rejects(restoreProject(data, 1, dir, await mkdtemp(join(dir, 'film-')),
    new AbortController().signal));
  await denied();
  await writeFile(join(original, 'film.md'), 'Plan');
  const path = join(original, 'source');
  await writeFile(path, '');
  await truncate(path, 1024 ** 3 + 1);
  await denied();
  await rm(path);
  await link(join(original, 'film.md'), path);
  await denied();
  await rm(path);
  if (process.platform !== 'win32') {
    await symlink(dir, path);
    await denied();
    await rm(path);
  }
  data.projects[1].folder = '../secret';
  await denied();
});

function testFilm() {
  if (!['ffmpeg', 'ffprobe'].every(cmd => /^\s*fd\s*$/m.test(spawnSync(cmd, ['-protocols']).stdout?.toString())) ||
      !spawnSync('ffmpeg', ['-encoders']).stdout?.toString().includes('libx264 ')) return;
  const encoded = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=24:d=1',
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-movflags', 'empty_moov+frag_keyframe', '-f', 'mp4', '-']);
  assert.equal(encoded.status, 0);
  return encoded.stdout;
}

test('Telegram full story, delivered video reply, fresh revision, new checks and original files across restart', async t => {
  const film = testFilm();
  if (!film) return t.skip('Requires FFmpeg with libx264 and fd support');
  const dataDir = await temp(t), story = 'First. '.repeat(2000) + 'Last scene.';
  const config = { owner: 42, video: true, dataDir, models: ['vision'],
    quality: { repairs: 0, minShortSide: 144, minFps: 24, timeoutMinutes: 5 } };
  let menu, serial = 0, update = 0;
  const uploads = [], messages = [], drafts = [], comparisons = [];
  const api = {
    setMyCommands(_, items) { menu = items; }, getMyCommands() { return menu; },
    setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
    sendMessage(_, text) { messages.push(text); return { message_id: ++serial }; },
    sendVideo() { uploads.push(++serial); return { message_id: serial }; },
  };
  async function agent(job) {
    if (job.mode === 'profile') return JSON.stringify({ profile: 'editorial' });
    if (job.mode === 'story') return story;
    if (job.mode === 'review') return viewer(job.metrics.times.length);
    if (job.mode === 'alignment') {
      comparisons.push(job.comparison.storyText);
      return alignment;
    }
    if (job.phase === 'draft') {
      const before = await readdir(job.jobDir);
      drafts.push({ dir: job.jobDir, before, editId: job.editId, storyText: job.storyText,
        code: before.includes('movie.py') ? await readFile(join(job.jobDir, 'movie.py'), 'utf8') : undefined });
      await writeFile(join(job.jobDir, 'movie.py'), job.editId ? 'new' : 'original');
    }
    await writeFile(join(job.jobDir, 'film.md'), job.text);
    await writeFile(join(job.jobDir, job.phase + '.mp4'), film);
    return 'Done';
  }
  async function run(text, reply_to_message) {
    const controller = new AbortController();
    const bot = createBot({ config, api, agent, state: openState(dataDir), username: 'film_bot',
      signal: controller.signal, fatal: assert.fail });
    await bot.start();
    await bot.accept({ update_id: ++update, message: {
      chat: { type: 'private', id: 42 }, from: { id: 42, is_bot: false }, text, reply_to_message,
    } });
    await bot.idle();
    controller.abort();
    return openState(dataDir).data;
  }
  const first = await run('/story First');
  assert.equal(first.projects[1].answer, story);
  assert.ok(first.projects[1].messageIds.length > 1);
  const storyReplies = messages.length;
  await run('/video --silent', { from: { is_bot: true }, message_id: first.projects[1].messageIds[0] });
  assert.equal(uploads.length, 1, messages.join(' ').slice(-300));
  const edited = await run('/video --silent Thêm mưa', { from: { is_bot: true }, message_id: uploads[0], video: {} });
  assert.equal(uploads.length, 2, messages.join(' ').slice(-300));
  assert.equal(messages.length, storyReplies);
  assert.deepEqual(edited.projects[2].messageIds, [uploads[0]]);
  assert.deepEqual(edited.projects[3].messageIds, [uploads[1]]);
  assert.equal(edited.projects[3].parentId, 2);
  assert.equal(edited.projects[3].storyId, 1);
  assert.equal(drafts.length, 2);
  assert.deepEqual(drafts.map(job => job.storyText), [story, story]);
  assert.deepEqual(comparisons, [story, story, story, story]);
  assert.notEqual(drafts[0].dir, drafts[1].dir);
  assert.equal(drafts[1].code, 'original');
  assert.equal(drafts[1].editId, 2);
  assert.ok(!drafts[1].before.some(name => /^(?:qa-|draft\.mp4|final\.mp4)/.test(name)));
  assert.equal(await readFile(join(drafts[0].dir, 'movie.py'), 'utf8'), 'original');
  assert.equal(await readFile(join(drafts[1].dir, 'movie.py'), 'utf8'), 'new');
});

test('replanning an edit restores clean source files, the pinned story and the same private photo', async t => {
  const film = testFilm();
  if (!film) return t.skip('Requires FFmpeg with libx264 and fd support');
  const raster = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=96x64',
    '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', '-']);
  if (raster.status !== 0) return t.skip('Requires PNG support');
  const dataDir = await temp(t), state = openState(dataDir);
  const source = await mkdtemp(join(dataDir, 'film-'));
  await writeFile(join(source, 'film.md'), 'Original plan');
  await writeFile(join(source, 'movie.py'), 'Original code');
  state.data.nextId = 3;
  rememberProject(state.data, { id: 1, mode: 'story', text: 'Script' }, 'Pinned story');
  rememberProject(state.data, { id: 2, mode: 'video', text: 'Original brief', storyId: 1,
    profile: 'cinematic', sources: 'Pinned sources', delivered: true, folder: basename(source) });
  state.save();
  const plans = [], drafts = [], checks = [], photos = [], messages = [], uploads = [];
  const api = {
    setMyCommands(_, items) { this.menu = items; }, getMyCommands() { return this.menu; },
    setChatMenuButton() {}, getChatMenuButton() { return { type: 'commands' }; },
    downloadImage(id) { photos.push(id); return raster.stdout; },
    sendMessage(_, text) { messages.push(text); },
    sendVideo(chat, clip, signal, caption) { uploads.push({ chat, clip, caption }); return { message_id: 77 }; },
  };
  async function agent(job) {
    if (job.mode === 'profile') {
      plans.push(job);
      return JSON.stringify({ profile: 'cinematic' });
    }
    if (job.mode === 'review' || job.mode === 'alignment') {
      checks.push([job.phase, job.mode]);
      return job.mode === 'review' ? viewer(job.metrics.times.length) : alignment;
    }
    if (job.phase === 'draft') {
      const code = join(job.jobDir, 'movie.py'), image = join(job.jobDir, 'reference.png');
      drafts.push({ job, code: await readFile(code, 'utf8'), photo: await readFile(image) });
      if (drafts.length > 2) throw new Error('Unexpected extra plan');
      if (drafts.length === 1) {
        await writeFile(code, 'Broken revision');
        await writeFile(image, 'Corrupt image');
        return 'Missing draft';
      }
    }
    await writeFile(join(job.jobDir, job.phase + '.mp4'), film);
    return 'Done';
  }
  const config = { owner: 42, dataDir, video: true,
    quality: { repairs: 0, minShortSide: 144, minFps: 24, timeoutMinutes: 5 } };
  const bot = createBot({ config, api, agent, state, username: 'film_bot',
    signal: AbortSignal.timeout(20_000), fatal: assert.fail, log() {} });
  await bot.start();
  await bot.accept({ update_id: 1, message: { chat: { type: 'private', id: 42 }, from: { id: 42, is_bot: false },
    photo: [{ file_id: 'private_photo' }], caption: '/video --edit 2 --silent Thêm mưa' } });
  await bot.idle();
  assert.deepEqual(messages, []);
  assert.deepEqual(photos, ['private_photo', 'private_photo']);
  assert.deepEqual(plans.map(job => job.recovery?.round), [undefined, 2]);
  assert.equal(plans[1].recovery.failures[0].code, 'VIDEO_FILE');
  assert.deepEqual(drafts.map(({ job }) => job.recovery?.round), [undefined, 2]);
  assert.notEqual(drafts[0].job.jobDir, drafts[1].job.jobDir);
  await assert.rejects(readdir(drafts[0].job.jobDir), { code: 'ENOENT' });
  const recovery = await readFile(join(drafts[1].job.jobDir, 'qa-recovery.json'), 'utf8');
  assert.equal(JSON.parse(recovery).failures[0].code, 'VIDEO_FILE');
  assert.doesNotMatch(recovery, /private_photo|film-|Pinned story/);
  assert.deepEqual(drafts[0].photo, drafts[1].photo);
  for (const { job, code } of drafts) {
    assert.equal(code, 'Original code');
    assert.equal(job.editId, 2);
    assert.equal(job.previousBrief, 'Original brief');
    assert.equal(job.storyText, 'Pinned story');
    assert.equal(job.sources, 'Pinned sources');
    assert.equal(job.profile, 'cinematic');
    assert.equal(job.resume, false);
    assert.equal(job.feedback, undefined);
    await assert.rejects(readFile(join(job.jobDir, 'reference.png')), { code: 'ENOENT' });
  }
  assert.deepEqual(checks, [['draft', 'review'], ['draft', 'alignment'], ['final', 'review'], ['final', 'alignment']]);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].chat, 42);
  assert.equal(uploads[0].caption, undefined);
  assert.deepEqual(Buffer.from(await uploads[0].clip.arrayBuffer()), film);
  const saved = openState(dataDir).data;
  assert.deepEqual(saved.recent.map(task => [task.id, task.status]), [[3, 'done']]);
  assert.deepEqual(saved.projects[3].messageIds, [77]);
  assert.equal(saved.projects[3].folder, basename(drafts[1].job.jobDir));
  assert.equal(saved.projects[3].parentId, 2);
  assert.equal(saved.projects[3].storyId, 1);
  assert.equal(await readFile(join(source, 'movie.py'), 'utf8'), 'Original code');
});

test('a self-contained, quoted or negated script reference does not pin a previous or pending story', () => {
  const data = conversation();
  data.lastStory = 1;
  rememberProject(data, { mode: 'story', text: 'Earlier', id: 1 }, 'Private script');
  for (const pending of [false, true]) {
    if (pending) data.running.push({ mode: 'story', id: 2 });
    for (const text of [
      'Dựng theo kịch bản sau: chuyện của Bob', 'Không dựng theo kịch bản trước. Phim mới về Bob.',
      'Dựng từ kịch bản dưới đây\nDùng kịch bản trước', 'Dựng theo kịch bản: chuyện của Bob',
      'Đừng dùng kịch bản đó.', 'Bỏ qua kịch bản trên. Một phim về Bob',
      'Nhân vật nói “Dùng kịch bản trước”', 'Anh nói "theo kịch bản trên"',
      'Bản tin\n> Dùng kịch bản trước', 'Do not use the previous story.',
      'Use the following script: this script tells a story about Bob.',
    ]) {
      const video = { text };
      linkStory(data, video);
      assert.deepEqual(video, { text }, text);
    }
    const linked = { text: 'Dựng phim không lời theo kịch bản trên.' };
    linkStory(data, linked);
    assert.equal(pending ? linked.waitFor : linked.storyId, pending ? 2 : 1);
  }
});
