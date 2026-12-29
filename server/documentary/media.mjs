import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath, writeFile, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function digest(path, signal) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) h.update(chunk);
  return h.digest('hex');
}

export async function saveJSON(path, value) {
  const part = path + '.' + randomUUID() + '.tmp';
  await writeFile(part, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(part, path);
}

export async function loadJSON(path, limit = 4 * 1024 ** 2) {
  const stat = await lstat(path);
  if (!stat.isFile() || !stat.size || stat.size > limit) throw Error('Invalid JSON file ' + path);
  return JSON.parse(await readFile(path, 'utf8'));
}

// Only local regular files in the episode directory. Web URLs describe
// provenance and are never input paths for ffmpeg or the render agent.
export async function localFile(root, name) {
  if (typeof name !== 'string' || !name.trim() || /[\x00-\x1f]/.test(name)) throw Error('Invalid local media name');
  const base = await realpath(root);
  const path = await realpath(resolve(base, name));
  if (!path.startsWith(base + sep) || !(await lstat(path)).isFile()) throw Error('Media outside project');
  return path;
}

export function validateCatalog(list = []) {
  if (!Array.isArray(list)) throw Error('Expected an asset catalog');
  const catalog = new Map();
  for (const item of list) {
    if (!item || !/^[A-Za-z0-9_-]{1,80}$/.test(item.id ?? '') || catalog.has(item.id) ||
        !['file','author','license','source'].every(k => typeof item[k] === 'string' && item[k].trim()) ||
        (item.tags && (!Array.isArray(item.tags) || item.tags.some(t => typeof t !== 'string')))) {
      throw Error('Each asset needs a unique id, file, author, license and source');
    }
    catalog.set(item.id, item);
  }
  return catalog;
}

export function searchCatalog(list, query) {
  const terms = query.normalize('NFC').toLowerCase().split(/\s+/u).filter(Boolean);
  return [...validateCatalog(list).values()].filter(item => {
    const haystack = [item.id, item.author, ...(item.tags ?? [])].join(' ').normalize('NFC').toLowerCase();
    return terms.every(t => haystack.includes(t));
  });
}

// A reference is measured locally. Sampled cuts are estimates, not a shot list
// or a claim to have identified a speaker, style, narrative or licensed assets.
export async function analyzeReference(file, signal) {
  const path = await realpath(file);
  if (!(await lstat(path)).isFile()) throw Error('Expected local reference file');
  const args = ['-v','error','-protocol_whitelist','file','-f','mov','-i',path];
  const probe = await run('ffprobe', [...args, '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate:format=duration','-of','json'], {signal});
  const { streams, format } = JSON.parse(probe.stdout);
  const video = streams.find(s => s.codec_type === 'video');
  const duration = Number(format.duration);
  if (!video || !(duration > 0 && duration <= 10800)) throw Error('Expected MP4 up to three hours');
  const hz = 2, pixels = 48 * 27, stride = pixels * 3;
  const { stdout } = await run('ffmpeg', ['-nostdin', ...args, '-an','-vf','fps=2,scale=48:27:flags=area,format=rgb24',
    '-frames:v','21600','-f','rawvideo','pipe:1'], { signal, encoding:'buffer', maxBuffer: 90 * 1024 ** 2 });
  const frames = Math.floor(stdout.length / stride);
  if (!frames) throw Error('No sampled frames');
  const cuts = [], changes = [], colors = new Map();
  let luminance = 0, movement = 0;
  for (let f=0; f<frames; f++) {
    let diff = 0;
    for (let i=f*stride; i<(f+1)*stride; i+=3) {
      const r = stdout[i], g = stdout[i+1], b = stdout[i+2];
      const key = (r & 224) * 65536 + (g & 224) * 256 + (b & 224) + 0x101010;
      colors.set(key, (colors.get(key) ?? 0) + 1);
      luminance += 0.2126*r + 0.7152*g + 0.0722*b;
      if (f) for (let j=i; j<i+3; j++) diff += Math.abs(stdout[j] - stdout[j-stride]);
    }
    movement += diff / stride;
    changes.push(diff / stride);
  }
  // Contrast against neighbouring samples catches a cut between dark
  // interfaces without treating every frame of a pan as a new shot.
  for (let i=1; i<changes.length; i++) {
    const neighbours = changes.slice(Math.max(0,i-4),i).concat(changes.slice(i+1,i+5)).sort((a,b)=>a-b);
    const typical = neighbours[Math.floor(neighbours.length/2)] ?? 0;
    if (changes[i] > Math.max(6, Math.min(48, 3*typical)) &&
        changes[i] > changes[i-1] && changes[i] >= (changes[i+1] ?? 0)) cuts.push(i / hz);
  }
  const palette = [...colors.entries()].sort((a,b) => b[1]-a[1]).slice(0,6)
    .map(([code, n]) => ({color:'#'+code.toString(16).padStart(6,'0'), share:+(n/(frames*pixels)).toFixed(3)}));
  const hasAudio = streams.some(s => s.codec_type === 'audio');
  const silence = [];
  if (hasAudio) {
    const { stderr } = await run('ffmpeg', ['-nostdin',...args,'-v','info','-vn','-af',
      'silencedetect=noise=-36dB:d=0.45','-f','null','-'], {signal,maxBuffer:8*1024**2});
    for (const m of stderr.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)) {
      silence.push({start:Math.max(0,+m[1]-m[2]),end:+m[1]});
    }
  }
  return { width:video.width, height:video.height, fps:video.avg_frame_rate, duration, hasAudio,
    sampleHz:hz, estimatedCuts:cuts, meanShotSeconds:+(duration/(cuts.length+1)).toFixed(2),
    meanLuminance:Math.round(luminance/(frames*pixels)), meanDelta:+(movement/Math.max(1,frames-1)).toFixed(2),
    palette, silence };
}

// Only use an operator-supplied subtitle track. Ignore cue numbers, timing and
// formatting when estimating reading density. Expose no dialogue in the report.
export function subtitleStats(srt) {
  const time = (h,m,s,ms) => Number(h)*3600 + Number(m)*60 + Number(s) + Number(ms)/1000;
  const cues = [];
  for (const group of srt.replaceAll('\r','').split(/\n\s*\n/u)) {
    const m = group.match(/^(\d{2}):(\d\d):(\d\d)[,.](\d{3})\s+-->\s+(\d{2}):(\d\d):(\d\d)[,.](\d{3}).*$/m);
    if (!m) continue;
    const start=time(...m.slice(1,5)), end=time(...m.slice(5));
    const body=group.slice(m.index+m[0].length).replace(/<[^>]*>|\[[^\]]*\]/gu,' ').trim();
    if (body && end > start) cues.push({start,end,units:body.split(/\s+/u).length});
  }
  if (!cues.length) throw Error('No valid SRT subtitles');
  const units=cues.reduce((n,c)=>n+c.units,0);
  const seconds=cues.reduce((n,c)=>n+c.end-c.start,0);
  return { cues:cues.length, units, unitsPerCaptionMinute:Math.round(units*60/seconds),
    meanCueSeconds:+(seconds/cues.length).toFixed(2) };
}

// Optional editorial inputs are pinned by the operator, never read from URLs
// or the Telegram request. Share only aggregate measurements and editorial notes.
export async function editorialContext(name, env=process.env) {
  const context={};
  if (env.VIDEO_REFERENCE_REPORT) {
    const report=await loadJSON(env.VIDEO_REFERENCE_REPORT);
    const {width,height,fps,duration,meanShotSeconds,meanLuminance,meanDelta,subtitles}=report;
    if (![width,height,duration,meanShotSeconds].every(n=>Number.isFinite(n) && n>0) ||
        !Array.isArray(report.palette)) throw Error('Invalid video reference');
    context.reference={width,height,fps,duration,meanShotSeconds,meanLuminance,meanDelta,
      palette:report.palette.slice(0,6),subtitles,pauses:report.silence?.length};
  }
  if (env.VIDEO_CHANNEL_HISTORY) {
    const history=await loadJSON(env.VIDEO_CHANNEL_HISTORY);
    if (history.channel!==name || !Array.isArray(history.episodes)) throw Error('Wrong channel history');
    context.previousEpisodes=history.episodes.slice(0,8).map(({title,duration,suggestions})=>({
      title,duration,suggestions:suggestions?.slice(0,2).map(s=>s.review)
    }));
  }
  if (JSON.stringify(context).length>16000) throw Error('Oversized editorial context');
  return context;
}
