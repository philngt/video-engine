import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchOverview, fetchRetention, loadChannel, packageEpisode, retentionReport, studioCtr, uploadPrivate } from '../documentary/channel.mjs';

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'documentary-channel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const video = 'exampleTEST';
const timeline = {
  duration: 30,
  chapters: ['Dấu vết', 'Xác minh', 'Lời giải'].map((title, i) => ({
    title, start: i * 10, end: i * 10 + 10, shots: [{ id: 's' + i, start: i * 10, end: i * 10 + 10 }],
  })),
};
test('Channel profile merges partial defaults and rejects unsafe filters and unknown options', async t => {
  const path = join(await workspace(t), 'channel.json');
  const load = async value => {
    await writeFile(path, JSON.stringify(value));
    return loadChannel(path);
  };
  const profile = await load({ name: 'Bản tin', colors: { accent: '#123abc' }, preview: { maxBytes: 2000000 } });
  assert.equal(profile.voice, 'Adam');
  assert.equal(profile.colors.text, '#FFFFFF');
  assert.equal(profile.colors.accent, '#123abc');
  profile.thumbnailVariants.pop();
  assert.equal((await loadChannel()).thumbnailVariants.length, 2);
  for (const invalid of [null, { colors: { text: 'red,t=fill' } }, { thumbnailVariants: ['left', 'left'] },
    { preview: { maxBytes: 50000001 } }, { font: '/font.ttf:drawtext=/tmp/font.ttf' }, { upload: true }]) {
    await assert.rejects(load(invalid), /Invalid/);
  }
});
test('Packaging produces Vietnamese JPG variants, markers, fiction disclosure and a vertical clip with audio', async t => {
  const channel = await loadChannel();
  if (!spawnSync('ffmpeg', ['-filters'], { encoding: 'utf8' }).stdout?.includes('drawtext') ||
    spawnSync('ffprobe', ['-version']).status !== 0 ||
    !(await access(channel.font).then(() => true, () => false))) return t.skip('Install FFmpeg drawtext, ffprobe and DejaVu');
  const dir = await workspace(t);
  const master = join(dir, 'final.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=4',
    '-f', 'lavfi', '-i', 'sine=frequency=320:sample_rate=16000', '-t', '30', '-threads', '1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', master]);
  const bytes = await readFile(master);
  const episode = { id: 'demo', title: "Điều gì xảy ra? 100% 'thật' [mô phỏng]", description: 'Tập thử',
    fiction: true, credits: ['Tư liệu minh họa'], shorts: [{ start: 10, end: 11, title: 'Đây là gì?' }] };
  const input = { ...timeline, dir, master, channel, episode };
  const output = await packageEpisode(input);
  assert.deepEqual(await readFile(master), bytes);
  const metadata = JSON.parse(await readFile(output.metadata));
  assert.equal(metadata.chapterTimestamps, true);
  assert.equal(metadata.description + '\n', await readFile(output.description, 'utf8'));
  assert.match(metadata.description, /hư cấu[^]*00:00 Dấu vết\n00:10 Xác minh\n00:20 Lời giải[^]*Tư liệu minh họa/);
  const probe = path => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams',
    '-show_format', path], { encoding: 'utf8' }));
  assert.equal(output.thumbnails.length, 2);
  for (const path of output.thumbnails) {
    const [img] = probe(path).streams;
    assert.deepEqual([img.width, img.height, img.codec_name], [1280, 720, 'mjpeg']);
  }
  const short = probe(output.shorts[0]);
  assert.deepEqual(short.streams.map(s => s.codec_name), ['h264', 'aac']);
  assert.deepEqual([short.streams[0].width, short.streams[0].height], [720, 1280]);
  assert.ok(Math.abs(Number(short.format.duration) - 1) < 0.1);
  await assert.rejects(packageEpisode({ ...input, episode: { ...episode, shorts: [{ start: 1, end: 31 }] } }),
    /short interval/);
  const reduced = await packageEpisode({ ...input, episode: { title: 'Có thật không?' },
    chapters: [{ title: 'Chỉ một chương', start: 0, end: 30 }] });
  await assert.rejects(access(output.shorts[0]), {code:'ENOENT'});
  assert.equal((await readFile(reduced.description, 'utf8')).trim(), 'Có thật không?');
});

test('Analytics accepts official fields in any order and maps adjacent drops to actual times', async () => {
  const meta = { duration: 100, chapters: [{ title: 'A', start: 0, end: 50, shots: [{ id: 'a', start: 0, end: 50 }] },
    { title: 'B', start: 50, end: 100, shots: [{ id: 'b', start: 50, end: 100 }] }] };
  const response = await fetchRetention({ video, from: '2026-10-01', to: '2026-10-10', token: 'test',
    fetchImpl(url, options) {
      assert.equal(new URL(url).searchParams.get('filters'), 'video==' + video);
      assert.equal(options.method, 'GET');
      return Response.json({ columnHeaders: [{ name: 'audienceWatchRatio' }, { name: 'elapsedVideoTimeRatio' }],
        rows: [[0.98, 0.50], [1.1, 0.49], [0.97, 0.51], [0.1, 0.80]] });
    } });
  const report = retentionReport(meta, response);
  assert.equal(report.samples.length, 4);
  assert.equal(report.dips.length, 1);
  assert.equal(report.dips[0].shot, 'a');
  assert.equal(report.dips[0].drop, 0.12);
  assert.equal(report.samples[2].chapter, 'B');
  assert.deepEqual(retentionReport(meta, []).dips, []);
  assert.throws(() => retentionReport(meta, [{ elapsedVideoTimeRatio: 1.5, audienceWatchRatio: 1.2 }]), /row/);
  assert.equal(retentionReport(meta, [{ elapsedVideoTimeRatio: 0.50, audienceWatchRatio: 1.2 },
    { elapsedVideoTimeRatio: 0.51, audienceWatchRatio: 1.15 }]).dips[0].shot, 'b');
});

test('Private uploads require explicit confirmation, with a distinct opt-in for publication', async t => {
  const master = join(await workspace(t), 'master.mp4');
  await writeFile(master, 'mock');
  let requests = 0;
  const future = '2099-01-01T00:00:00Z';
  const options = { master, metadata: { title: 'Độc lập', description: 'Giới thiệu', publishAt: future },
    token: 'test', fetchImpl(url, opts) {
      requests++;
      assert.equal(opts.redirect, 'error');
      if (opts.method === 'POST') {
        assert.equal(new URL(url).searchParams.get('notifySubscribers'), 'false');
        assert.deepEqual(JSON.parse(opts.body).status, requests === 1 ?
          { privacyStatus: 'private' } : { privacyStatus: 'private', publishAt: future });
        return new Response('', { headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test' } });
      }
      assert.equal(opts.method, 'PUT');
      assert.equal(opts.body.size, 4);
      return Response.json({ id: video, status: { privacyStatus: 'private' } });
    } };
  await assert.rejects(uploadPrivate(options), /confirmation/);
  options.confirmPrivate = true;
  await assert.rejects(uploadPrivate({ ...options, publishAt: future }), /schedule/);
  await assert.rejects(uploadPrivate({ ...options, publishAt: '2000-01-01T00:00:00Z', confirmSchedule: true }), /schedule/);
  assert.equal(requests, 0);
  assert.equal((await uploadPrivate(options)).id, video);
  await uploadPrivate({ ...options, publishAt: future, confirmSchedule: true });
  assert.equal(requests, 4);
  await assert.rejects(uploadPrivate({ ...options, fetchImpl: () =>
    new Response('', { headers: { location: 'https://example.com/upload/youtube/v3/videos' } }) }), /endpoint/);
});

test('Overview uses an undimensioned API request and preserves zero distinct from missing data', async () => {
  const options = { video, token: 'test', from: '2026-11-01', to: '2026-12-01' };
  const summary = await fetchOverview({ ...options, fetchImpl(url) {
    const query = new URL(url).searchParams;
    assert.equal(query.get('filters'), 'video==' + video);
    assert.equal(query.has('dimensions'), false);
    const metrics = query.get('metrics').split(',').reverse();
    return Response.json({ columnHeaders: metrics.map(name => ({ name })),
      rows: [metrics.map(m => ({ views: 600, subscribersGained: 13, averageViewDuration: 89,
        averageViewPercentage: 62.5 }[m] ?? 0))] });
  } });
  assert.equal(summary.views, 600);
  assert.equal(summary.averageViewPercentage, 62.5);
  assert.equal(summary.subscribersGained, 13);
  assert.equal(summary.comments, 0);
  assert.equal(await fetchOverview({ ...options, fetchImpl: () => Response.json({ columnHeaders: [] }) }), null);
});

test('Studio CSV reads only the requested video and rejects ambiguous matches', () => {
  const csv = '\uFEFFContent,Video title,Impressions click-through rate (%)\r\nTotal,,4.08\r\n' +
    video + ',"Một, ""hai""\nba",3.9%';
  assert.equal(studioCtr(csv, video), 3.9);
  assert.equal(studioCtr('Nội dung;Tỷ lệ nhấp của số lượt hiển thị (%)\n' + video + ';4,52', video), 4.52);
  assert.throws(() => studioCtr(csv, 'unavailable'), /data/);
  assert.throws(() => studioCtr(csv + '\n' + video + ',,3.0', video), /unique/);
});

test('Local CLI links feedback to the matching release and skips drafts, stale reports and other channels', async t => {
  const { mkdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const root = await workspace(t);
  const run = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('../documentary/channel.mjs', import.meta.url)), ...args], { encoding: 'utf8' }));
  const meta = { ...timeline, id: 'ep01', title: 'Tập đầu', channel: 'Một' };
  for (const [path, channel] of [['first/release', 'Một'], ['first/draft', 'Một'], ['other/release', 'Hai']]) {
    await mkdir(join(root, path), { recursive: true });
    await writeFile(join(root, path, 'youtube.json'), JSON.stringify({ ...meta, channel }));
  }
  const manifest = join(root, 'first/release/youtube.json');
  const input = join(root, 'rows.json');
  const studio = join(root, 'table.csv');
  await writeFile(studio, 'Content,CTR\n' + video + ',4.1');
  await writeFile(input, JSON.stringify([{ elapsedVideoTimeRatio: 0.09, audienceWatchRatio: 0.9 },
    { elapsedVideoTimeRatio: 0.1, audienceWatchRatio: 0.8 }]));
  run('retention', '--metadata', manifest, '--video', video, '--studio', studio, '--input', input, '--save');
  const feedback = JSON.parse(await readFile(join(root, 'first/release/feedback.json')));
  assert.equal(feedback.suggestions[0].dropPoints, 10);
  assert.equal(feedback.suggestions[0].shot, 's0');
  const history = () => run('index', '--root', root, '--channel', 'Một');
  const result = history();
  assert.equal(result.count, 1);
  assert.equal(result.episodes[0].ctrPercent, 4.1);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'channel-history.json'))), result);
  await writeFile(manifest, JSON.stringify({ ...meta, title: 'Bản sửa' }));
  assert.equal(history().episodes[0].suggestions, undefined);
});

const source = { id: 1, url: 'https://example.org/report', excerpt: 'private-note' };
const evidence = {
  sources: [source],
  entries: [
    { id:'s0', start:0, end:10, claim:'fact', sourceIds:[1], notes:'private-note' },
    { id:'s1', start:10, end:15, claim:'hypothesis', sourceIds:[1] },
    { id:'s2', start:15, end:20, claim:'hypothesis', sourceIds:[1] },
    { id:'s3', start:20, end:30, claim:'fiction', sourceIds:[] },
  ],
};
test('Disclosure rejects unsupported factual segments, unresolved citations and gaps before rendering', async t => {
  const dir = await workspace(t);
  for (const update of [{ sourceIds:[] }, { sourceIds:[99] }, { start:1 }, { end:29 }, { claim:'certain' }]) {
    const invalid = structuredClone(evidence);
    Object.assign(invalid.entries[0], update);
    await assert.rejects(packageEpisode({ ...timeline, dir, master:join(dir, 'missing.mp4'),
      episode:{ title:'Test', evidence:invalid } }), /evidence/);
  }
});

test('Disclosure follows the actual cut and keeps numbered sources separate from speculation', async t => {
  const channel = await loadChannel();
  if (!spawnSync('ffmpeg', ['-filters'], { encoding: 'utf8' }).stdout?.includes('drawtext') ||
    !(await access(channel.font).then(() => true, () => false))) return t.skip('Install FFmpeg drawtext and DejaVu');
  const dir = await workspace(t);
  const master = join(dir, 'final.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:size=320x180:rate=4',
    '-t', '30', '-threads', '1', '-c:v', 'libx264', '-preset', 'ultrafast', master]);
  const episode = { title:'Tương lai của máy móc', description:'Mở đầu', evidence,
    credits:[source.url, 'Studio A', source.url], shorts:[
      {start:9.5, end:10, title:'Dữ liệu'},
      {start:10, end:10.5, title:'Dự báo'},
      {start:19.5, end:20.5, title:'Diễn giải'},
      {start:20, end:20.5, title:'Minh họa'},
    ] };
  const pack = async (data, language = 'vi') => {
    const out = await packageEpisode({ ...timeline, channel:{...channel,language}, dir, master, episode:data });
    return JSON.parse(await readFile(out.metadata));
  };
  const meta = await pack(episode);
  assert.equal(meta.title, '[Giả thuyết · Hư cấu] Tương lai của máy móc');
  assert.deepEqual(meta.thumbnails.map(a => a.disclosure), ['Giả thuyết · Hư cấu','Giả thuyết · Hư cấu']);
  assert.deepEqual(meta.shorts.map(a => a.title), ['Dữ liệu','[Giả thuyết] Dự báo',
    '[Giả thuyết · Hư cấu] Diễn giải','[Hư cấu] Minh họa']);
  assert.match(meta.description, /00:00–00:10 Dữ kiện \[1\]/);
  assert.match(meta.description, /00:10–00:20 Giả thuyết \[1\]/);
  assert.match(meta.description, /00:20–00:30 Hư cấu/);
  assert.match(meta.description, /\[1\] https:\/\/example.org\/report\nStudio A/);
  assert.equal(meta.description.split(source.url).length, 2);
  assert.doesNotMatch(JSON.stringify(meta), /private-note/);
  const long = await pack({ ...episode, shorts:[], title:'Important '.repeat(17), description:'ể'.repeat(2400) }, 'en');
  assert.ok(long.title.length <= 100);
  assert.match(long.title, /^\[Hypothesis · Fiction\]/);
  assert.match(long.description, /00:10–00:20 Hypothesis \[1\]/);
  assert.ok(Buffer.byteLength(long.description) <= 5000);
  assert.equal(long.chapterTimestamps, true);
  const oversized = await pack({ ...episode, shorts:[], credits:['ỹ'.repeat(3000)] });
  assert.equal(oversized.descriptionOverBudget, true);
  assert.ok(oversized.description.includes(source.url));
  await assert.rejects(uploadPrivate({ master, metadata:oversized, confirmPrivate:true,
    fetchImpl() { assert.fail('Cannot upload an oversized bibliography'); } }), /YouTube metadata/);
});
