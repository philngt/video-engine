// This module does local packaging only unless the operator explicitly runs a
// network command below. Neither a profile nor episode JSON can trigger upload.
import { execFile } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { creditHosts, creditSeconds, factCredit } from './mix.mjs';
import { digest, hash, loadJSON, saveJSON } from './media.mjs';

const run = promisify(execFile);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const defaults = {
  name: 'Góc nhìn', language: 'vi', voice: 'Adam', style: 'documentary', disclosureStyle: 'credit',
  colors: { background: '#091622', accent: '#FFBF59', text: '#FFFFFF' },
  font: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  thumbnailVariants: ['left', 'bottom'], preview: { maxBytes: 49_000_000 },
};
function check(ok, field) {
  if (!ok) throw new Error('Invalid ' + field);
}
function string(value, field, limit) {
  check(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value), field);
  return value.trim().normalize('NFC');
}
function keys(value, schema, field) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => Object.hasOwn(schema, k)), field);
}
function profile(input = {}) {
  keys(input, defaults, 'channel');
  const p = { ...defaults, ...input };
  for (const key of ['colors', 'preview']) {
    keys(p[key], defaults[key], key);
    p[key] = { ...defaults[key], ...p[key] };
  }
  for (const key of ['name', 'voice', 'style', 'language', 'font']) {
    p[key] = string(p[key], key, key === 'font' ? 1024 : 80);
  }
  check(/^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(p.language), 'language');
  check(['credit', 'corner'].includes(p.disclosureStyle), 'disclosureStyle');
  // No user-controlled filtergraph syntax or relative paths.
  check(/^\/[a-zA-Z0-9_.\/-]+\.(?:ttf|otf)$/u.test(p.font) && resolve(p.font) === p.font, 'font');
  check(Object.values(p.colors).every(c => typeof c === 'string' && /^#[a-f0-9]{6}$/iu.test(c)), 'colors');
  check(Array.isArray(p.thumbnailVariants) && p.thumbnailVariants.length > 0 &&
    p.thumbnailVariants.length === new Set(p.thumbnailVariants).size &&
    p.thumbnailVariants.every(v => defaults.thumbnailVariants.includes(v)), 'thumbnailVariants');
  p.thumbnailVariants = [...p.thumbnailVariants];
  check(Number.isSafeInteger(p.preview.maxBytes) && p.preview.maxBytes > 0 &&
    p.preview.maxBytes <= 50_000_000, 'preview.maxBytes');
  return p;
}
export { profile as channelProfile };
export async function loadChannel(path) {
  return profile(path == null ? {} : await json(path));
}

function stamp(seconds) {
  const t = Math.floor(seconds), pad = n => String(n).padStart(2, '0');
  return (t >= 3600 ? pad(Math.floor(t / 3600)) + ':' : '') + pad(Math.floor(t / 60) % 60) + ':' + pad(t % 60);
}
function validateTimeline(chapters, duration) {
  check(Number.isFinite(duration) && duration > 0 && Array.isArray(chapters) && chapters.length, 'timeline');
  let last = 0;
  for (const c of chapters) {
    string(c.title, 'chapter title', 256);
    check(Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start &&
      c.start >= last - 0.001 && c.end <= duration + 0.1, 'chapter interval');
    let prev = c.start;
    for (const s of c.shots ?? []) {
      check(typeof s.id === 'string' && s.id && Number.isFinite(s.start) && Number.isFinite(s.end) &&
        s.start >= prev - 0.001 && s.end > s.start && s.end <= c.end + 0.001, 'shot interval');
      prev = s.end;
    }
    last = c.end;
  }
}
// Publish only the evidence key. The private ledger may contain notes, source
// extracts and rejected arguments that do not belong in a public description.
function publicEvidence(evidence, duration, vi) {
  if (evidence === undefined) return;
  const labels = vi ? { fact: 'Dữ kiện', hypothesis: 'Giả thuyết', fiction: 'Hư cấu' } :
    { fact: 'Sourced claim', hypothesis: 'Hypothesis', fiction: 'Fiction' };
  check(Array.isArray(evidence?.sources) && Array.isArray(evidence.entries) && evidence.entries.length, 'evidence');
  const hosts = creditHosts(evidence.sources), urls = new Map(), groups = [];
  for (const { id, url } of evidence.sources) {
    if (!urls.has(url)) urls.set(url, []);
    urls.get(url).push('[' + id + ']');
  }
  for (const { start, end, claim, sourceIds = [] } of evidence.entries) {
    const prior = groups.at(-1);
    check(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start &&
      Math.abs(start - (prior?.end ?? 0)) < 0.001 && typeof claim === 'string' &&
      Object.hasOwn(labels, claim), 'evidence interval');
    check(Array.isArray(sourceIds) && (claim !== 'fact' || sourceIds.length) &&
      sourceIds.every(id => hosts.has(id)), 'evidence reference');
    const ids = [...new Set(sourceIds)].sort((a, b) => a - b);
    const refs = ids.map(id => ' [' + id + ']').join('');
    if (prior?.claim === claim && prior.refs === refs) prior.end = end;
    else groups.push({ start, end, claim, refs, ids });
  }
  check(Math.abs(groups.at(-1).end - duration) < 0.001, 'evidence duration');
  const tag = (start, end) => ['hypothesis', 'fiction'].filter(kind =>
    groups.some(g => g.claim === kind && g.start < end && g.end > start)).map(kind => labels[kind]).join(' · ');
  // A Short may start after the master credit has disappeared. Restore only
  // that opening citation in the empty vertical margin, until the claim changes.
  function excerpt(start, end, chapters, style) {
    const selected = groups.filter(g => g.start < end && g.end > start);
    const ids = new Set(selected.flatMap(g => g.ids));
    const sources = evidence.sources.filter(s => ids.has(s.id)).map(({ id, url }) => ({ id, url }));
    const first = selected[0];
    const chapter = chapters.find(c => c.start <= start && c.end > start);
    if (style === 'credit' && first?.claim === 'fact' &&
        start >= Math.max(first.start, chapter?.start ?? 0) + creditSeconds) {
      const duration = Math.min(creditSeconds, Math.min(end, first.end, chapter?.end ?? end) - start);
      return { sources, openingCredit: { text: factCredit(first.ids, hosts, vi), duration } };
    }
    return { sources };
  }
  return { groups, labels, tag, urls, excerpt };
}

function titleWithTag(title, tag) {
  const prefix = tag ? '[' + tag + '] ' : '';
  const value = title.startsWith(prefix) ? title : prefix + title;
  if (value.length <= 100) return value;
  check(!/\d/u.test(value),'numeric title would be truncated');
  // Keep the disclosure at the front, even on a very long Unicode title.
  let short = '';
  for (const { segment } of new Intl.Segmenter().segment(value)) {
    if (short.length + segment.length > 99) break;
    short += segment;
  }
  return short.trimEnd() + '…';
}

function describe(episode, chapters, duration, channel, evidence) {
  const vi = channel.language.startsWith('vi');
  const starts = chapters.map(c => Math.floor(c.start));
  const eligible = starts.length >= 3 && starts[0] === 0 &&
    starts.every((t, i) => (starts[i + 1] ?? duration) - t >= 10);
  const credits = episode.credits ?? [];
  check(Array.isArray(credits) && credits.every(c => typeof c === 'string' && c.trim()), 'credits');
  check(episode.fiction === undefined || typeof episode.fiction === 'boolean', 'fiction');
  const intro = episode.description ? string(episode.description, 'description', 5000) : episode.title;
  const markers = eligible && chapters.map(c => stamp(c.start) + ' ' + c.title.replace(/\s+/gu, ' ')).join('\n');
  const heading = vi ? 'Nguồn và ghi công' : 'Sources and credits';
  const sections = (...parts) => parts.filter(Boolean).join('\n\n');
  if (!evidence) {
    const notice = episode.fiction && (vi ? 'Câu chuyện hư cấu. Các nhân vật và tình tiết được sáng tác để minh họa.' :
      'This is a fictional story. Its characters and events were created for illustration.');
    return { description: sections(intro, notice, markers, credits.length && [heading, ...credits].join('\n')),
      chapterTimestamps: eligible };
  }
  const { groups, labels, urls } = evidence;
  const links = [...urls].map(([url, refs]) => refs.join(' ') + ' ' + url);
  const other = [...new Set(credits.map(s => s.trim()))].filter(s => !urls.has(s));
  const creditBlock = (links.length || other.length) && [heading, ...links, ...other].join('\n');
  const notice = [
    groups.some(g => g.claim === 'hypothesis') && (vi ? 'Các giả thuyết trong phim cần được kiểm chứng.' :
      'Hypotheses in this film still need testing.'),
    groups.some(g => g.claim === 'fiction') && (vi ? 'Các cảnh hư cấu được sáng tác để minh họa.' :
      'Fictional scenes were created for illustration.'),
  ].filter(Boolean).join(' ');
  const at = seconds => {
    const ms = Math.round(seconds * 1000);
    return stamp(ms / 1000) + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '');
  };
  const row = g => '• ' + at(g.start) + '–' + at(g.end) + ' ' + labels[g.claim] + g.refs;
  const entries = groups.map(row).join('\n');
  const scenarios = groups.filter(g => g.claim !== 'fact').map(row).join('\n');
  const note = vi ? 'Đối chiếu số nguồn trên hình với danh sách bên dưới.' :
    'Match the source numbers in the film to the list below.';
  // Keep the complete source key and licenses. If these alone exceed the
  // upload budget, deliver the local master and require an editorial revision.
  const variants = [
    [intro, markers, entries],
    [null, markers, entries],
    [null, null, entries],
    ...(scenarios ? [[null, markers, sections(scenarios, note)], [null, null, sections(scenarios, note)]] : []),
    [intro, markers, note],
    [null, markers, note],
    [null, null, note],
  ];
  for (const [summary, timestamps, key] of variants) {
    const description = sections(notice, summary, timestamps, key, creditBlock);
    if (Buffer.byteLength(description) <= 5000) return { description, chapterTimestamps: !!timestamps };
  }
  return { description: sections(notice, note, creditBlock), chapterTimestamps: false, descriptionOverBudget: true };
}

// Wrap whole words, with a bounded fallback for long, unbroken titles. Use
// textfile + expansion=none so labels containing % or quotes stay literal.
function wrap(text, cols, rows) {
  const lines = [''];
  for (const word of text.replace(/\s+/gu, ' ').split(' ')) {
    if (lines.at(-1) && lines.at(-1).length + word.length + 1 > cols) lines.push('');
    for (const letter of (lines.at(-1) ? ' ' : '') + word) {
      if (lines.at(-1).length >= cols) lines.push('');
      lines[lines.length - 1] += letter;
    }
  }
  if (lines.length > rows) lines[rows - 1] = lines[rows - 1].slice(0, cols - 1).trimEnd() + '…';
  return lines.slice(0, rows);
}
async function overlay(temp, channel, headline, mode, tag) {
  const { background, accent, text } = channel.colors;
  const vertical = mode === 'short', left = mode === 'left';
  const x = vertical ? 54 : 56, top = vertical ? 142 : left ? 92 : 438;
  const cols = left ? 14 : vertical ? 19 : 28, count = left ? 5 : vertical ? 3 : 2;
  if (/\d/u.test(headline)) check(wrap(headline,cols,Infinity).length <= count,'numeric headline would be truncated');
  const rows = wrap(headline, cols, count);
  // Reserve additional width for capitals. Keep all headline lines the same
  // size even when one contains a much wider word.
  const width = left ? 544 : vertical ? 612 : 1168;
  const units = line => [...line].reduce((n, c) =>
    n + (/^[MWmw@…]$/u.test(c) ? 1.15 : /^\p{Lu}$/u.test(c) ? 0.9 : c === ' ' ? 0.36 : 0.75), 0);
  const headlineSize = Math.min(vertical ? 42 : 55, Math.floor(width / Math.max(...rows.map(units))));
  const layers = [];
  if (!vertical) {
    layers.push(left ? 'drawbox=x=0:y=0:w=650:h=ih:color=' + background + '@0.89:t=fill' :
      'drawbox=x=0:y=400:w=iw:h=320:color=' + background + '@0.88:t=fill');
  }
  layers.push('drawbox=x=' + x + ':y=' + top + ':w=76:h=6:color=' + accent + ':t=fill');
  const brand = wrap(channel.name, 26, 1)[0];
  const banner = tag ? tag.toUpperCase() : brand;
  if (tag) {
    await writeFile(join(temp, 'brand.txt'), brand);
    layers.push('drawtext=fontfile=' + channel.font + ':textfile=brand.txt:expansion=none:fontcolor=' + text +
      ':fontsize=' + Math.min(20, Math.floor((width - 96) / units(brand))) + ':x=' + (x + 96) + ':y=' + (top - 7));
  }
  for (const [i, line] of [banner, ...rows].entries()) {
    const filename = 'label-' + i + '.txt';
    await writeFile(join(temp, filename), line);
    const size = i === 0 ? Math.min(tag ? 36 : 25, Math.floor(width / units(line))) : headlineSize;
    const y = top + (i === 0 ? 24 : 82 + (i - 1) * (vertical ? 57 : 75));
    layers.push('drawtext=fontfile=' + channel.font + ':textfile=' + filename +
      ':expansion=none:fontcolor=' + (i === 0 ? accent : text) + ':fontsize=' + size +
      ':x=' + x + ':y=' + y + ':shadowx=1:shadowy=2:shadowcolor=black@0.4');
  }
  return layers.join(',');
}

export async function packageEpisode({ dir, master, episode, channel, chapters, duration, signal, strategyHash, speech }) {
  check(strategyHash === undefined || (typeof strategyHash === 'string' && /^[0-9a-f]{64}$/.test(strategyHash)),
    'strategy hash');
  signal?.throwIfAborted();
  check(isAbsolute(dir) && isAbsolute(master), 'absolute paths');
  channel = profile(channel);
  const original = string(episode.title, 'title', 200);
  const headline = string(episode.thumbnailText ?? original, 'thumbnailText', 200);
  validateTimeline(chapters, duration);
  const evidence = publicEvidence(episode.evidence, duration, channel.language.startsWith('vi'));
  const tag = evidence?.tag(0, duration);
  const title = evidence ? titleWithTag(original, tag) : original;
  const details = describe(episode, chapters, duration, channel, evidence);
  const intervals = episode.shorts ?? [];
  check(Array.isArray(intervals) && intervals.length <= 20, 'shorts');
  const clips = intervals.map(({ start, end, title: label }, i) => {
    check(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration + 0.001 &&
      end > start && end - start <= 180, 'short interval');
    const clipTag = evidence?.tag(start, end);
    const clipTitle = string(label ?? original, 'short title', 200);
    return { start, end, title: evidence ? titleWithTag(clipTitle, clipTag) : clipTitle,
      ...(clipTag ? { disclosure: clipTag } : {}),
      ...evidence?.excerpt(start, end, chapters, channel.disclosureStyle),
      file: 'short-' + String(i + 1).padStart(2, '0') + '.mp4' };
  });
  const thumbnails = channel.thumbnailVariants.map((v, i) => {
    const at = episode.thumbnailTimes?.[i] ?? duration * (v === 'left' ? 0.25 : 0.6);
    check(Number.isFinite(at) && at >= 0 && at < duration, 'thumbnail time');
    return { file: 'thumbnail-' + v + '.jpg', at, layout: v, ...(tag ? { disclosure: tag } : {}) };
  });
  const names = [...thumbnails, ...clips].map(x => x.file).concat('description.txt', 'youtube.json');
  check(names.every(file => join(dir, file) !== resolve(master)), 'master destination');
  check((await stat(channel.font)).isFile(), 'font file');
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.package-'));
  const render = async (at, args) => {
    await run('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-filter_threads', '2',
      '-filter_complex_threads', '2', '-threads', '2', '-ss', String(at), '-protocol_whitelist', 'file',
      '-f', 'mov', '-enable_drefs', '0', '-i', master,
      ...args], { cwd: temp, signal, env: { PATH: process.env.PATH } });
    check((await stat(join(temp, args.at(-1)))).size > 0, 'media output');
  };
  try {
    for (const t of thumbnails) {
      const labels = await overlay(temp, channel, headline, t.layout, t.disclosure);
      await render(t.at, ['-an', '-frames:v', '1', '-vf',
        'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,' + labels,
        '-q:v', '2', '-threads', '2', '-update', '1', t.file]);
    }
    for (const clip of clips) {
      const headline = clip.disclosure ? clip.title.slice(clip.disclosure.length + 3) : clip.title;
      let labels = await overlay(temp, channel, headline, 'short', clip.disclosure);
      if (clip.openingCredit) {
        const { text, duration } = clip.openingCredit;
        const size = Math.min(26, Math.floor(612 / (text.length * 0.8)));
        labels += ',drawtext=fontfile=' + channel.font + ":text='" + text + "':expansion=none" +
          ':fontcolor=white:fontsize=' + size + ':x=54:y=952:shadowx=1:shadowy=2:shadowcolor=black@0.65' +
          ":enable='lt(t," + duration.toFixed(6) + ")'";
      }
      // Preserve the entire source frame, including side labels and captions.
      const graph = '[0:v:0]split[bg][fg];[bg]scale=360:640:force_original_aspect_ratio=increase,' +
        'crop=360:640,boxblur=16:2,scale=720:1280,setsar=1,drawbox=color=' +
        channel.colors.background + '@0.72:t=fill[base];[fg]scale=720:540:' +
        'force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[shot];' +
        '[base][shot]overlay=(W-w)/2:(H-h)/2,' + labels + '[out]';
      await render(clip.start, ['-t', String(clip.end - clip.start), '-filter_complex', graph, '-map', '[out]',
        '-map', '0:a:0?', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '19',
        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', clip.file]);
    }
    // Keep feedback bound to actual delivered media even when two edits use
    // the same title, chapter boundaries and filenames. Never expose paths.
    const media = [await digest(master,signal)];
    for (const item of [...thumbnails,...clips]) {
      item.digest = await digest(join(temp,item.file),signal);
      media.push(item.digest);
    }
    const meta = { id: episode.id, mediaHash: hash(media), masterHash:media[0], ...(strategyHash && {strategyHash}),
      ...(speech?.numeric > 0 && {numericSpeech:{audio:speech.audio,checkpoints:speech.checkpoints}}),
      title, ...details, fiction: episode.fiction === true,
      credits: evidence ? [...new Set([...evidence.urls.keys(), ...(episode.credits ?? []).map(s => s.trim())])] :
        episode.credits ?? [], channel: channel.name, language: channel.language,
      duration, chapters, thumbnails, shorts: clips };
    await writeFile(join(temp, 'description.txt'), details.description + '\n');
    await writeFile(join(temp, 'youtube.json'), JSON.stringify(meta, null, 2) + '\n');
    signal?.throwIfAborted();
    const old = await loadJSON(join(dir, 'youtube.json')).catch(() => null);
    for (const file of names) await rename(join(temp, file), join(dir, file));
    // Remove only assets explicitly owned by the previous package.
    for (const list of [old?.shorts,old?.thumbnails]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const name = item?.file;
        if (typeof name === 'string' && /^(?:short-\d{2}\.mp4|thumbnail-(?:left|bottom)\.jpg)$/.test(name) &&
            !names.includes(name) && join(dir,name) !== resolve(master)) await rm(join(dir,name),{force:true});
      }
    }
    return { metadata: join(dir, 'youtube.json'), description: join(dir, 'description.txt'),
      thumbnails: thumbnails.map(t => join(dir, t.file)), shorts: clips.map(s => join(dir, s.file)) };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

// The API reports the exclusive END of each 1% bucket. Locate its midpoint
// rather than assigning an exact cut boundary to the next shot.
export function retentionReport({ chapters, duration }, data, threshold = 0.05) {
  validateTimeline(chapters, duration);
  check(Number.isFinite(threshold) && threshold > 0, 'drop threshold');
  const headers = data.columnHeaders?.map(h => h.name);
  const t = headers?.indexOf('elapsedVideoTimeRatio');
  const r = headers?.indexOf('audienceWatchRatio');
  check(Array.isArray(data) || (t >= 0 && r >= 0 && Array.isArray(data.rows ?? [])), 'retention data');
  const rows = Array.isArray(data) ? [...data] : (data.rows ?? []).map(row =>
    ({ elapsedVideoTimeRatio: row[t], audienceWatchRatio: row[r] }));
  rows.sort((a, b) => a.elapsedVideoTimeRatio - b.elapsedVideoTimeRatio);
  let previous = 0;
  const samples = rows.map(({ elapsedVideoTimeRatio: ratio, audienceWatchRatio: watched }, i) => {
    check(Number.isFinite(ratio) && ratio > previous && ratio <= 1 &&
      Number.isFinite(watched) && watched >= 0, 'retention row');
    // Round the calculated boundary to milliseconds, retaining the original
    // bucket end so re-indexing can reconstruct the exact input ratio.
    const start = Math.max(0, Math.round((ratio - 0.01) * duration * 1000) / 1000);
    const end = ratio * duration;
    const at = (start + end) / 2;
    const contains = s => s.start <= at && s.end > at;
    const c = chapters.find(contains);
    // A missing bucket provides no evidence of an abrupt drop at this time.
    const drop = i && Math.abs(ratio - previous - 0.01) < 1e-6 ?
      Number((rows[i - 1].audienceWatchRatio - watched).toFixed(6)) : null;
    previous = ratio;
    return { start, end, at, watched, drop, chapter: c?.title ?? null, shot: c?.shots?.find(contains)?.id ?? null };
  });
  return { threshold, samples, dips: samples.filter(s => s.drop >= threshold).sort((a,b) => b.drop - a.drop) };
}

async function request(fetchImpl, url, args, token) {
  check(typeof token === 'string' && token.trim() && !/\s/u.test(token), 'YOUTUBE_ACCESS_TOKEN');
  const response = await fetchImpl(url, { ...args, redirect: 'error',
    headers: { ...args.headers, Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error('YouTube returned HTTP ' + response.status);
  return response;
}
export async function uploadPrivate({ master, metadata, confirmPrivate, publishAt, confirmSchedule,
  token = process.env.YOUTUBE_ACCESS_TOKEN, fetchImpl = fetch, signal }) {
  check(confirmPrivate === true, 'private upload confirmation');
  const status = { privacyStatus: 'private' };
  if (publishAt != null || confirmSchedule) {
    check(confirmSchedule === true && typeof publishAt === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(publishAt) &&
      Date.parse(publishAt) > Date.now() && new Date(publishAt).toISOString().replace('.000Z', 'Z') === publishAt,
    'future UTC schedule and explicit confirmation');
    status.publishAt = publishAt;
  }
  const title = string(metadata.title, 'upload title', 100);
  const description = string(metadata.description, 'upload description', 5000);
  check(!/[<>]/u.test(title + description) && Buffer.byteLength(description) <= 5000, 'YouTube metadata');
  if (metadata.masterHash != null) check(await digest(master,signal) === metadata.masterHash,'release master mismatch');
  const file = await openAsBlob(master, { type: 'video/mp4' });
  check(file.size > 0 && file.size <= 256 * 1024 ** 3 && /\.mp4$/iu.test(master), 'MP4 file');
  const url = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable' +
    '&part=snippet%2Cstatus&notifySubscribers=false';
  const init = await request(fetchImpl, url, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': file.type, 'X-Upload-Content-Length': String(file.size) },
    body: JSON.stringify({ snippet: { title, description }, status }),
  }, token);
  const location = new URL(init.headers.get('location'));
  check(['https://www.googleapis.com', 'https://youtube.googleapis.com'].includes(location.origin) &&
    !location.username && !location.password && location.pathname === '/upload/youtube/v3/videos', 'upload endpoint');
  const uploaded = await request(fetchImpl, location, {
    method: 'PUT', signal, headers: { 'Content-Type': file.type, 'Content-Length': String(file.size) }, body: file,
  }, token);
  const result = await uploaded.json();
  check(result.id && result.status?.privacyStatus === 'private', 'upload response, verify in YouTube Studio');
  return { id: result.id, privacyStatus: result.status.privacyStatus, publishAt: result.status.publishAt ?? null };
}

async function analyticsQuery({ video, from, to, token = process.env.YOUTUBE_ACCESS_TOKEN,
  fetchImpl = fetch, signal }, params) {
  const validDate = d => /^\d{4}-\d\d-\d\d$/u.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().startsWith(d);
  check(typeof video === 'string' && /^[a-zA-Z0-9_-]{11}$/u.test(video), 'video ID');
  check(validDate(from) && validDate(to) && from <= to, 'analytics date range');
  const query = new URLSearchParams({ ids: 'channel==MINE', ...params,
    filters: 'video==' + video, startDate: from, endDate: to });
  const response = await request(fetchImpl, 'https://youtubeanalytics.googleapis.com/v2/reports?' + query,
    { method: 'GET', signal }, token);
  return response.json();
}

export function fetchRetention(options) {
  return analyticsQuery(options, { dimensions: 'elapsedVideoTimeRatio', metrics: 'audienceWatchRatio' });
}

// The overview is a separate report. Audience retention doesn't support these
// metrics, and basic user activity statistics must not have dimensions.
export async function fetchOverview(options) {
  const metrics = ['views', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage',
    'subscribersGained', 'subscribersLost', 'likes', 'comments', 'shares'];
  const { columnHeaders, rows = [] } = await analyticsQuery(options, { metrics: metrics.join(',') });
  check(Array.isArray(rows) && rows.length <= 1, 'overview rows');
  if (!rows.length) return null;
  return Object.fromEntries(metrics.map(key => {
    const value = rows[0][columnHeaders.findIndex(h => h.name === key)];
    check(Number.isFinite(value), key);
    return [key, value];
  }));
}

// Keep only the selected video's metrics, never the rest of a Studio export.
// Support quoted CSV labels, embedded newlines, escaped quotes and decimal commas.
export function studioMeasures(csv, video) {
  check(typeof video === 'string' && /^[a-zA-Z0-9_-]{11}$/u.test(video), 'video ID for Studio CSV');
  csv = csv.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
  const delimiter = csv.split('\n', 1)[0].includes(';') ? ';' : ',';
  let quoted = false, value = '', row = [], id, ctr, views, viewed, answer;
  for (let i = 0; i <= csv.length; i++) {
    const char = csv[i] ?? '\n';
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === '\n')) {
      row.push(value.trim());
      value = '';
      if (char !== '\n') continue;
      if (id === undefined) {
        id = row.findIndex(h => /^(Content|Video ID|Nội dung|Mã video)$/iu.test(h));
        ctr = row.findIndex(h => /^(Impressions click-through rate|CTR|T[ỷỉ] lệ nhấp.*hiển thị)(\s*\(%\))?$/iu.test(h));
        views = row.findIndex(h => /^(Views|Lượt xem|Số lượt xem)$/iu.test(h));
        viewed = row.findIndex(h => /^(Average percentage viewed|Phần trăm trung bình đã xem|T[ỷỉ] lệ xem trung bình)(\s*\(%\))?$/iu.test(h));
        check(id >= 0 && ctr >= 0, 'Studio CSV headers');
      } else if (row[id] === video) {
        const percent = row[ctr]?.replace(/\s*%$/u, '').replace(',', '.');
        check(answer === undefined && /^\d+(?:\.\d+)?$/u.test(percent) && Number(percent) <= 100,
          'unique Studio CTR percentage');
        answer = {ctrPercent:Number(percent)};
        // Leave ambiguous localized counts unknown. Never round a view
        // count or infer the denominator of a click-through rate.
        if (/^\d+$/u.test(row[views]) && Number.isSafeInteger(Number(row[views]))) {
          const pct = row[viewed]?.replace(/\s*%$/u, '').replace(',', '.');
          answer.overview = {views:Number(row[views])};
          if (/^\d+(?:\.\d+)?$/u.test(pct) && Number(pct) <= 10000) {
            answer.overview.averageViewPercentage = Number(pct);
          }
        }
      }
      row = [];
    } else value += char;
  }
  check(!quoted && answer !== undefined, 'Studio CSV data for this video');
  return answer;
}

export function studioCtr(csv,video) {
  return studioMeasures(csv,video).ctrPercent;
}

function localOverview(data, options) {
  check(typeof data?.video === 'string' && data.video === options.video &&
    /^[a-zA-Z0-9_-]{11}$/u.test(data.video), 'overview video');
  const {views,averageViewPercentage} = data;
  check(Number.isSafeInteger(views) && views >= 0 && (averageViewPercentage === undefined ||
    (Number.isFinite(averageViewPercentage) && averageViewPercentage >= 0 && averageViewPercentage <= 10000)),
    'overview metrics');
  if (data.from != null || data.to != null) {
    check(data.from === options.from && data.to === options.to, 'overview reporting window');
  }
  return {views,averageViewPercentage};
}

export function episodeFeedback(metadata, report, { video, from, to, overview, ctrPercent, synthetic, thumbnail, publishedOn, effort } = {}) {
  if (publishedOn != null) check(/^\d{4}-\d\d-\d\d$/u.test(publishedOn) && Number.isFinite(Date.parse(publishedOn)) &&
    new Date(publishedOn).toISOString().startsWith(publishedOn) && from && publishedOn <= from,'publication day');
  if (effort) check(['editingMinutes','costVnd'].every(k=>Number.isSafeInteger(effort[k]) && effort[k]>=0),'production cost');
  const variant = thumbnail && metadata.thumbnails?.find(t => t.layout === thumbnail);
  if (thumbnail != null) check(variant && /^[a-f0-9]{64}$/.test(variant.digest),'thumbnail attribution');
  const suggestions = report.dips.slice(0, 5).map(d => ({
    start: d.start, end: d.end, chapter: d.chapter, shot: d.shot, dropPoints: Number((d.drop * 100).toFixed(2)),
    review: d.start < 30 ? 'Thử đưa tình huống chính lên sớm hơn và đối chiếu với lời hứa trên ảnh bìa.' :
      metadata.chapters.some(c => c.start >= d.start && c.start < d.end) ?
        'Xem lại điểm nối chương và thử rút gọn phần dẫn nhập.' :
        'Kiểm tra đoạn hình lặp, khoảng lặng và độ khớp giữa lời kể với hình minh họa.',
  }));
  return { episode: metadata.id, metadataHash: hash(metadata), video, from, to, overview, ctrPercent,
    ...(synthetic === true && {synthetic:true}), ...(publishedOn && {publishedOn}), ...(effort && {effort}),
    ...(variant && {thumbnail:{layout:variant.layout,digest:variant.digest}}),
    ...report, suggestions };
}

// Compute the maximum adjacent drop per phase, independent of the reporting
// threshold used to print human-readable highlights. A missing phase is unknown.
function indexedMeasurements(metadata,feedback) {
  const {video,from,to,overview,ctrPercent,metadataHash} = feedback;
  const info = {video,from,to,overview,ctrPercent,metadataHash};
  if (feedback.publishedOn) info.publishedOn = feedback.publishedOn;
  if (feedback.effort) info.effort = {editingMinutes:feedback.effort.editingMinutes,costVnd:feedback.effort.costVnd};
  if (feedback.thumbnail) {
    const {layout,digest} = feedback.thumbnail;
    check(metadata.thumbnails?.some(t=>t.layout===layout && t.digest === digest && digest),'feedback thumbnail');
    info.thumbnail = {layout,digest};
  }
  if (!Array.isArray(feedback.samples)) return info;
  const rows = feedback.samples.map(s => ({
    elapsedVideoTimeRatio:s.end / metadata.duration, audienceWatchRatio:s.watched,
  }));
  const report = retentionReport(metadata,rows,feedback.threshold);
  const retention = {};
  for (const {start,drop} of report.samples) {
    if (drop == null) continue;
    const key = start < 30 ? 'openingDropPoints' : 'bodyDropPoints';
    retention[key] = Math.max(retention[key] ?? 0, Number((100*drop).toFixed(4)));
  }
  return {...info, retention, suggestions:episodeFeedback(metadata,report).suggestions};
}

// Index only real, completed manifests. Ignore cached work, drafts, symbolic
// links, and feedback that no longer belongs to the current cut.
export async function channelHistory(root, channel) {
  check(typeof root === 'string' && root.trim() && typeof channel === 'string' && channel.trim(), 'root/channel');
  // Standalone packagers copy the media modules without the strategy engine.
  const { appliedTrials } = await import('../strategy/feedback.mjs');
  const { surveyFor, surveyLevels } = await import('../strategy/survey.mjs');
  const episodes = [];
  async function visit(dir) {
    const files = await readdir(dir, { withFileTypes: true });
    const has = name => files.some(entry => entry.name === name && entry.isFile());
    if (has('youtube.json')) {
      const path = join(dir, 'youtube.json');
      const m = await loadJSON(path);
      if (m.channel === channel) {
        validateTimeline(m.chapters, m.duration);
        const feedback = has('feedback.json') ? await loadJSON(join(dir, 'feedback.json')) : null;
        const releaseHash = hash(m);
        const production = has('production.json') ? await loadJSON(join(dir,'production.json')).catch(()=>null) : null;
        const snapshot = has('strategy.json') ? await loadJSON(join(dir, 'strategy.json')) : null;
        const { releaseHash: published, ...strategy } = snapshot ?? {};
        const needsStrategy = Object.hasOwn(m, 'strategyHash') || files.some(f => f.name === 'strategy.json');
        const bound = strategy.version === 1 && published === releaseHash &&
          (m.strategyHash === undefined || m.strategyHash === hash(strategy)) &&
          strategy.context?.channel === channel && (strategy.context.series == null ||
            (typeof strategy.context.series === 'string' && strategy.context.series.trim().length > 0));
        // A stale or invalid strategy must not leak a series into the ungrouped cohort.
        const review = has('review.json') ? await loadJSON(join(dir,'review.json')) : null;
        // An outline alone cannot establish that a trial made it into a release.
        const reviewed = review?.releaseHash === releaseHash && review?.masterHash === m.masterHash &&
          Array.isArray(review.trials) && review.approved === true;
        const applied = Array.isArray(strategy.applied) ? strategy.applied : [];
        const confirmed = reviewed ? applied.filter(id=>review.trials.includes(id)) :
          strategy.trialMode === 'outline-reviewed' ? [] : applied;
        const trials = bound ? appliedTrials({...snapshot,applied:confirmed}) : [];
        const matched = feedback?.metadataHash === releaseHash && feedback.episode === m.id &&
          (!m.masterHash || (has('master.mp4') && [...(m.thumbnails ?? []),...(m.shorts ?? [])].every(t=>has(t.file)) &&
            await reviewRelease(dir,m,reviewed ? review.trials : []).then(()=>true,()=>false))) &&
          feedback.synthetic !== true && (!review || reviewed) &&
          (!needsStrategy || bound);
        // Invalid, stale and simulated surveys never replace real viewing metrics.
        const surveys = {};
        if (matched && m.masterHash) for (const level of surveyLevels) {
          const name = 'survey-' + level + '.json';
          if (!has(name)) continue;
          const survey = surveyFor(await loadJSON(join(dir,name),4096).catch(()=>null),feedback);
          if (survey?.level===level) surveys[level] = survey;
        }
        episodes.push({ id: m.id, title: m.title, duration: m.duration, chapters: m.chapters.length,
          package: relative(root, path), packagedAt: (await stat(path)).mtime.toISOString(), releaseHash,
          ...(bound && { series:snapshot.context.series ?? null, strategyVideo:snapshot.context.video,
            trials }),
          ...(production?.releaseHash === releaseHash && {renderMs:production.elapsedMs}),
          ...(matched && indexedMeasurements(m,feedback)),
          ...(Object.keys(surveys).length && {surveys}),
        });
      }
      return;
    }
    for (const entry of files) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !['draft', 'node_modules'].includes(entry.name)) {
        await visit(join(dir, entry.name));
      }
    }
  }
  await visit(root);
  episodes.sort((a, b) => b.packagedAt.localeCompare(a.packagedAt) || a.package.localeCompare(b.package));
  return { channel, count: episodes.length, episodes };
}

// Operator attestation after watching the cut and checking all public surfaces.
export async function reviewRelease(dir,metadata,trials=[]) {
  const releaseHash = hash(metadata);
  check(Array.isArray(trials) && new Set(trials).size === trials.length,'review trials');
  check(await digest(join(dir,'master.mp4')) === metadata.masterHash,'review master');
  const media = [metadata.masterHash];
  for (const t of [...metadata.thumbnails,...metadata.shorts]) {
    check(/^(?:short-\d{2}\.mp4|thumbnail-(?:left|bottom)\.jpg)$/.test(t.file) &&
      await digest(join(dir,t.file)) === t.digest,'review media');
    media.push(t.digest);
  }
  check(hash(media) === metadata.mediaHash && !metadata.descriptionOverBudget,'review package');
  if (metadata.strategyHash) {
    const {releaseHash:expected,...snapshot} = await loadJSON(join(dir,'strategy.json'));
    check(releaseHash === expected && hash(snapshot) === metadata.strategyHash &&
      trials.every(id=>snapshot.applied.includes(id)),'review strategy');
  } else check(!trials.length,'review without strategy');
  return {approved:true,releaseHash,masterHash:metadata.masterHash,trials,reviewedAt:new Date().toISOString()};
}

async function cli([cmd, ...args]) {
  const strings = { type: 'string' }, flag = { type: 'boolean' };
  const reports = { thumbnail:strings, 'published-on':strings, 'editing-minutes':strings, 'cost-vnd':strings, metadata: strings, threshold: strings, video: strings, studio: strings, save: flag };
  const options = {
    upload: { metadata: strings, master: strings, 'confirm-private': flag, 'publish-at': strings, 'confirm-schedule': flag },
    retention: { ...reports, synthetic:flag, input: strings, 'overview-json': strings, from: strings, to: strings },
    survey: {metadata:strings, input:strings, synthetic:flag, save:flag},
    analytics: { ...reports, from: strings, to: strings, overview: flag },
    index: { root: strings, channel: strings },
    review: {metadata:strings, 'confirm-reviewed':flag, 'confirm-numbers':flag, trial:{type:'string',multiple:true}},
  };
  check(Object.hasOwn(options, cmd), 'command. See documentary/CHANNEL.md');
  const { values: v } = parseArgs({ args, options: options[cmd] });
  if (cmd === 'index') {
    const history = await channelHistory(v.root, v.channel);
    await saveJSON(join(v.root, 'channel-history.json'), history);
    return history;
  }
  check(v.metadata, '--metadata');
  const metadata = await json(v.metadata);
  if (cmd === 'survey') {
    check(v.input,'--input');
    const { surveyFor } = await import('../strategy/survey.mjs');
    const dir = dirname(resolve(v.metadata));
    const synthetic = v.synthetic === true;
    const suffix = synthetic ? '-synthetic.json' : '.json';
    const feedback = await loadJSON(join(dir,'feedback'+suffix));
    check(metadata.masterHash && feedback.episode === metadata.id && feedback.metadataHash === hash(metadata),
      'survey release');
    await reviewRelease(dir,metadata);
    // A malformed input must not print a fragment of an individual response.
    const survey = surveyFor(await loadJSON(v.input,4096).catch(()=>null),feedback,synthetic);
    check(survey,'survey counts, fields, video, release, audience or reporting window');
    if (v.save) await saveJSON(join(dir,'survey-'+survey.level+suffix),survey);
    return survey;
  }
  if (cmd === 'review') {
    check(v['confirm-reviewed'] === true,'final editorial confirmation');
    const dir = dirname(resolve(v.metadata));
    if (metadata.numericSpeech && metadata.numericSpeech.audio !== 'numeric-asr') {
      check(v['confirm-numbers'] === true,'listen to numeric checkpoints and pass --confirm-numbers');
    }
    const record = await reviewRelease(dir,metadata,v.trial ?? []);
    if (v['confirm-numbers']) record.numbersChecked = true;
    await saveJSON(join(dir,'review.json'),record);
    return record;
  }
  if (cmd === 'upload') {
    check(v.master, '--master');
    if (metadata.masterHash) {
      const dir = dirname(resolve(v.metadata));
      const approved = await loadJSON(join(dir,'review.json'));
      const actual = await reviewRelease(dir,metadata,approved.trials);
      if (metadata.numericSpeech && metadata.numericSpeech.audio !== 'numeric-asr') {
        check(approved.numbersChecked === true,'numeric speech review');
      }
      check(approved.approved && actual.releaseHash === approved.releaseHash &&
        actual.masterHash === approved.masterHash,'release review');
    }
    return uploadPrivate({ master: v.master, metadata, publishAt: v['publish-at'],
      confirmPrivate: v['confirm-private'], confirmSchedule: v['confirm-schedule'] });
  }
  check(cmd === 'analytics' || v.input, '--input');
  const {ctrPercent,overview:studioOverview} = v.studio ?
    studioMeasures(await readFile(v.studio, 'utf8'), v.video) : {};
  if (cmd === 'retention' && (v.from != null || v.to != null)) {
    check([v.from,v.to].every(d => /^\d{4}-\d\d-\d\d$/u.test(d) && Number.isFinite(Date.parse(d)) &&
      new Date(d).toISOString().startsWith(d)) && v.from <= v.to, 'retention date range');
  }
  const data = cmd === 'analytics' ? await fetchRetention(v) : await json(v.input);
  const report = retentionReport(metadata, data, Number(v.threshold ?? 0.05));
  const overview = v.overview ? await fetchOverview(v) :
    v['overview-json'] ? localOverview(await loadJSON(v['overview-json']), v) : studioOverview;
  const effort = v['editing-minutes'] != null || v['cost-vnd'] != null ?
    {editingMinutes:Number(v['editing-minutes']),costVnd:Number(v['cost-vnd'])} : undefined;
  const feedback = episodeFeedback(metadata, report, { ...v, overview, ctrPercent, publishedOn:v['published-on'],effort });
  if (v.save) await saveJSON(join(dirname(v.metadata), v.synthetic ? 'feedback-synthetic.json' : 'feedback.json'), feedback);
  return feedback;
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await cli(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
