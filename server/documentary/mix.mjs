// The operator stages input paths. Never put them in the filter graph or concat list.
// Normalize in a private directory. Only publish outputs after decoding both exports.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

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
      'avg_frame_rate,extradata_hash,pix_fmt,start_time,sample_aspect_ratio:stream_side_data=rotation',
    '-of', 'json', ...source(path),
  ], options(signal));
  const { streams, format } = JSON.parse(stdout);
  const video = streams.find(s => s.codec_type === 'video');
  const audio = streams.find(s => s.codec_type === 'audio');
  const duration = Number(video?.duration ?? audio?.duration ?? format.duration);
  check(Number.isFinite(duration) && duration > 0, 'invalid media duration');
  return { video, audio, duration };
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
const timestamp = seconds => {
  const ms = Math.round(seconds * 1000);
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

function canCopy({ video: v, duration }, first, width, height, fps) {
  // Identical codec configuration matters at concat boundaries, especially SPS/PPS.
  return v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && v.width === width && v.height === height &&
    v.extradata_hash && v.extradata_hash === first.extradata_hash && Number(v.start_time) === 0 &&
    !v.side_data_list?.some(s => s.rotation) && (!v.sample_aspect_ratio || v.sample_aspect_ratio === '1:1') &&
    v.avg_frame_rate === fps + '/1' && v.r_frame_rate === fps + '/1' &&
    Math.abs(Number(v.nb_frames) - fps * duration) < 0.001;
}

// Keep claims visible in the master, the preview and any excerpt derived from
// either. Only fixed vocabulary and validated integer references enter drawtext.
function editorialLabel({ claim, sourceIds = [] }, language) {
  check(Array.isArray(sourceIds) && sourceIds.every(id => Number.isSafeInteger(id) && id > 0),
    'invalid source ids');
  if (claim === undefined && !sourceIds.length) return;
  check(['fact', 'hypothesis', 'fiction'].includes(claim), 'invalid editorial claim');
  check(claim !== 'fact' || sourceIds.length, 'factual segment requires source ids');
  const vi = language.startsWith('vi');
  if (claim === 'fiction') return { text: vi ? 'HƯ CẤU' : 'FICTION', color: 'E5CCFF' };
  if (claim === 'hypothesis') return { text: vi ? 'GIẢ THUYẾT' : 'HYPOTHESIS', color: 'FFD178' };
  const refs = sourceIds.slice(0, 2).map(id => '[' + id + ']').join(' ');
  const more = sourceIds.length > 2 ? ' +' + (sourceIds.length - 2) : '';
  return { text: (vi ? 'NGUỒN ' : 'SOURCE ') + refs + more, color: '99ECFF' };
}

function badgeFilter(label, font, width, height) {
  if (!label) return '';
  // Line up with the kicker of the graphics templates, above the main title.
  const size = Math.min(Math.max(10, Math.round(height * 0.038)),
    Math.floor(width * 0.80 / label.text.length));
  check(size >= 6 && height >= size * 4, 'frame too small for editorial label');
  const pad = Math.max(2, Math.round(size * 0.35));
  return ',drawtext=fontfile=' + font + ":text='" + label.text + "':expansion=none" +
    ':fontcolor=0x' + label.color + ':fontsize=' + size +
    ':box=1:boxcolor=0x06121F@0.94:boxborderw=' + pad +
    ':x=w-tw-' + (Math.round(width * 0.04) + pad) +
    ':y=' + Math.max(Math.round(height * 0.075), pad + size) + '-th/2';
}

async function normalize(input, info, path, { width, height, fps, copy, signal, label, font }) {
  const { voice } = input;
  const hasLines = input.cues?.length || (Array.isArray(input.lines) ? input.lines.join('') : input.lines)?.trim();
  check(voice || info.audio || !hasLines, 'narrated chapter has no audio');
  const frames = Math.max(1, Math.round(info.duration * fps));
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

function mixTracks(music, effects, duration) {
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
  return [...args, '-filter_complex', graph.join(';'), '-map', '0:v:0', '-map', '[out]'];
}

async function verify(path, duration, fps, signal, audible) {
  const { video, audio } = await probe(path, signal);
  check(video?.codec_name === 'h264' && audio?.codec_name === 'aac' &&
    Math.abs(Number(video.duration) - duration) <= 1 / fps + 0.002 &&
    Math.abs(Number(audio.duration) - duration) <= 0.06, 'A/V duration or codec mismatch');
  const peak = await ffmpeg([...source(path), '-map', '0:v:0', '-map', '0:a:0',
    '-af', 'volumedetect', '-f', 'null', '-'], signal, true);
  if (audible) check(peak >= -48, 'inaudible output');
  return { bytes: (await stat(path)).size, peakDb: peak };
}

// Optional audit on the actual exported mix. The location of the preinstalled model
// is operator configuration. No command, model name or URL comes from episode text.
const transcribe = `
from faster_whisper import WhisperModel
import json, sys
model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=3, local_files_only=True)
segments, _ = model.transcribe(sys.argv[2], beam_size=3)
print(json.dumps([dict(start=s.start, end=s.end, text=s.text) for s in segments], ensure_ascii=False))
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
  language = 'vi', font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  height = 1080, fps = 30, signal, asrModel, previewMaxBytes = previewLimit }) {
  signal?.throwIfAborted();
  check(isAbsolute(dir) && Array.isArray(inputs) && inputs.length, 'missing directory or chapters');
  check([width, height].every(n => Number.isInteger(n) && n >= 2 && n <= 8192 && n % 2 === 0) &&
    Number.isInteger(fps) && fps > 0 && fps <= 120, 'invalid render dimensions or frame rate');
  check(Number.isSafeInteger(previewMaxBytes) && previewMaxBytes > 0 && previewMaxBytes <= previewLimit,
    'invalid preview budget');
  const labels = inputs.map(input => editorialLabel(input, language));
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
    const chapters = [], captions = [], concat = [], qa = { videoCopy: copy, chapters: [] };
    let frames = 0;
    for (const [i, input] of inputs.entries()) {
      const name = 'part-' + i + '.mov';
      const clip = await normalize(input, info[i], join(work, name),
        { width, height, fps, copy, signal, label: labels[i], font });
      const start = frames / fps;
      frames += clip.frames;
      const end = frames / fps, length = clip.frames / fps;
      const shots = timed(input.shots ?? [], start, length, 'shot');
      chapters.push({ title: input.title, start: seconds(start), end: seconds(end), shots });
      const cues = input.cues?.length ? input.cues : approximate(input.lines, length);
      captions.push(...timed(cues, start, length, 'cue'));
      qa.chapters.push({ frames: clip.frames, peakDb: clip.peak, ...(labels[i] && { label: labels[i].text }),
        captions: input.cues?.length ? 'timed' : cues.length ? 'estimated' : 'none' });
      concat.push('file ' + name, 'duration ' + length.toFixed(9));
    }
    const duration = seconds(frames / fps);
    const list = join(work, 'chapters.ffconcat');
    await writeFile(list, concat.join('\n') + '\n');
    await ffmpeg(['-f', 'concat', '-safe', '1', '-i', list, ...mixTracks(music, effects, duration),
      '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
      '-map_metadata', '-1', '-movflags', '+faststart', master], signal);
    qa.master = await verify(master, duration, fps, signal, qa.chapters.some(c => c.peakDb >= -45));

    // Keep the first three minutes. VBV leaves room for AAC, the MP4 index and bursts.
    const budgetFrames = Math.max(1, Math.floor((previewMaxBytes - 64_000) * 8 * fps / 2_120_000));
    const trailer = Math.min(duration, 180, seconds(budgetFrames / fps));
    await ffmpeg([...source(master), '-t', String(trailer), '-map', '0:v:0', '-map', '0:a:0',
      '-vf', "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-threads:v', '3', '-crf', '23', '-preset', 'veryfast', '-maxrate', '1800k',
      '-bufsize', '3600k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart', preview], signal);
    qa.preview = { ...await verify(preview, trailer, fps, signal, false), duration: trailer };
    check(qa.preview.bytes <= previewMaxBytes, 'preview exceeds Telegram budget');

    const files = ['mix-qa.json', 'preview.mp4', 'master.mp4'];
    if (captions.length) {
      const srt = captions.map(({ start, end, text }, i) =>
        [i + 1, timestamp(start) + ' --> ' + timestamp(end), text, ''].join('\n')).join('\n');
      await writeFile(join(work, 'captions.srt'), srt);
      files.unshift('captions.srt');
      if (asrModel) {
        const { stdout } = await run('python3', ['-c', transcribe, asrModel, master], options(signal));
        const transcript = JSON.parse(stdout);
        for (const [i, { start, end }] of chapters.entries()) {
          const words = captions.filter(c => c.start >= start && c.start < end).map(c => c.text).join(' ');
          const heard = transcript.filter(c => (c.start + c.end) / 2 >= start && (c.start + c.end) / 2 < end);
          if (words) qa.chapters[i].asr = compareTranscript(words, heard.map(c => c.text).join(' '));
        }
        await writeFile(join(work, 'transcript.json'), JSON.stringify(transcript));
        files.unshift('transcript.json');
      }
    }
    await writeFile(join(work, 'mix-qa.json'), JSON.stringify(qa, null, 2) + '\n');
    signal?.throwIfAborted();
    for (const name of ['captions.srt', 'transcript.json']) if (!files.includes(name)) {
      await rm(join(dir, name), { force: true });
    }
    for (const name of files) await rename(join(work, name), join(dir, name));
    return { master: join(dir, 'master.mp4'), preview: join(dir, 'preview.mp4'), duration, chapters, qa };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
