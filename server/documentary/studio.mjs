import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { editorialDirection, layoutWarnings } from '../editorial.mjs';
import { speechLanguage, voicePaths } from '../voice.mjs';
import { loadChannel } from './channel.mjs';
import { checkClaim, sourceTable } from './claims.mjs';
import { finishEpisode } from './episode.mjs';
import { mediaDuration } from './mix.mjs';
import { analyzeReference, digest, hash, loadJSON, localFile, saveJSON, searchCatalog, subtitleStats, validateCatalog } from './media.mjs';

const run = promisify(execFile);
const scripts = fileURLToPath(new URL('../../plugins/video-engine/skills/make-video/scripts/', import.meta.url));
const visual = join(scripts, 'documentary_visuals.py');
const kinds = new Set(['chart','infographic','network','map','terminal','news','social','robot-hall','council','crowd','stock']);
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

async function loadEpisodeChannel(root,episode) {
  return loadChannel(episode.channel ? await localFile(root,episode.channel) : undefined);
}

export function planEpisode(episode, language = 'vi') {
  const table = sourceTable(episode.sourceRecords);
  check(text(episode.id) && /^[a-zA-Z0-9_-]+$/.test(episode.id) && text(episode.title), 'id/title');
  const catalog = validateCatalog(episode.assets);
  check(Array.isArray(episode.chapters) && episode.chapters.length > 0 && episode.chapters.length <= 120, 'chapters');
  const cuts = [], ids = new Set();
  for (const [chapter, section] of episode.chapters.entries()) {
    check(text(section.title) && Array.isArray(section.shots) && section.shots.length, 'chapter');
    for (const shot of section.shots) {
      check(text(shot.id) && !ids.has(shot.id) && kinds.has(shot.kind), 'shot.id/kind');
      ids.add(shot.id);
      check(shot.seconds === undefined || seconds(shot.seconds), 'shot.seconds');
      check(shot.say === undefined || (text(shot.say) && !/[\r\n]/.test(shot.say) && shot.say.length <= 1200), 'shot.say');
      check(shot.voice === undefined || text(shot.voice), 'shot.voice');
      check(shot.say || shot.voice || shot.seconds !== undefined, 'shot timing');
      check(shot.offset === undefined || (Number.isFinite(shot.offset) && shot.offset >= 0), 'shot.offset');
      check(shot.kind !== 'stock' || catalog.has(shot.asset), 'stock asset');
      if (shot.claim === 'fact') {
        const fields = { chart:['labels','values'],infographic:['labels','values'],map:['points'],
          network:['nodes'],terminal:['lines'],news:['author','body'],social:['author','body'] };
        check((fields[shot.kind] ?? []).every(key => shot.data?.[key]?.length),'factual visual data');
      }
      const editorial = checkClaim(shot,table,{fiction:episode.fiction,language,cli:true});
      cuts.push({chapter, title:section.title, shot:{...shot,...editorial}});
    }
  }
  check(cuts.length <= 3000, 'too many shots');
  if (episode.shortChapters) check(episode.shortChapters.every(i =>
    Number.isInteger(i) && i >= 0 && i < episode.chapters.length), 'shortChapters');
  const credits = new Set(episode.credits ?? []);
  for (const {shot} of cuts) {
    for (const url of shot.sources ?? []) credits.add(url);
    if (shot.kind === 'stock') {
      const a = catalog.get(shot.asset);
      credits.add([a.title ?? a.id, a.author, a.license, a.source, a.changes].filter(Boolean).join(' · '));
    }
  }
  return { cuts, catalog, credits: [...credits],
    direction: editorialDirection('explainer',false,cuts.some(({shot}) => shot.say || shot.voice)),
    layoutWarnings: layoutWarnings(cuts) };
}

async function renderCut(cut, ctx) {
  const { root, cache, settings, channel, catalog, signal, renderer } = ctx;
  const { width, height, fps, device } = settings;
  const { shot, chapter, title } = cut;
  signal.throwIfAborted();
  const asset = shot.kind === 'stock' ? await localFile(root, catalog.get(shot.asset).file) : undefined;
  const geo = shot.data?.geojson ? await localFile(root, shot.data.geojson) : undefined;
  const wav = shot.voice ? await localFile(root, shot.voice) : undefined;
  const deps = await Promise.all([asset,geo,wav].map(p => p && digest(p,signal)));
  // With the same source and render settings, a completed worker cut is
  // usable on a CPU coordinator even if Cycles ran on a GPU.
  const key = hash({ renderer, settings:{...settings,device:undefined}, shot, channel, deps });
  const path = join(cache, key);
  const autoVoice = !wav && !!shot.say;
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
    return { path:file, voice, title, chapter, id:shot.id, asset:shot.asset,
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
      const paths = voicePaths();
      await writeFile(join(temp,'lines.txt'), shot.say + '\n');
      await run(paths.python, ['-I','-B',paths.script,'--offline','--models',paths.models,'--voice',channel.voice,
        '--language',speechLanguage(channel.language)], opts);
      voice = join(temp,'voice','00.wav');
    }
    const spoken = voice && await mediaDuration(voice,signal);
    const duration = Math.ceil(Math.max(shot.seconds ?? 0, spoken ?? 0) * fps) / fps;
    check(seconds(duration), 'voice duration');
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
    check(Math.abs(await mediaDuration(file,signal) - duration) <= 1/fps + .01, 'render duration');
    await saveJSON(join(temp,'cut.json'),{video:await digest(file,signal), spoken,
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
export async function renderEpisode(file, { out, draft=false, workers=1, device='cpu', shard, assemble=false,
  signal=new AbortController().signal, onStage=()=>{} } = {}) {
  const root = dirname(resolve(file)), episode = await readEpisode(file);
  const channel = await loadEpisodeChannel(root,episode);
  const plan = planEpisode(episode,channel.language);
  const {catalog,credits,direction,layoutWarnings} = plan;
  let cuts = plan.cuts;
  if (shard !== undefined) {
    check(!assemble && /^[1-9]\d*\/[1-9]\d*$/.test(shard),'shard');
    const [number,count] = shard.split('/').map(Number);
    check(number <= count && count <= cuts.length,'shard count');
    cuts = cuts.filter((_,i) => i % count === number-1);
  }
  check(Number.isInteger(workers) && workers >= 1 && workers <= 8 && ['cpu','gpu'].includes(device), 'workers/device');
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
  const renderer = await Promise.all([fileURLToPath(import.meta.url),visual,join(scripts,'documentary_blender.py'),join(scripts,'blender_scene.py'),
    voicePaths().script].map(p => digest(p,signal)));
  const controller = new AbortController();
  const ctx = {root,cache,channel,settings,catalog,renderer,assemble,signal:AbortSignal.any([signal,controller.signal])};
  const inputs = Array(cuts.length);
  let cursor = 0;
  async function worker() {
    while (cursor < inputs.length) {
      const i = cursor++;
      try {
        inputs[i] = await renderCut(cuts[i],ctx);
        onStage(inputs[i].id, inputs[i].hit ? 'cached' : 'rendered');
      } catch (err) {
        if (!controller.signal.aborted) controller.abort(err);
        throw err;
      }
    }
  }
  await Promise.allSettled(Array.from({length:Math.min(workers,inputs.length)},worker));
  ctx.signal.throwIfAborted();
  if (shard) return {shard,shots:inputs.map(({id,hit})=>({id,hit}))};
  const result = await finishEpisode({dir,inputs,episode:{...episode,credits},channel,signal,music,effects,width,height,fps});
  const cached = inputs.filter(i => i.hit).length;
  await saveJSON(join(dir,'production.json'),{ settings, channel, episode:episode.id, direction, layoutWarnings,
    shots:inputs.map(({id,key,hit})=>({id,key,hit})), credits, cached });
  return { ...result,cached,layoutWarnings };
}

if (import.meta.main) {
  try {
    const {values,positionals:[action,file,...rest]} = parseArgs({ allowPositionals:true,
      options:{out:{type:'string'}, captions:{type:'string'}, workers:{type:'string'}, device:{type:'string'}, shard:{type:'string'}, assemble:{type:'boolean'}, draft:{type:'boolean'}} });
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
      const episode = await readEpisode(file);
      const channel = await loadEpisodeChannel(dirname(resolve(file)),episode);
      const { cuts,credits,direction,layoutWarnings } = planEpisode(episode,channel.language);
      const claims = Object.fromEntries(['fact','hypothesis','fiction'].map(c =>
        [c,cuts.filter(({shot}) => shot.claim===c).length]));
      result = { shots:cuts.length, credits, chapters:cuts.at(-1).chapter+1, claims, direction, layoutWarnings };
    } else throw Error('studio render|plan|search <episode.json> or studio inspect <local.mp4>');
    console.log(JSON.stringify(result,null,2));
  } catch (error) {
    console.error(error.message, error.stderr?.slice(-1500) ?? '');
    process.exitCode = 1;
  }
}
