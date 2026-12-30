import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { editorialDirection, layoutWarnings } from '../editorial.mjs';
import { applyChannel, assertDuration, assertFactPolicy, loadStrategy,
  prepareStrategy, strategyReport } from '../strategy/index.mjs';
import { speechLanguage, voicePaths } from '../voice.mjs';
import { channelProfile } from './channel.mjs';
import { auditPublication, checkClaim, sourceTable } from './claims.mjs';
import { directShot, inspectPicture } from './directing.mjs';
import { audienceReport, requireClarity } from './comprehension.mjs';
import { finishEpisode } from './episode.mjs';
import { mediaDuration } from './mix.mjs';
import { analyzeReference, digest, hash, loadJSON, localFile, saveJSON, searchCatalog, subtitleStats, validateCatalog } from './media.mjs';

const run = promisify(execFile);
const scripts = fileURLToPath(new URL('../../plugins/video-engine/skills/make-video/scripts/', import.meta.url));
const visual = join(scripts, 'documentary_visuals.py');
const kinds = new Set(['chart','infographic','network','map','terminal','news','social','dispatch','oxygen','robot-hall','council','crowd','stock']);
const check = (ok, field) => { if (!ok) throw Error('Invalid episode field ' + field); };
const text = s => typeof s === 'string' && !!s.trim() && !s.includes('\0');
const seconds = n => Number.isFinite(n) && n >= 0.25 && n <= 600;

async function readEpisode(file) {
  const episode = await loadJSON(file);
  if (episode.catalog) {
    const catalog = await loadJSON(await localFile(dirname(resolve(file)),episode.catalog));
    episode.assets = [...(episode.assets ?? []),...catalog.assets];
  }
  return episode;
}

// Explicit CLI inputs belong to the operator. Paths from the episode itself
// must be regular files inside the project, just like its asset catalog.
async function loadPlan(file, options) {
  const root = dirname(resolve(file)), episode = await readEpisode(file);
  const raw = episode.channel ? await loadJSON(await localFile(root,episode.channel)) : {};
  const profile = channelProfile(raw);
  const input = (flag, path) => {
    if (flag !== undefined) {
      check(text(flag),'strategy/history path');
      return resolve(flag);
    }
    return path === undefined ? undefined : localFile(root,path);
  };
  const policy = await loadStrategy({
    channel:profile.name, series:options.series ?? episode.series, video:episode.id,
    configFile:await input(options.strategy,episode.strategy),
    historyFile:await input(options.history,episode.history),
    channelVoice:raw.voice,
  });
  const channel = applyChannel(profile,policy.snapshot);
  const plan = planEpisode(episode,channel.language,policy,options.trial);
  return { root, episode, channel, plan, policy };
}

export function planEpisode(episode, language = 'vi', policy, trials = []) {
  const table = sourceTable(episode.sourceRecords);
  check(text(episode.id) && /^[a-zA-Z0-9_-]+$/.test(episode.id) && text(episode.title), 'id/title');
  policy ??= prepareStrategy({channel:channelProfile().name,series:episode.series,video:episode.id});
  const { snapshot } = policy;
  const catalog = validateCatalog(episode.assets);
  check(Array.isArray(episode.chapters) && episode.chapters.length > 0 && episode.chapters.length <= 120, 'chapters');
  const cuts = [], ids = new Set(), beats = [];
  const directed = episode.chapters.some(section => Array.isArray(section.shots) &&
    section.shots.some(shot => shot?.beat !== undefined || shot?.variants !== undefined));
  let minimumSeconds = 0;
  for (const [chapter, section] of episode.chapters.entries()) {
    check(text(section.title) && Array.isArray(section.shots) && section.shots.length, 'chapter');
    for (const input of section.shots) {
      check(cuts.length < 3000, 'too many shots');
      check(text(input.id) && kinds.has(input.kind), 'shot.id/kind');
      const scene = policy.forScene(input.id);
      const {shot,beat} = directed ? directShot(input,scene,beats.at(-1),kinds) : {shot:input};
      if (beat) beats.push(beat);
      const id = scene.context.scene;
      check(!ids.has(id), 'shot.id');
      ids.add(id);
      check(shot.seconds === undefined || seconds(shot.seconds), 'shot.seconds');
      check(shot.say === undefined || (text(shot.say) && !/[\r\n]/.test(shot.say) && shot.say.length <= 1200), 'shot.say');
      check(shot.voice === undefined || text(shot.voice), 'shot.voice');
      check(shot.say || shot.voice || shot.seconds !== undefined, 'shot timing');
      check(shot.offset === undefined || (Number.isFinite(shot.offset) && shot.offset >= 0), 'shot.offset');
      check(shot.kind !== 'stock' || catalog.has(shot.asset), 'stock asset');
      if (shot.claim === 'fact') {
        const fields = { chart:['labels','values'],infographic:['labels','values'],map:['points'],
          network:['nodes'],oxygen:['lines'],terminal:['lines'],news:['author','body'],social:['author','body'] };
        check((fields[shot.kind] ?? []).every(key => shot.data?.[key]?.length),'factual visual data');
      }
      const approved = {...shot,id,...checkClaim(shot,table,{fiction:episode.fiction,language,cli:true})};
      assertFactPolicy(approved,table,scene);
      assertDuration(shot.seconds ?? 0,scene);
      minimumSeconds += shot.seconds ?? 0;
      cuts.push({chapter, title:section.title, shot:approved});
    }
  }
  minimumSeconds = Number(minimumSeconds.toFixed(6));
  assertDuration(minimumSeconds,snapshot);
  const { shorts = [], shortChapters = [] } = episode;
  check(Array.isArray(shorts) && shorts.length <= 20, 'shorts');
  check(Array.isArray(shortChapters) && shortChapters.every(i =>
    Number.isInteger(i) && i >= 0 && i < episode.chapters.length), 'shortChapters');
  // Preserve explicit clip lists from older projects unless the operator
  // set a limit. Deduplicate chapter numbers before counting clips.
  const limit = snapshot.origins['growth.maxShorts'] === 'default' ? undefined : snapshot.groups.growth.maxShorts;
  const clips = {shorts:shorts.slice(0,limit), shortChapters:[...new Set(shortChapters)].slice(0,limit)};
  const inputs = cuts.map(({chapter,shot}) => ({...shot,chapter}));
  const publication = auditPublication({...episode,...clips},inputs,{language});
  const comprehension = audienceReport({...episode,...clips},inputs,{language,policy});
  requireClarity(comprehension);
  const credits = new Set(episode.credits ?? []);
  for (const {shot} of cuts) {
    for (const url of shot.sources ?? []) credits.add(url);
    if (shot.kind === 'stock') {
      const a = catalog.get(shot.asset);
      credits.add([a.title ?? a.id, a.author, a.license, a.source, a.changes].filter(Boolean).join(' · '));
    }
  }
  return { cuts, catalog, credits: [...credits], minimumSeconds, clips, publication, comprehension,
    strategy:strategyReport(policy,[...ids],{trials}),
    direction: { ...editorialDirection('explainer',false,cuts.some(({shot}) => shot.say || shot.voice)),
      ...(directed && {beats}) },
    layoutWarnings: layoutWarnings(cuts) };
}

async function renderCut(cut, ctx, scene) {
  const { root, cache, settings, catalog, signal, renderer } = ctx;
  const channel = applyChannel(ctx.channel,scene);
  const { width, height, fps, device } = settings;
  const { shot, chapter, title } = cut;
  signal.throwIfAborted();
  const asset = shot.kind === 'stock' ? await localFile(root, catalog.get(shot.asset).file) : undefined;
  const geo = shot.data?.geojson ? await localFile(root, shot.data.geojson) : undefined;
  const wav = shot.voice ? await localFile(root, shot.voice) : undefined;
  const deps = await Promise.all([asset,geo,wav].map(p => p && digest(p,signal)));
  // With the same source and render settings, a completed worker cut is
  // usable on a CPU coordinator even if Cycles ran on a GPU.
  const autoVoice = !wav && !!shot.say;
  const key = hash({ renderer, settings:{...settings,device:undefined}, shot, deps,
    accent:asset ? undefined : channel.colors.accent,
    voice:autoVoice ? {preset:channel.voice,language:speechLanguage(channel.language),backend:ctx.voicePaths.backend} : undefined });
  const path = join(cache, key);
  const stored = async (hit) => {
    const meta = await loadJSON(join(path,'cut.json'));
    const file = join(path,'image.mp4');
    check(meta.video === await digest(file,signal), 'cached video');
    const voice = autoVoice ? join(path,'voice','00.wav') : wav;
    let spoken;
    if (autoVoice) {
      check(meta.voice === await digest(voice,signal), 'cached voice');
      spoken = await readFile(join(path,'voice','00.spoken.txt'),'utf8');
      check(text(spoken) && hash(spoken) === meta.transcript, 'cached transcript');
    }
    // A stricter budget also applies during --assemble. Probe cached video
    // when a limit is active instead of relying on an old timing estimate.
    const frames = hit && (ctx.limit || scene.groups.production.maxSeconds)
      ? Math.round(await mediaDuration(file,signal) * fps) : meta.frames;
    check(Number.isSafeInteger(frames) && frames > 0, 'cached frame count');
    return { path:file, voice, title, chapter, id:shot.id, asset:shot.asset, frames,
      claim:shot.claim, sources:shot.sources, support:shot.support,
      point:{kind:shot.kind, title:shot.title, data:shot.data}, lines:shot.say, spoken, cues:shot.say ? [{start:0, end:meta.spoken, text:shot.say}] : undefined, hit, key };
  };
  try { return await stored(true); }
  catch (error) {
    signal.throwIfAborted();
    if (error.code && error.code !== 'ENOENT') throw error;
  }
  if (ctx.assemble) throw Error('Missing or stale shot ' + shot.id + '. Render its shard before assembling.');
  const temp = await mkdtemp(join(cache,'.working-'));
  const opts = { cwd:temp, signal, maxBuffer:4*1024**2,
    env:{ PATH:process.env.PATH, LANG:'C.UTF-8', HOME:temp, TMPDIR:temp, PYTHONDONTWRITEBYTECODE:'1' } };
  try {
    let voice = wav;
    if (autoVoice) {
      const paths = ctx.voicePaths;
      await writeFile(join(temp,'lines.txt'), shot.say + '\n');
      await run(paths.python, ['-I','-B',paths.script,'--offline','--models',paths.models,'--backend',paths.backend,'--voice',channel.voice,
        '--language',speechLanguage(channel.language)], opts);
      voice = join(temp,'voice','00.wav');
    }
    const spoken = voice && await mediaDuration(voice,signal);
    const duration = Math.ceil(Math.max(shot.seconds ?? 0, spoken ?? 0) * fps) / fps;
    check(seconds(duration), 'voice duration');
    assertDuration(duration,scene);
    const file = join(temp,'image.mp4');
    if (asset) {
      const offset = shot.offset ?? 0;
      check(await mediaDuration(asset,signal) + 0.025 >= offset + duration, 'stock shorter than shot');
      await run('ffmpeg', ['-v','error','-nostdin','-threads','2','-protocol_whitelist','file','-f','mov',
        '-enable_drefs','0','-ss',String(offset),'-i',asset,'-t',String(duration),'-map','0:v:0','-an',
        '-vf','scale='+width+':'+height+':force_original_aspect_ratio=increase,crop='+width+':'+height+',setsar=1,fps='+fps,
        '-c:v','libx264','-crf','17','-pix_fmt','yuv420p','-threads','2',file],opts);
    } else {
      const data = {accent:channel.colors.accent,...shot.data};
      if (geo) {
        await copyFile(geo,join(temp,'map.geojson'));
        data.geojson = 'map.geojson';
      }
      await saveJSON(join(temp,'data.json'),data);
      await run('python3',['-B',visual,'--kind',shot.kind,'--output',file,
        '--seconds',String(duration),'--width',String(width),'--height',String(height),
        '--fps',String(fps),'--title',shot.title ?? '','--data',join(temp,'data.json'),
        '--device',device, ...(settings.draft ? ['--samples','1'] : [])],opts);
    }
    const measured = await mediaDuration(file,signal);
    check(Math.abs(measured - duration) <= 1/fps + .01, 'render duration');
    await saveJSON(join(temp,'cut.json'),{video:await digest(file,signal), spoken, frames:Math.round(measured * fps),
      transcript:autoVoice ? hash(await readFile(join(temp,'voice','00.spoken.txt'),'utf8')) : undefined,
      voice:autoVoice ? await digest(voice,signal) : undefined});
    await rm(path,{recursive:true,force:true});
    await rename(temp,path);
    return await stored(false);
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
}

// The CLI is for trusted local projects. A bot cannot submit filesystem paths,
// command names, publication requests or render settings through this entry.
export async function renderEpisode(file, options = {}) {
  const started = performance.now();
  const { out, draft=false, workers=1, device='cpu', shard, assemble=false,
    signal=new AbortController().signal, onStage=()=>{} } = options;
  signal.throwIfAborted();
  const {root,episode,channel,plan,policy} = await loadPlan(file,options);
  const {catalog,credits,direction,layoutWarnings,strategy,clips} = plan;
  let cuts = plan.cuts;
  if (shard !== undefined) {
    check(!assemble && /^[1-9]\d*\/[1-9]\d*$/.test(shard),'shard');
    const [number,count] = shard.split('/').map(Number);
    check(number <= count && count <= cuts.length,'shard count');
    cuts = cuts.filter((_,i) => i % count === number-1);
  }
  check(Number.isInteger(workers) && workers >= 1 && workers <= 8 && ['cpu','gpu'].includes(device), 'workers/device');
  const scenes = cuts.map(({shot}) => policy.forScene(shot.id));
  const { maxWorkers, maxSeconds } = policy.snapshot.groups.production;
  const concurrency = Math.min(workers, cuts.length, maxWorkers, ...scenes.map(s => s.groups.production.maxWorkers));
  const width = draft ? 640 : episode.width ?? 1920;
  const height = draft ? 360 : episode.height ?? 1080;
  const fps = draft ? 15 : episode.fps ?? 30;
  check(Number.isInteger(fps) && fps >= 8 && fps <= 60 && [width,height].every(n =>
    Number.isInteger(n) && n % 2 === 0) && width >= 160 && width <= 3840 && height >= 90 && height <= 2160, 'video format');
  const settings = {width,height,fps,draft,device};
  const dir = resolve(out ?? join(root,'build',episode.id),draft ? 'draft' : 'release');
  const cache = join(dir,'.cache');
  await mkdir(cache,{recursive:true});
  const music = episode.music && await localFile(root,episode.music);
  const effects = await Promise.all((episode.effects ?? []).map(async effect =>
    ({ ...effect, path:await localFile(root,effect.file) })));
  const voice = voicePaths();
  const renderer = await Promise.all([fileURLToPath(import.meta.url),visual,join(scripts,'documentary_blender.py'),join(scripts,'blender_scene.py'),
    voice.script].map(p => digest(p,signal)));
  const controller = new AbortController();
  const ctx = {root,cache,channel,settings,catalog,renderer,assemble,limit:maxSeconds,voicePaths:voice,
    signal:AbortSignal.any([signal,controller.signal])};
  const inputs = Array(cuts.length);
  let cursor = 0;
  async function worker() {
    while (cursor < inputs.length) {
      const i = cursor++;
      try {
        inputs[i] = await renderCut(cuts[i],ctx,scenes[i]);
        assertDuration(inputs[i].frames / fps,scenes[i]);
        onStage(inputs[i].id, inputs[i].hit ? 'cached' : 'rendered');
      } catch (err) {
        if (!controller.signal.aborted) controller.abort(err);
        throw err;
      }
    }
  }
  await Promise.allSettled(Array.from({length:concurrency},worker));
  ctx.signal.throwIfAborted();
  assertDuration(inputs.reduce((total, input) => total + input.frames, 0) / fps,policy.snapshot);
  if (shard) return {shard,elapsedMs:Math.round(performance.now()-started),shots:inputs.map(({id,hit})=>({id,hit}))};
  const pictureQA = join(dir,'picture-qa.json');
  const checkPicture = async ({master,chapters}) => {
    if (!direction.beats) return;
    const audit = await inspectPicture({master,chapters,beats:direction.beats,fps,signal});
    if (audit.issues.length) {
      await saveJSON(join(dir,'picture-rejection.json'),audit);
      throw Error('Studio direction: review motion or continuity in ' + audit.issues.join(', '));
    }
    await saveJSON(join(dirname(master),'picture-qa.json'),audit);
  };
  const result = await finishEpisode({dir,inputs,episode:{...episode,...clips,credits},channel,strategy,checkPicture,
    signal,music,effects,width,height,fps});
  const cached = inputs.filter(i => i.hit).length;
  const elapsedMs = Math.round(performance.now()-started);
  await saveJSON(join(dir,'production.json'),{ settings:{...settings,workers:concurrency}, channel, strategy,
    episode:episode.id, releaseHash:hash(await loadJSON(result.metadata)), direction, layoutWarnings, elapsedMs,
    shots:inputs.map(({id,key,hit})=>({id,key,hit})), credits, cached });
  return { ...result,cached,elapsedMs,layoutWarnings,...(direction.beats && {pictureQA}) };
}

if (import.meta.main) {
  try {
    const {values,positionals:[action,file,...rest]} = parseArgs({ allowPositionals:true,
      options:{out:{type:'string'}, captions:{type:'string'}, workers:{type:'string'}, device:{type:'string'},
        strategy:{type:'string'}, history:{type:'string'}, series:{type:'string'}, trial:{type:'string',multiple:true},
        shard:{type:'string'}, assemble:{type:'boolean'}, draft:{type:'boolean'}} });
    const controller = new AbortController();
    for (const s of ['SIGINT','SIGTERM']) process.once(s,()=>controller.abort());
    const { signal } = controller;
    let result;
    if (action === 'render' && file) result = await renderEpisode(file, { ...values,
      workers:Number(values.workers ?? 1),signal,onStage:(id,status)=>console.error(status,id) });
    else if (action === 'inspect' && file) {
      result = await analyzeReference(file,signal);
      if (values.captions) result.subtitles=subtitleStats(await readFile(values.captions,'utf8'));
      if (values.out) await saveJSON(resolve(values.out),result);
    } else if (action === 'search' && file) result = searchCatalog((await readEpisode(file)).assets,rest.join(' '));
    else if (action === 'plan' && file) {
      const {plan} = await loadPlan(file,values);
      const {cuts,credits,direction,layoutWarnings,strategy,minimumSeconds,clips} = plan;
      const claims = Object.fromEntries(['fact','hypothesis','fiction'].map(c =>
        [c,cuts.filter(({shot}) => shot.claim===c).length]));
      result = { shots:cuts.length, credits, publication:plan.publication, comprehension:plan.comprehension, chapters:cuts.at(-1).chapter+1, claims, direction, layoutWarnings,
        minimumSeconds, shorts:clips.shorts.length || clips.shortChapters.length, strategy };
    } else throw Error('studio render|plan|search <episode.json> or studio inspect <local.mp4>');
    console.log(JSON.stringify(result,null,2));
  } catch (error) {
    console.error(error.message, error.stderr?.slice(-1500) ?? '');
    process.exitCode = 1;
  }
}
