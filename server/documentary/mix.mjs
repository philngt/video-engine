// The operator stages input paths. Never put them in the filter graph or concat list.
// Normalize in a private directory. Only publish outputs after decoding both exports.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { publicLink } from '../research.mjs';
import { auditSpeech, checkSubtitles } from './speech-audit.mjs';

const run = promisify(execFile);
const clock = 48000;
const previewLimit = 50_000_000;
const options = signal => ({
  signal, env: { PATH: process.env.PATH, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
  maxBuffer: 2 * 1024 ** 2, killSignal: 'SIGKILL', windowsHide: true,
});

function check(ok, reason) {
  if (!ok) throw new Error('Episode mix: ' + reason);
}

function source(path) {
  check(isAbsolute(path), 'requires absolute media paths');
  const format = {
    '.mp4': 'mov', '.m4a': 'mov', '.mov': 'mov', '.wav': 'wav',
    '.mp3': 'mp3', '.ogg': 'ogg', '.flac': 'flac', '.aac': 'aac',
  }[extname(path).toLowerCase()];
  check(format, 'unsupported media type');
  return ['-threads', '2', '-protocol_whitelist', 'file', '-f', format,
    ...(format === 'mov' ? ['-enable_drefs', '0'] : []), '-i', path];
}

async function probe(path, signal) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_data_hash', 'sha256', '-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,duration,nb_frames,r_frame_rate,' +
      'avg_frame_rate,extradata_hash,pix_fmt,start_time,sample_aspect_ratio:stream_side_data=rotation:' +
      'stream_disposition=default:stream_tags=language',
    '-of', 'json', ...source(path),
  ], options(signal));
  const { streams, format } = JSON.parse(stdout);
  const video = streams.find(s => s.codec_type === 'video');
  const audio = streams.find(s => s.codec_type === 'audio');
  const duration = Number(video?.duration ?? audio?.duration ?? format.duration);
  check(Number.isFinite(duration) && duration > 0, 'invalid media duration');
  return { video, audio, duration, subtitles: streams.filter(s => s.codec_type === 'subtitle') };
}

export async function mediaDuration(path, signal) {
  return (await probe(path, signal)).duration;
}

async function ffmpeg(args, signal, measure = false) {
  const { stderr } = await run('ffmpeg', [
    '-hide_banner', '-nostdin', '-nostats', '-v', measure ? 'info' : 'error',
    '-xerror', '-filter_threads', '2', '-filter_complex_threads', '2', ...args,
  ], options(signal));
  if (measure) return Number(stderr.match(/max_volume:\s*(-?[\d.]+) dB/)?.[1]);
}

const seconds = n => Number(n.toFixed(6));
const timestamp = ms => {
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return fields.map(x => String(x).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0');
};

function timed(items, start, length, type) {
  let cursor = 0;
  return items.map(item => {
    const { start: a, end: b } = item;
    check(Number.isFinite(a) && Number.isFinite(b) && a >= cursor - 0.000001 &&
      a >= 0 && b > a && a < length && b <= length + 0.1, 'invalid ' + type + ' range');
    cursor = b;
    const value = type === 'shot' ? { id: item.id } : { text: item.text?.trim().replace(/\s+/gu, ' ') };
    check(type === 'shot' ? !!value.id : !!value.text, 'missing ' + type + ' value');
    return { ...value, start: seconds(start + a), end: seconds(start + Math.min(b, length)) };
  });
}

function approximate(lines, length) {
  const chunks = (Array.isArray(lines) ? lines : (lines ?? '').split('\n')).map(s => s.trim()).filter(Boolean);
  const total = chunks.reduce((n, s) => n + s.length, 0);
  let cursor = 0;
  return chunks.map(text => {
    const start = cursor;
    cursor += text.length;
    return { text, start: start * length / total, end: cursor * length / total };
  });
}

// SRT cues carry plain text only. Neutralize control characters, timing arrows,
// HTML tags and ASS directives before they reach either FFmpeg or an SRT player.
function subtitlePages(text) {
  const clean = text.replace(/[\u0000-\u001F\u007F-\u009F]/gu, ' ').replace(/-->/gu, '→')
    .replace(/[{}\\]|<(?=[a-zA-Z/!?])/gu, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  // Keep quantities together. A single word on a new line draws attention
  // away from the shot, so balance the two lines around a natural pause.
  const tokens = clean.trim().replace(/(\d) (?=(?:\d{3}|[mkMGTµμ]?(?:Wh?|V|A|Hz)|[ckm]?m[²³]?|[mk]?g|[KMGT]B|USD|VND|đồng|giờ|phút|giây|triệu|tỷ|%)(?![\p{L}\p{N}]))/gu,'$1\u00a0')
    .split(/ +/u);
  check(tokens[0], 'empty subtitle');
  const lines = [];
  let line = '';
  for (const word of tokens) {
    if (line && (line.length + word.length >= 42 || (line.length >= 28 && /[.!?…]$/u.test(line)))) {
      lines.push(line);
      line = '';
    }
    line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  const pages = [];
  for (let i = 0; i < lines.length; i += 2) {
    const page = lines.slice(i, i + 2).join(' ');
    let split, score = Infinity;
    for (let n = Math.max(1,page.length - 43); n <= 42 && n < page.length; n++) {
      if (page[n] !== ' ' || !lines[i+1]) continue;
      const cost = Math.abs(page.length - 2*n - 1) - (/[,.!?…]/u.test(page[n-1]) ? 14 : 0);
      if (cost < score) { score = cost; split = n; }
    }
    pages.push(split ? page.slice(0,split) + '\n' + page.slice(split+1) : lines.slice(i,i+2).join('\n'));
  }
  return pages.map(page => page.replaceAll('\u00a0',' '));
}

// Preserve each cue's exact outer limits. Interior page breaks are estimates
// weighted by length. Clip after pagination so previews cannot reveal later pages.
function subtitleCues(captions) {
  return captions.flatMap(({ start, end, text }) => {
    const pages = subtitlePages(text);
    const total = pages.reduce((n, page) => n + page.length, 0);
    let offset = 0;
    const time = () => Math.round((start + offset / total * (end - start)) * 1000);
    return pages.map(page => {
      const from = time();
      offset += page.length;
      const to = time();
      check(from < to && Buffer.byteLength(page) < 65536, 'invalid subtitle size or duration');
      return { from, to, page };
    });
  });
}

async function subtitleTrack(path, pages, duration, language) {
  const limit = Math.floor(duration * 1000 + 1e-6);
  const visible = pages.filter(p => p.from < limit);
  if (!visible.length) return;
  const srt = visible.map(({ from, to, page }, i) =>
    [i + 1, timestamp(from) + ' --> ' + timestamp(Math.min(to, limit)), page, ''].join('\n')).join('\n');
  await writeFile(path, srt);
  const lang = language.split('-')[0];
  const code = ['vi', 'vie'].includes(lang) ? 'vie' : ['en', 'eng'].includes(lang) ? 'eng' : 'und';
  return { path, language: code, cues: visible.length, srt };
}

const subtitleInput = track => track ? [
  '-protocol_whitelist', 'file', '-f', 'srt', '-c:s', 'text', '-i', track.path,
] : [];
const subtitleOutput = (track, index) => track ? [
  '-map', index + ':s:0', '-c:s', 'mov_text', '-disposition:s:0', '0',
  '-metadata:s:s:0', 'language=' + track.language,
] : [];

// Some MP4 muxers enable the first subtitle despite -disposition 0. Only inspect
// fresh, private FFmpeg exports. Skip mdat and scan bounded box headers in place.
async function disableDefaultSubtitle(path) {
  const file = await open(path, 'r+');
  try {
    const info = await file.stat();
    check(info.isFile() && Number.isSafeInteger(info.size), 'invalid subtitle container');
    const read = async (position, size, limit) => {
      check(position >= 0 && position + size <= limit, 'invalid MP4 box bounds');
      const buffer = Buffer.alloc(size);
      check((await file.read(buffer, 0, size, position)).bytesRead === size, 'truncated MP4 box');
      return buffer;
    };
    let count = 0;
    async function boxes({ start, end }, type) {
      const found = [];
      for (let pos = start; pos < end;) {
        check(++count <= 1024, 'excessive MP4 boxes');
        const header = await read(pos, 8, end);
        let size = header.readUInt32BE() || end - pos;
        const bytes = size === 1 ? 16 : 8;
        if (size === 1) size = Number((await read(pos + 8, 8, end)).readBigUInt64BE());
        check(Number.isSafeInteger(size) && size >= bytes && size <= end - pos, 'invalid MP4 box size');
        if (header.toString('latin1', 4) === type) found.push({ start: pos + bytes, end: pos + size });
        pos += size;
      }
      return found;
    }
    async function one(parent, type) {
      const found = await boxes(parent, type);
      check(found.length === 1, 'expected one MP4 ' + type);
      return found[0];
    }
    const movie = await one({ start: 0, end: info.size }, 'moov');
    let subtitle;
    for (const track of await boxes(movie, 'trak')) {
      const handler = await one(await one(track, 'mdia'), 'hdlr');
      if ((await read(handler.start + 8, 4, handler.end)).toString('latin1') !== 'sbtl') continue;
      check(!subtitle, 'multiple subtitle tracks');
      subtitle = await one(track, 'tkhd');
    }
    check(subtitle, 'missing subtitle track');
    const flags = await read(subtitle.start, 4, subtitle.end);
    check(flags[0] <= 1 && subtitle.end - subtitle.start >= (flags[0] ? 96 : 84), 'invalid MP4 track header');
    if (flags[3] & 1) {
      flags[3] &= 0xfe;
      check((await file.write(flags, 3, 1, subtitle.start + 3)).bytesWritten === 1, 'subtitle flag write failed');
    }
  } finally {
    await file.close();
  }
}

function canCopy({ video: v, duration }, first, width, height, fps) {
  // Identical codec configuration matters at concat boundaries, especially SPS/PPS.
  return v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && v.width === width && v.height === height &&
    v.extradata_hash && v.extradata_hash === first.extradata_hash && Number(v.start_time) === 0 &&
    !v.side_data_list?.some(s => s.rotation) && (!v.sample_aspect_ratio || v.sample_aspect_ratio === '1:1') &&
    v.avg_frame_rate === fps + '/1' && v.r_frame_rate === fps + '/1' &&
    Math.abs(Number(v.nb_frames) - fps * duration) < 0.001;
}

const graphics = new Set(['chart', 'infographic', 'network', 'map', 'terminal', 'news', 'social']);
export const creditSeconds = 3.5;

// Never pass raw URLs, notes, aliases or arbitrary filter text to drawtext.
// With an evidence index, each code must resolve even when it won't be printed.
export function creditHosts(sources) {
  if (sources === undefined) return;
  check(Array.isArray(sources), 'invalid evidence index');
  const hosts = new Map();
  for (const item of sources) {
    const link = publicLink(item?.url);
    check(Number.isSafeInteger(item?.id) && item.id > 0 && !hosts.has(item.id) &&
      link && link.href === item.url && /^[a-z0-9.-]+$/.test(link.hostname), 'invalid evidence source');
    hosts.set(item.id, link.hostname.replace(/^www\./, ''));
  }
  return hosts;
}

export function factCredit(ids, hosts, vi, maxChars = 28) {
  const refs = ids.slice(0, 2).map(id => '[' + id + ']');
  const more = ids.length > 2 ? ' +' + (ids.length - 2) : '';
  if (hosts) {
    const named = refs.map((ref, i) => i && hosts.get(ids[0]) === hosts.get(ids[i])
      ? ' ' + ref : (i ? ' · ' : '') + hosts.get(ids[i]) + ' ' + ref).join('') + more;
    if (named.length <= maxChars) return named;
  }
  const plain = (vi ? 'Nguồn ' : 'Source ') + refs.join(' ') + more;
  return plain.length <= maxChars ? plain : refs.join(' ') + more;
}

function editorialLabel({ claim, sourceIds = [], point }, language, style, hosts, width) {
  check(Array.isArray(sourceIds) && sourceIds.every(id => Number.isSafeInteger(id) && id > 0 &&
    (!hosts || hosts.has(id))), 'invalid source ids');
  if (claim === undefined && !sourceIds.length) return;
  check(['fact', 'hypothesis', 'fiction'].includes(claim), 'invalid editorial claim');
  check(claim !== 'fact' || sourceIds.length, 'factual segment requires source ids');
  const vi = language.startsWith('vi');
  const corner = style === 'corner';
  const position = corner || graphics.has(point?.kind) ? 'upper-right' : 'lower-left';
  if (claim !== 'fact') {
    const fiction = claim === 'fiction';
    const text = fiction ? (vi ? 'Hư cấu' : 'Fiction') : (vi ? 'Giả thuyết' : 'Hypothesis');
    return { position, corner, text: corner ? text.toUpperCase() : text, color: fiction ? 'E5CCFF' : 'FFD178' };
  }
  const ids = [...new Set(sourceIds)];
  if (corner) return { position, corner, text: factCredit(ids, null, vi, Infinity).toUpperCase(), color: '99ECFF' };
  ids.sort((a, b) => a - b);
  const upper = position === 'upper-right';
  const maxChars = Math.min(upper ? 24 : 30, Math.floor(width * (upper ? 0.41 : 0.51) / (6 * 0.8)));
  return { position, corner, text: factCredit(ids, hosts, vi, maxChars),
    color: 'F2F4F6', group: ids.join(',') };
}

function badgeFilter(label, font, width, height) {
  if (!label || !label.frames) return '';
  const { corner, position, text } = label;
  const upper = position === 'upper-right';
  const size = Math.min(Math.max(corner ? 10 : 8, Math.round(height * (corner ? 0.038 : 0.029))),
    Math.floor(width * (corner ? 0.80 : upper ? 0.41 : 0.51) / (text.length * (corner ? 1 : 0.80))));
  check(size >= 6 && height >= size * 4, 'frame too small for editorial label');
  const pad = Math.max(2, Math.round(size * (corner ? 0.35 : 0.24)));
  const inset = Math.round(width * 0.04) + pad;
  const y = upper ? Math.max(Math.round(height * 0.075), pad + size) : Math.round(height * 0.78);
  return ',drawtext=fontfile=' + font + ":text='" + text + "':expansion=none" +
    ':fontcolor=0x' + label.color + ':fontsize=' + size +
    ':box=1:boxcolor=0x06121F@' + (corner ? '0.94' : '0.68') + ':boxborderw=' + pad +
    ':x=' + (upper ? 'w-tw-' : '') + inset + ':y=' + y + '-th/2' +
    (label.group ? ":enable='lt(n," + label.frames + ")'" : '');
}

const frameCount = (info, fps) => Math.max(1, Math.round(info.duration * fps));

async function normalize(input, info, path, { width, height, fps, copy, signal, label, font }) {
  const { voice } = input;
  const hasLines = input.cues?.length || (Array.isArray(input.lines) ? input.lines.join('') : input.lines)?.trim();
  check(voice || info.audio || !hasLines, 'narrated chapter has no audio');
  const frames = frameCount(info, fps);
  const length = frames / fps;
  const samples = Math.round(length * clock);
  const audioIndex = !voice && info.audio ? 0 : 1;
  const args = source(input.path);
  if (voice) {
    const dry = await probe(voice, signal);
    check(dry.audio && dry.duration <= length + 0.1, 'voice overruns video or lacks audio');
    args.push(...source(voice));
  } else if (!info.audio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  }
  const video = copy ? ['-c:v', 'copy'] : [
    '-vf', 'setpts=PTS-STARTPTS,fps=' + fps + ',scale=' + width + ':' + height +
      ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' + width + ':' + height +
      ':(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop=1:stop_mode=clone,trim=end_frame=' + frames +
      badgeFilter(label, font, width, height),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads:v', '3', '-crf', '17', '-preset', 'veryfast',
  ];
  // PCM avoids an extra AAC priming interval at each chapter boundary.
  const peak = await ffmpeg([...args, '-map', '0:v:0', '-map', audioIndex + ':a:0',
    '-map_metadata', '-1', '-map_chapters', '-1', ...video, '-video_track_timescale', '90000',
    '-af', 'aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad=whole_len=' +
      samples + ',atrim=end_sample=' + samples + ',volumedetect', '-c:a', 'pcm_s16le', path,
  ], signal, true);
  if (voice || hasLines) check(peak >= -45, 'silent narration');
  const normalized = await probe(path, signal);
  check(Number(normalized.video?.nb_frames) === frames &&
    Math.abs(Number(normalized.audio?.duration) - length) < 0.001, 'incomplete chapter');
  return { frames, peak };
}

function mixTracks(music, effects, duration, track) {
  const args = [], graph = [];
  let index = 1;
  const layers = ['[primary]'];
  if (music) {
    args.push('-stream_loop', '-1', ...source(music));
    graph.push('[0:a]asplit[primary][key]',
      '[' + index++ + ':a]aresample=48000,asetpts=N/SR/TB,atrim=duration=' + duration +
        ',volume=0.21,afade=t=out:st=' + Math.max(0, duration - 2) + ':d=' + Math.min(2, duration) + '[bed]',
      '[bed][key]sidechaincompress=threshold=0.025:ratio=6:attack=15:release=350[ducked]');
    layers.push('[ducked]');
  } else {
    graph.push('[0:a]anull[primary]');
  }
  for (const { path, start, gain = 0.35 } of effects) {
    check(Number.isFinite(start) && start >= 0 && start < duration && Number.isFinite(gain) &&
      gain >= 0 && gain <= 4, 'invalid effect timing or gain');
    args.push(...source(path));
    const tag = '[fx' + index + ']';
    graph.push('[' + index++ + ':a]aresample=48000,asetpts=N/SR/TB,volume=' + gain +
      ',adelay=' + Math.round(start * clock) + 'S:all=1' + tag);
    layers.push(tag);
  }
  graph.push(layers.join('') + 'amix=inputs=' + layers.length + ':duration=first:normalize=0,' +
    'alimiter=limit=0.89:level=0:latency=1[out]');
  return [...args, ...subtitleInput(track), '-filter_complex', graph.join(';'), '-map', '0:v:0', '-map', '[out]',
    ...subtitleOutput(track, index)];
}

async function verify(path, duration, fps, signal, audible, track) {
  if (track) await disableDefaultSubtitle(path);
  const { video, audio, subtitles } = await probe(path, signal);
  const [sub] = subtitles;
  check(track ? subtitles.length === 1 && sub.codec_name === 'mov_text' && sub.disposition?.default === 0 &&
    sub.tags?.language === track.language && Number(sub.duration) <= duration + 0.001 :
    !subtitles.length, 'subtitle track mismatch');
  if (track) {
    const {stdout} = await run('ffmpeg', ['-nostdin','-v','error',...source(path),
      '-map','0:s:0','-f','srt','-'], {...options(signal),maxBuffer:Buffer.byteLength(track.srt)+65536});
    checkSubtitles(track.srt,stdout,path.endsWith('preview.mp4') ? 'preview' : 'master');
  }
  check(video?.codec_name === 'h264' && audio?.codec_name === 'aac' &&
    Math.abs(Number(video.duration) - duration) <= 1 / fps + 0.002 &&
    Math.abs(Number(audio.duration) - duration) <= 0.06, 'A/V duration or codec mismatch');
  const peak = await ffmpeg([...source(path), '-map', '0:v:0', '-map', '0:a:0',
    '-af', 'volumedetect', '-f', 'null', '-'], signal, true);
  if (audible) check(peak >= -48, 'inaudible output');
  return { bytes: (await stat(path)).size, peakDb: peak,
    ...(track && { subtitles: { language: track.language, cues: track.cues, default: false } }) };
}

// Optional audit on the actual exported mix. The location of the preinstalled model
// is operator configuration. No command, model name or URL comes from episode text.
const transcribe = `
from faster_whisper import WhisperModel
import json, sys
model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=3, local_files_only=True)
segments, _ = model.transcribe(sys.argv[2], beam_size=3, word_timestamps=True)
words = []
for s in segments:
    if s.words:
        words.extend(dict(start=w.start, end=w.end, text=w.word) for w in s.words)
    else:
        words.append(dict(start=s.start, end=s.end, text=s.text))
print(json.dumps(words, ensure_ascii=False))
`;

export function compareTranscript(text, heard) {
  const words = s => s.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const a = words(text), b = words(heard);
  check(a.length && a.length * b.length <= 100_000_000, 'invalid ASR comparison size');
  const row = Uint32Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const before = row[j];
      row[j] = Math.min(before + 1, row[j - 1] + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = before;
    }
  }
  return { words: a.length, errors: row[b.length], wer: row[b.length] / a.length };
}

export async function masterEpisode({ dir, inputs, music, effects = [], width = 1920,
  disclosureStyle = 'credit', evidenceSources,
  language = 'vi', font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  height = 1080, fps = 30, signal, asrModel, requireNumericAsr = process.env.VIDEO_REQUIRE_NUMERIC_ASR === '1',
  previewMaxBytes = previewLimit }) {
  signal?.throwIfAborted();
  check(isAbsolute(dir) && Array.isArray(inputs) && inputs.length, 'missing directory or chapters');
  check([width, height].every(n => Number.isInteger(n) && n >= 2 && n <= 8192 && n % 2 === 0) &&
    Number.isInteger(fps) && fps > 0 && fps <= 120, 'invalid render dimensions or frame rate');
  check(Number.isSafeInteger(previewMaxBytes) && previewMaxBytes > 0 && previewMaxBytes <= previewLimit,
    'invalid preview budget');
  check(['credit', 'corner'].includes(disclosureStyle), 'invalid disclosure style');
  const hosts = creditHosts(evidenceSources);
  const labels = inputs.map(input => editorialLabel(input, language, disclosureStyle, hosts, width));
  const overlay = labels.some(Boolean);
  if (overlay) {
    check(typeof font === 'string' && /^\/[a-zA-Z0-9_.\/-]+\.(?:ttf|otf)$/iu.test(font) &&
      resolve(font) === font && (await stat(font)).isFile(), 'invalid editorial font');
  }
  if (asrModel) check(isAbsolute(asrModel) && (await stat(asrModel)).isDirectory(), 'local ASR directory required');
  await mkdir(dir, { recursive: true });
  const work = await mkdtemp(join(dir, '.mix-'));
  const master = join(work, 'master.mp4'), preview = join(work, 'preview.mp4');
  try {
    const info = [];
    for (const { path } of inputs) {
      const media = await probe(path, signal);
      check(media.video, 'video required in each chapter');
      info.push(media);
    }
    const copy = !overlay && info.every(m => canCopy(m, info[0].video, width, height, fps));
    const chapters = [], captions = [], concat = [], parts = [], qa = { videoCopy: copy, chapters: [] };
    let frames = 0, creditEnd = 0;
    for (const [i, input] of inputs.entries()) {
      const label = labels[i];
      if (label) {
        // Carry the same credit across fast cuts, but reintroduce it in a new chapter.
        if (label.group && (label.group !== labels[i - 1]?.group || input.chapter !== inputs[i - 1]?.chapter)) {
          creditEnd = frames + Math.round(creditSeconds * fps);
        }
        const length = frameCount(info[i], fps);
        label.frames = label.group ? Math.max(0, Math.min(length, creditEnd - frames)) : length;
      }
      const name = 'part-' + i + '.mov';
      const clip = await normalize(input, info[i], join(work, name),
        { width, height, fps, copy, signal, label, font });
      const start = frames / fps;
      frames += clip.frames;
      const end = frames / fps, length = clip.frames / fps;
      const shots = timed(input.shots ?? [], start, length, 'shot');
      chapters.push({ title: input.title, start: seconds(start), end: seconds(end), shots });
      const cues = input.cues?.length ? input.cues : approximate(input.lines, length);
      const displayed = timed(cues, start, length, 'cue');
      captions.push(...displayed);
      parts.push({input,start:seconds(start),end:seconds(end),captions:displayed.map(c=>c.text)});
      qa.chapters.push({ frames: clip.frames, peakDb: clip.peak,
        ...(label && { label: label.text, labelFrames: label.frames, labelPosition: label.position }),
        captions: input.cues?.length ? 'timed' : cues.length ? 'estimated' : 'none' });
      concat.push('file ' + name, 'duration ' + length.toFixed(9));
    }
    const duration = seconds(frames / fps);
    const pages = subtitleCues(captions);
    const fullTrack = await subtitleTrack(join(work, 'captions.srt'), pages, duration, language);
    const list = join(work, 'chapters.ffconcat');
    await writeFile(list, concat.join('\n') + '\n');
    await ffmpeg(['-f', 'concat', '-safe', '1', '-i', list, ...mixTracks(music, effects, duration, fullTrack),
      '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
      '-map_metadata', '-1', '-movflags', '+faststart', master], signal);
    qa.master = await verify(master, duration, fps, signal, qa.chapters.some(c => c.peakDb >= -45), fullTrack);

    // Keep the first three minutes. VBV leaves room for AAC, the MP4 index and bursts.
    const budgetFrames = Math.max(1, Math.floor((previewMaxBytes - 64_000) * 8 * fps / 2_120_000));
    const trailer = Math.min(duration, 180, seconds(budgetFrames / fps));
    const previewTrack = await subtitleTrack(join(work, 'preview.srt'), pages, trailer, language);
    await ffmpeg([...source(master), ...subtitleInput(previewTrack), '-t', String(trailer),
      '-map', '0:v:0', '-map', '0:a:0', ...subtitleOutput(previewTrack, 1),
      '-vf', "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-threads:v', '3', '-crf', '23', '-preset', 'veryfast', '-maxrate', '1800k',
      '-bufsize', '3600k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart', preview], signal);
    qa.preview = { ...await verify(preview, trailer, fps, signal, false, previewTrack), duration: trailer };
    check(qa.preview.bytes <= previewMaxBytes, 'preview exceeds Telegram budget');

    const files = ['mix-qa.json', 'preview.mp4', 'master.mp4'];
    if (fullTrack) {
      files.unshift('captions.srt');
      if (asrModel) {
        const { stdout } = await run('python3', ['-c', transcribe, asrModel, master],
          {...options(signal),maxBuffer:16*1024**2});
        const transcript = JSON.parse(stdout);
        let cursor = 0;
        for (const [i, { start, end }] of chapters.entries()) {
          const words = inputs[i].spoken ?? parts[i].captions.join(' ');
          const heard = [];
          while (cursor < transcript.length) {
            const word = transcript[cursor];
            const midpoint = (word.start + word.end) / 2;
            if (midpoint >= end) break;
            if (midpoint >= start) heard.push(word.text);
            cursor++;
          }
          parts[i].heard = heard.join(' ');
          if (words) qa.chapters[i].asr = compareTranscript(words, parts[i].heard);
        }
        await writeFile(join(work, 'transcript.json'), JSON.stringify(transcript));
        files.unshift('transcript.json');
      }
    }
    qa.speech = await auditSpeech(parts,{language,measured:!!(fullTrack && asrModel),required:requireNumericAsr,signal});
    await writeFile(join(work, 'mix-qa.json'), JSON.stringify(qa, null, 2) + '\n');
    signal?.throwIfAborted();
    for (const name of ['captions.srt', 'transcript.json']) if (!files.includes(name)) {
      await rm(join(dir, name), { force: true });
    }
    for (const name of files) await rename(join(work, name), join(dir, name));
    await rm(join(dir,'mix-rejection.json'), {force:true});
    return { master: join(dir, 'master.mp4'), preview: join(dir, 'preview.mp4'), duration, chapters, qa };
  } catch (error) {
    if (error.code === 'VIDEO_SPEECH' && error.report) {
      const name = 'mix-rejection.json';
      await writeFile(join(work,name),JSON.stringify(error.report,null,2)+'\n',{mode:0o600});
      await rename(join(work,name),join(dir,name));
    }
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
