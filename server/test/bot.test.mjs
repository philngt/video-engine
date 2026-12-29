import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBot } from '../bot.mjs';
import { openState } from '../state.mjs';

async function fixture(t, answer = ({ mode, text }) => mode === 'video' ? 'VOICE_UNSUPPORTED' : 'OK ' + text) {
  const dataDir = await mkdtemp(join(tmpdir(), 'video-bot-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const config = { dataDir, owner: 42, video: false };
  const messages = [], videos = [], calls = [], logs = [], options = [], menus = [];
  const api = {
    setMyCommands(chat, commands) { assert.equal(chat, 42); menus.push(commands); return true; },
    getMyCommands() { return menus.at(-1); },
    setChatMenuButton() { return true; },
    getChatMenuButton() { return { type: 'commands' }; },
    sendMessage(chat, text, signal, markup) {
      assert.equal(chat, 42);
      messages.push(text);
      options.push(markup);
      return { message_id: 100 + messages.length };
    },
    sendVideo(...args) { videos.push(args); },
  };
  let id = 0;
  function boot(discover = async () => ['one', 'two']) {
    const controller = new AbortController();
    const state = openState(dataDir);
    const bot = createBot({
      config, state, username: 'film_bot', signal: controller.signal,
      agent(request) {
        if (request.mode === 'profile') return JSON.stringify({ profile: 'slice-of-life' });
        calls.push(request);
        return answer(request);
      },
      log: (...args) => logs.push(args.join(' ')), fatal: assert.fail,
      api, discover,
    });
    const send = (text, fields = {}, update_id = ++id) => bot.accept({
      update_id, message: { from: { id: 42, is_bot: false },
        chat: { id: 42, type: 'private' }, text, ...fields },
    });
    return { ...bot, send, state, stop: () => controller.abort() };
  }
  return { boot, config, messages, videos, calls, logs, options, menus, api };
}

test('only direct messages from the owner reach the bot', async t => {
  const { boot, calls, messages } = await fixture(t);
  const bot = boot();
  for (const fields of [
    { from: { id: 12, is_bot: false } }, { from: { id: 42, is_bot: true } },
    { chat: { id: 42, type: 'group' } }, { chat: { id: 99, type: 'private' } },
    { via_bot: {} }, { forward_origin: {} }, { business_connection_id: 'x' },
  ]) await bot.send('private', fields);
  await bot.send('/story@other_bot hi');
  await bot.idle();
  assert.deepEqual([calls, messages], [[], []]);
  await bot.send('/story@FILM_BOT Chú cá');
  await bot.idle();
  assert.deepEqual(messages, ['OK Chú cá']);
  assert.equal(calls[0].mode, 'story');
});

test('jobs run in order and only six completed turns survive a restart', async t => {
  const { boot, calls, messages } = await fixture(t);
  const bot = boot();
  for (let i = 1; i <= 7; i++) {
    await bot.send(String(i));
    if (i % 3 === 0) await bot.idle();
  }
  await bot.idle();
  const next = boot();
  await next.start();
  await next.send('duplicate', {}, 7);
  await next.send('8');
  await next.idle();
  assert.match(messages.join(' '), /Chat #2.*vị trí 1.*Chat #3.*vị trí 2/);
  assert.deepEqual(messages.filter(text => text.startsWith('OK ')), Array.from({ length: 8 }, (_, i) => 'OK ' + (i + 1)));
  assert.deepEqual(calls[1].history, [{ user: '1', assistant: 'OK 1' }]);
  assert.deepEqual(calls.at(-1).history.map(turn => turn.user), ['2', '3', '4', '5', '6', '7']);
});

for (const command of ['/cancel', '/new', 'shutdown']) {
  test(command + ' interrupts a busy agent and ignores late results', async t => {
    const { boot, calls, messages } = await fixture(t, ({ text, signal }) => {
      if (text !== 'busy') return text;
      return new Promise(resolve => signal.addEventListener('abort', () => resolve('late')));
    });
    const bot = boot();
    await bot.send('saved');
    await bot.idle();
    await bot.send('busy');
    await t.waitFor(() => assert.equal(calls.length, 2));
    await bot.send('queued');
    await bot.send('/status');
    assert.match(messages.at(-1), /Đang trả lời.*chờ 1/);
    if (command === 'shutdown') bot.stop();
    else await bot.send(command);
    await bot.idle();
    assert.ok(calls[1].signal.aborted);
    assert.ok(!messages.includes('late'));
    const next = boot();
    await next.start();
    await next.idle();
    if (command === 'shutdown') {
      assert.match(messages.at(-2), /gián đoạn/);
      assert.equal(messages.at(-1), 'queued');
    } else await next.send('next');
    await next.idle();
    assert.deepEqual(calls.map(c => c.text), ['saved', 'busy', command === 'shutdown' ? 'queued' : 'next']);
    assert.deepEqual(calls.at(-1).history.map(turn => turn.user), command === '/new' ? [] : ['saved']);
  });
}

test('disabled renders never run and an explicit plan budget cannot force a missing artifact through', async t => {
  const { boot, calls, config, messages, videos } = await fixture(t, () => 'OK');
  config.videoMaxPlans = 2;
  const bot = boot();
  await bot.send('/video demo');
  await bot.idle();
  assert.match(messages.at(-1), /đang tắt/);
  assert.equal(calls.length, 0);
  config.video = true;
  await bot.send('/video demo');
  await bot.idle();
  assert.equal(calls.at(-1).mode, 'video');
  assert.equal(new Set(calls.map(c => c.jobDir)).size, 2);
  assert.equal(calls.at(-1).recovery.failures[0].code, 'VIDEO_PLAN');
  await assert.rejects(readFile(join(calls[0].jobDir, 'qa-draft-1.json')), { code: 'ENOENT' });
  assert.equal(messages.length, 1);
  await bot.send('/queue');
  assert.match(messages.at(-1), /#1 Video.*lỗi.*Thiếu kế hoạch dựng phim.*\/retry 1/);
  assert.doesNotMatch(messages.at(-1), /film-|film\.md/);
  assert.deepEqual(videos, []);
});

test('agent errors stay out of messages, logs and conversation history', async t => {
  const { boot, messages, logs } = await fixture(t, () => { throw new Error('sensitive'); });
  const bot = boot();
  await bot.send('confidential');
  await bot.idle();
  assert.equal(messages.length, 1);
  assert.doesNotMatch([...logs, ...messages].join(' '), /sensitive|confidential/);
  assert.deepEqual(bot.state.data.history, []);
});

test('start retries a failed registration in the owner chat and keeps help in sync', async t => {
  const { boot, messages, menus, api, logs, calls } = await fixture(t);
  const bot = boot();
  const original = api.setMyCommands;
  api.setMyCommands = () => { throw new Error('secret'); };
  await bot.start();
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /secret/);
  api.setMyCommands = original;
  await bot.send('/start', { from: { id: 10, is_bot: false } });
  assert.equal(menus.length, 0);
  await bot.send('/start');
  assert.equal(menus.length, 1);
  for (const cmd of menus[0]) assert.ok(messages.at(-1).includes('/' + cmd.command));
  assert.equal(calls.length, 0);
  api.getChatMenuButton = () => ({ type: 'web_app' });
  await bot.send('/start');
  assert.match(messages.at(-1), /Chưa nạp/);
});

test('menu asks for a brief, accepts only a matching reply once and clears prompts on cancel', async t => {
  const { boot, calls, options, messages, config } = await fixture(t);
  const bot = boot();
  await bot.send('/story');
  assert.equal(options.at(-1).force_reply, true);
  const reply = { reply_to_message: { message_id: 101 } };
  await bot.send('ordinary chat');
  await bot.send('a brief', reply);
  await bot.send('stale', reply);
  await bot.idle();
  assert.deepEqual(calls.map(c => c.mode), ['chat', 'story', 'chat']);
  await bot.send('/video');
  assert.match(messages.at(-1), /đang tắt/);
  config.video = true;
  await bot.send('/video');
  const target = { reply_to_message: { message_id: 100 + messages.length } };
  await bot.send('/cancel');
  await bot.send('cancelled brief', target);
  await bot.idle();
  assert.equal(calls.at(-1).mode, 'chat');
  await bot.send('/video');
  await bot.send('render this', { reply_to_message: { message_id: 100 + messages.length } });
  await bot.idle();
  assert.equal(calls.at(-1).mode, 'video');
});

test('owner can pick a discovered model, keep it through restart and reset to default', async t => {
  const { boot, config, calls, options, messages } = await fixture(t);
  config.model = 'base';
  const bot = boot();
  await bot.send('/model');
  assert.deepEqual(options.at(-1).keyboard.flat().map(b => b.text), ['/model one', '/model two', '/model default']);
  await bot.send('/model two');
  assert.equal(options.at(-1).remove_keyboard, true);
  await bot.send('/model one', { from: { id: 8, is_bot: false } });
  await bot.send('/model --bad');
  assert.match(messages.at(-1), /không có/);
  await bot.send('/new');
  const restarted = boot();
  await restarted.start();
  await restarted.send('/story Tiếp tục');
  await restarted.send('/model default');
  await restarted.send('Hello');
  await restarted.idle();
  assert.deepEqual(calls.map(c => c.model), ['two', 'base']);
});

test('queued and running jobs retain the original model when the owner changes it', async t => {
  const gate = Promise.withResolvers();
  const { boot, config, messages, calls } = await fixture(t, ({ text }) => text === 'busy' ? gate.promise : 'OK');
  config.models = ['fast', 'deep'];
  let hits = 0;
  const bot = boot(async () => { hits++; return []; });
  await bot.send('busy');
  await t.waitFor(() => assert.equal(calls.length, 1));
  await bot.send('/story queued');
  await bot.send('/model unknown');
  await bot.send('/model deep');
  await bot.send('/status');
  assert.match(messages.at(-1), /Đang dùng fast.*\n.*deep/);
  await bot.send('later');
  gate.resolve('OK');
  await bot.idle();
  assert.equal(hits, 0);
  assert.deepEqual(calls.map(c => c.model), ['fast', 'fast', 'deep']);
});

test('discovery failure does not grant unknown models or stop ordinary chat', async t => {
  const { boot, calls, messages } = await fixture(t);
  const bot = boot(async () => { throw new Error('secret'); });
  await bot.send('/model untrusted');
  assert.match(messages.at(-1), /CODEX_MODELS/);
  assert.doesNotMatch(messages.at(-1), /secret/);
  await bot.send('Hi');
  await bot.idle();
  assert.equal(calls[0].model, '');
});

const photo = [
  { file_id: 'full', width: 1280, height: 720 },
  { file_id: 'small', width: 90, height: 50 },
];
const original = { photo, from: { id: 42, is_bot: false }, chat: { type: 'private', id: 42 },
  caption: '/cancel never-copy-me', message_id: 23 };

test('only an explicit video request can use a single owner image', async t => {
  const { boot, api, messages, calls, config } = await fixture(t);
  const bot = boot();
  let attempts = 0;
  api.downloadImage = () => { attempts++; throw new Error('private'); };
  await bot.send(undefined, { photo, caption: '/video joke' });
  assert.match(messages.at(-1), /đang tắt/);
  config.video = true;
  for (const fields of [{ from: { id: 9, is_bot: false } }, { from: { id: 42, is_bot: true } },
    { chat: { type: 'group', id: 42 } }, { via_bot: {} }, { forward_origin: {} },
    { business_connection_id: 'x' }]) {
    await bot.send(undefined, { photo, caption: '/video joke', ...fields });
    await bot.send('/video joke', { reply_to_message: { ...original, ...fields } });
  }
  await bot.send(undefined, { photo });
  assert.match(messages.at(-1), /trả lời ảnh.*\/video/);
  await bot.send(undefined, { photo, caption: '/video@other_bot demo' });
  for (const fields of [
    { photo: [{ file_id: 'a', file_size: 10_000_001 }] },
    { document: { file_id: 'b', mime_type: 'text/html' } },
    { photo: [{ file_id: '../x' }] }, { photo: [] },
  ]) {
    await bot.send(undefined, { caption: '/video demo', ...fields });
    assert.match(messages.at(-1), /JPEG.*10 MB/);
  }
  const count = messages.length;
  await bot.send(undefined, { photo, media_group_id: 'album', caption: '/video demo' });
  await bot.send(undefined, { photo, media_group_id: 'album' });
  assert.equal(messages.length, count + 1);
  assert.match(messages.at(-1), /album/);
  await bot.send('/video');
  const reply_to_message = { message_id: bot.state.data.brief.id };
  await bot.send(undefined, { photo, reply_to_message, caption: '/cancel' });
  assert.ok(bot.state.data.brief);
  await bot.send('/cancel');
  await bot.send(undefined, { photo, reply_to_message, caption: 'stale' });
  await bot.idle();
  assert.equal(attempts, 0);
  assert.deepEqual(calls, []);
});

test('photo caption, reply to a photo, document and forced replies use an isolated reference', async t => {
  const png = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64',
    '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', '-']);
  if (png.status !== 0) return t.skip('requires FFmpeg with PNG');
  const refs = [], ids = [];
  const { boot, config, api, calls, messages, videos } = await fixture(t, async job => {
    if (!job.hasImage) return 'VOICE_UNSUPPORTED';
    refs.push(await readFile(join(job.jobDir, 'reference.png')));
    return 'IMAGE_UNSUPPORTED';
  });
  api.downloadImage = (id, signal) => { ids.push(id); signal.throwIfAborted(); return png.stdout; };
  config.video = true;
  const bot = boot();
  await bot.send(undefined, { photo, caption: '/video@film_bot Dựng theo ảnh' });
  await bot.send('/video funny', { reply_to_message: original });
  await bot.send('/video', { reply_to_message: original });
  await bot.send(undefined, { caption: '/video', document: { file_id: 'doc', file_name: '../nefarious',
    mime_type: 'image/png' } });
  await bot.idle();
  assert.deepEqual(messages, []);
  for (const caption of ['brief', undefined]) {
    await bot.send('/video');
    const reply_to_message = { message_id: bot.state.data.brief.id };
    await bot.send(undefined, { photo, reply_to_message, caption });
    await bot.send(undefined, { photo, reply_to_message, caption: 'stale' });
    await bot.idle();
  }
  assert.deepEqual(ids, ['full', 'full', 'full', 'doc', 'full', 'full']);
  assert.deepEqual(calls.map(c => c.text), ['Dựng theo ảnh', 'funny', '', '', 'brief', '']);
  assert.equal(refs.length, 6);
  assert.ok(refs.every(bytes => bytes.subarray(0, 8).equals(png.stdout.subarray(0, 8))));
  for (const job of calls) {
    assert.ok(job.hasImage && job.mode === 'video' && !Object.hasOwn(job, 'fileId'));
    await assert.rejects(readFile(join(job.jobDir, 'reference.png')), { code: 'ENOENT' });
  }
  assert.deepEqual(videos, []);
  assert.deepEqual(bot.state.data.history, []);
  assert.doesNotMatch(messages.join(' '), /chọn \/model.*hình ảnh/);
  await bot.send('/queue');
  assert.match(messages.at(-1), /chọn \/model.*hình ảnh/);
  await bot.send('/video fresh');
  await bot.idle();
  assert.equal(calls.at(-1).hasImage, false);
});

test('queued images hold only an id; cancellation interrupts downloads and failed input never renders', async t => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const { boot, config, api, messages, logs, calls } = await fixture(t, () => gate.promise);
  config.video = true;
  const bot = boot();
  api.downloadImage = (_id, signal) => {
    started.resolve(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  await bot.send('/video busy');
  await bot.send(undefined, { photo, caption: '/video joke' });
  const {queuedAt} = bot.state.data.queues.video[0];
  assert.ok(Number.isSafeInteger(queuedAt) && queuedAt <= Date.now());
  assert.deepEqual(bot.state.data.queues.video, [{
    id: 2, mode: 'video', text: 'joke', fileId: 'full', model: '', profile: 'auto', context: [], queuedAt,
  }]);
  gate.resolve('VOICE_UNSUPPORTED');
  const pending = await started.promise;
  await bot.send('/cancel');
  await bot.idle();
  assert.ok(pending.aborted);
  api.downloadImage = () => { throw new Error('secret-url'); };
  await bot.send(undefined, { photo, caption: '/video retry' });
  await bot.idle();
  assert.deepEqual(messages, ['Đã hủy các tác vụ.']);
  api.downloadImage = () => Buffer.from('not an image');
  await bot.send(undefined, { photo, caption: '/video retry' });
  await bot.idle();
  assert.equal(messages.length, 1);
  await bot.send('/queue');
  assert.match(messages.at(-1), /#3 Video.*Không tải/);
  assert.match(messages.at(-1), /#4 Video.*xử lý được ảnh/);
  assert.equal(calls.length, 1);
  // Only the retry record needs a Telegram file_id. Never expose it or store the download URL.
  assert.equal(bot.state.data.recent[0].fileId, 'full');
  assert.doesNotMatch([...messages, ...logs].join(' '), /secret-url|full/);
  assert.doesNotMatch(JSON.stringify(bot.state.data), /secret-url/);
  const ids = [];
  api.downloadImage = id => { ids.push(id); throw new Error('not available'); };
  await bot.send('/retry 2');
  await bot.idle();
  assert.equal(messages.length, 2);
  assert.deepEqual(ids, ['full']);
  assert.equal(bot.state.data.recent.find(job => job.id === 2).fileId, undefined);
  await bot.send('/new');
  assert.doesNotMatch(JSON.stringify(bot.state.data), /full/);
});

test('known text-only models stop before a photo download or an unsupported visual check', async t => {
  const { boot, calls, messages, config } = await fixture(t);
  config.video = true;
  const bot = boot(async () => [{ id: 'writer', images: false }, { id: 'artist', images: true }]);
  await bot.send('/model writer');
  await bot.send('', { caption: '/video Film', photo: [{ file_id: 'ok' }] });
  await bot.idle();
  await bot.send('/video Film');
  await bot.idle();
  assert.equal(messages.length, 1);
  await bot.send('/queue');
  assert.match(messages.at(-1), /#1 Video.*chỉ nhận văn bản/);
  assert.match(messages.at(-1), /#2 Video.*Model duyệt chưa hỗ trợ ảnh/);
  assert.doesNotMatch(messages.at(-1), /VIDEO_REVIEW_MODEL/);
  assert.deepEqual(calls, []);
  config.reviewModel = 'artist';
  await bot.send('/video Film');
  await bot.idle();
  assert.equal(calls[0].mode, 'video');
});

test('a render timeout gets a fresh plan and a fresh deadline, an unavailable voice stops the job', async t => {
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms =>
    ms === 90 * 60_000 && !deadline.signal.aborted ? deadline.signal : timeout(ms));
  const { boot, config, calls, videos, messages } = await fixture(t, job => {
    if (!job.recovery) {
      deadline.abort();
      job.signal.throwIfAborted();
    }
    return 'VOICE_UNSUPPORTED';
  });
  config.video = true;
  const bot = boot();
  await bot.send('/video demo');
  await bot.idle();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  assert.equal(calls[1].recovery.round, 2);
  assert.equal(calls[1].recovery.failures[0].code, 'VIDEO_TIMEOUT');
  assert.equal(bot.state.data.recent[0].status, 'failed');
  assert.deepEqual([videos, messages], [[], []]);
});

test('documentary renders reviewed clips, resumes after a failed cut, edits and sends only a preview', {
  skip: !spawnSync('ffmpeg',['-filters'],{encoding:'utf8'}).stdout?.includes('drawtext') ||
    !spawnSync('ffprobe',['-protocols'],{encoding:'utf8'}).stdout?.includes(' fd'),
}, async t => {
  const { writeFile } = await import('node:fs/promises');
  const { viewer,alignment } = await import('../fixtures/replies.mjs');
  const { qualityFromEnv } = await import('../profile.mjs');
  const { readdir } = await import('node:fs/promises');
  const result = spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=256x144:r=24:d=1',
    '-c:v','libx264','-threads','1','-movflags','empty_moov+frag_keyframe','-f','mp4','-']);
  assert.equal(result.status,0);
  const parts = ['Trái','Phải'].map(visual=>({ visual, actors:false, seconds:1, narration:'',claim:'fiction',sources:[],support:[] }));
  let fail = true;
  const sessions = [];
  const { boot,config,videos,logs,calls,messages } = await fixture(t,async job=>{
    if (job.mode === 'claimReview') {
      const {parts} = JSON.parse(job.text);
      return JSON.stringify({presentation:{acceptable:true,reason:'Tựa đề không nêu sự kiện.'},
        results:parts.map(p=>({id:p.id,verdict:'fiction',reason:'Minh họa hai lối đi hư cấu.'}))});
    }
    if (job.mode === 'episode') {
      const request=JSON.parse(job.text);
      assert.equal(request.narrated,false);
      return JSON.stringify({ title:'Tập 1', thumbnailText:'Hai lối',description:'Mô phỏng',fiction:true,
        continuity:'Xanh',shortChapters:[],chapters:[{title:'Mở đầu',parts}] });
    }
    if (job.mode === 'review') return viewer(job.metrics.times.length);
    if (job.mode === 'alignment') return alignment;
    if (job.mode !== 'video') return 'Không cần nguồn';
    sessions.push(job.direction.brief+' '+job.phase);
    if (job.direction.brief==='Phải' && fail) {
      fail=false;
      throw Error('interrupted on part 2');
    }
    await writeFile(join(job.jobDir,'film.md'),'Mô phỏng đường đi');
    await writeFile(join(job.jobDir,job.phase+'.mp4'),result.stdout);
    return 'Đã dựng';
  });
  config.video=true;
  config.videoMaxPlans=1;
  config.strategyFile=join(config.dataDir,'policy.json');
  const scenePolicy = {production:{voice:'Mai'},visual:{profile:'paper-cutout'}};
  const strategy = {channels:{'Góc nhìn':{series:{paths:{videos:{
    crossroads:{strategy:{content:{angle:'Chọn một con đường'}},scenes:{'c1-p2':scenePolicy}},
  }}}}}};
  await writeFile(config.strategyFile,JSON.stringify(strategy));
  config.runtime={research:'off',imageGeneration:false,specialists:false};
  config.quality={...qualityFromEnv(),minShortSide:144,targetShortSide:144,targetFps:24,repairs:0};
  const bot=boot();
  t.after(()=>bot.stop());
  await bot.send('/video --documentary --series paths --video-id crossroads --profile editorial --silent Hai lối');
  await bot.idle();
  assert.deepEqual(sessions,['Trái draft','Trái final','Phải draft'],logs.join('\n'));
  await writeFile(config.strategyFile,'{}');
  assert.equal(videos.length,0);
  await bot.send('/retry 1');
  await bot.idle();
  assert.equal(videos.length,1,logs.join('\n'));
  assert.equal(calls.filter(j=>j.mode==='episode').length,1);
  assert.equal(sessions.filter(s=>s==='Trái draft').length,1);
  const project = bot.state.data.projects[2];
  assert.ok(project.documentary);
  assert.equal(project.series,'paths');
  assert.equal(project.strategyVideo,'crossroads');
  assert.equal(bot.state.data.recent[0].strategyPin,undefined);
  for (const job of calls.filter(j=>j.mode==='video')) {
    assert.equal(job.narrator,job.direction.brief==='Trái' ? 'Adam' : 'Mai');
    assert.equal(job.profile,'editorial');
    assert.equal(job.direction.narration,'silent');
    assert.equal(job.strategy.groups.content.angle,'Chọn một con đường');
  }
  assert.ok(calls.filter(j=>j.mode==='review').every(j=>!j.strategy && !j.sceneStrategies));
  assert.ok(calls.filter(j=>j.mode==='alignment').every(j=>j.comparison.strategy?.groups.content.angle));
  const dir=join(config.dataDir,project.folder,'release');
  const policy = JSON.parse(await readFile(join(dir,'strategy.json'),'utf8'));
  assert.equal(policy.context.video,'crossroads');
  assert.equal(policy.origins['visual.profile'],'request');
  assert.deepEqual(policy.scenes,{'c1-p2':{production:{voice:'Mai'}}});
  await writeFile(config.strategyFile,JSON.stringify(strategy));
  const preview=await readFile(join(dir,'preview.mp4'));
  assert.deepEqual(Buffer.from(await videos[0][1].arrayBuffer()),preview);
  assert.ok((await readdir(dir)).includes('master.mp4'));
  const report = JSON.parse(await readFile(join(dir,'evidence.json'),'utf8'));
  assert.equal(report.entries[1].claim,'fiction');
  assert.match(report.entries[1].assessment,/hai lối/);
  assert.equal(report.entries[1].start,1);
  await bot.send('/queue');
  assert.match(messages.at(-1),/release\/master\.mp4/);
  await bot.send('/video --edit 2 Giữ nguyên cảnh, xuất lại');
  await bot.idle();
  assert.equal(videos.length,2,logs.join('\n'));
  assert.equal(bot.state.data.projects[3].profile,'editorial');
  assert.equal(bot.state.data.projects[3].series,'paths');
  assert.equal(bot.state.data.projects[3].strategyVideo,'crossroads');
  assert.equal(sessions.length,5);
});

test('cumulative agent budget stops silently even when the director could fall back', async t => {
  const { boot, config, messages, videos } = await fixture(t, () => 'OK');
  Object.assign(config,{video:true,videoAgentCalls:1});
  const bot = boot();
  await bot.send('/video test');
  await bot.idle();
  const job = bot.state.data.recent[0];
  assert.equal(job.status,'failed');
  assert.equal(job.usage.calls,1);
  assert.equal(job.usage.plans,1);
  assert.ok(job.waitMs >= 0);
  assert.match(job.failure,/lượt gọi agent/);
  assert.deepEqual([messages,videos],[[],[]]);
  await bot.send('/queue');
  assert.match(messages.at(-1),/lượt gọi agent.*retry/);
});
