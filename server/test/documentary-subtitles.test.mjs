import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { masterEpisode } from '../documentary/mix.mjs';
import { auditSpeech, checkSubtitles } from '../documentary/speech-audit.mjs';

const encoders = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8' }).stdout ?? '';
const skip = ['libx264 ', ' aac ', ' mov_text '].every(codec => encoders.includes(codec))
  ? false : 'Requires FFmpeg with libx264, AAC and mov_text';
const run = (command, ...args) => execFileSync(command, ['-v', 'error', ...args],
  { encoding: 'utf8', timeout: 30000 });
const inspect = path => JSON.parse(run('ffprobe', '-show_streams', '-of', 'json', path)).streams;
const digest = path => run('ffmpeg', '-i', path, '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'streamhash', '-');
const captions = path => run('ffmpeg', '-i', path, '-map', '0:s:0', '-f', 'srt', '-').replaceAll('\r', '').trim();

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "Phụ đề ' % "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'clip.mp4');
  run('ffmpeg', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=10:d=3', '-f', 'lavfi', '-i', 'sine=d=3',
    '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path);
  const mix = (input, options = {}) => masterEpisode({ dir, width: 320, height: 180, fps: 10,
    previewMaxBytes: 329000, inputs: [{ path, ...input }], ...options });
  return { dir, mix };
}

test('selectable Vietnamese subtitles are off by default, clipped in the preview and independent of audio/video',
  { skip }, async t => {
    const { dir, mix } = await setup(t);
    const spoken = 'Năm hai nghìn không trăm hai mươi lăm, tăng mười bảy phần trăm. ' +
      'Công suất là một trăm tám mươi ghi ga oát. Kết thúc.';
    const { master, preview, qa } = await mix({ spoken, cues: [
      { start: 0.1, end: 0.6, text: 'Năm 2025, tăng 17%.' },
      { start: 0.7, end: 1.7, text: 'Công suất là 180 GW.' },
      { start: 2, end: 3, text: 'Kết thúc.' },
    ] }, { language: 'vi-VN' });
    assert.equal(qa.preview.duration, 1);
    assert.deepEqual(qa.speech,{narrated:1,numeric:1,matchedSidecars:1,audio:'unmeasured',
      checkpoints:[{start:0,end:3}]});
    for (const output of [master, preview]) {
      const [video, audio, subtitle] = inspect(output);
      assert.equal(video.disposition.default, 1);
      assert.equal(audio.disposition.default, 1);
      assert.equal(subtitle.codec_name, 'mov_text');
      assert.equal(subtitle.disposition.default, 0);
      assert.equal(subtitle.disposition.forced, 0);
      assert.equal(subtitle.tags.language, 'vie');
      assert.equal(Number(subtitle.duration), output === master ? 3 : 1);
    }
    assert.deepEqual(qa.master.subtitles, { language: 'vie', cues: 3, default: false });
    assert.deepEqual(qa.preview.subtitles, { language: 'vie', cues: 2, default: false });
    const srt = await readFile(join(dir, 'captions.srt'), 'utf8');
    assert.equal(captions(master), srt.trim());
    assert.match(srt, /00:00:00,100 --> 00:00:00,600\nNăm 2025, tăng 17%\./);
    assert.match(captions(preview), /00:00:00,700 --> 00:00:01,000\nCông suất là 180 GW\.$/);
    const hashes = [digest(master), digest(preview)];
    await mix({});
    assert.deepEqual([digest(master), digest(preview)], hashes);
    assert.equal(inspect(master).length, 2);
    assert.equal(inspect(preview).length, 2);
    await assert.rejects(readFile(join(dir, 'captions.srt')), { code: 'ENOENT' });
  });

test('rich text and time arrows are inert, long captions paginate and later cues stay out of the preview',
  { skip }, async t => {
    const { dir, mix } = await setup(t);
    const words = 'The entire city used 10 GW before noon. A second power station opened yesterday. ' +
      'Do we know how much reserve capacity remains?';
    const { master, preview, qa } = await mix({ cues: [
      { start: 1, end: 1.6, text: '<i>100%</i> {\\an8} \\N\n\n0 --> 1' },
      { start: 1.7, end: 3, text: words },
    ] }, { language: 'en-US' });
    assert.equal(inspect(preview).length, 2);
    assert.equal(qa.preview.subtitles, undefined);
    assert.equal(inspect(master)[2].tags.language, 'eng');
    const text = captions(master);
    assert.doesNotMatch(text, /<i>|\\an8|\\N|0 --> 1/);
    assert.match(text, /100%/);
    assert.equal(text, (await readFile(join(dir, 'captions.srt'), 'utf8')).trim());
    const pages = text.split('\n\n').slice(1).map(p => p.split('\n'));
    assert.ok(pages.length >= 2 && pages.every(p => p.length <= 4));
    assert.ok(pages[0][1].startsWith('00:00:01,700'));
    assert.ok(pages.at(-1)[1].endsWith('00:00:03,000'));
    for (let i = 1; i < pages.length; i++) {
      assert.equal(pages[i][1].slice(0, 12), pages[i - 1][1].slice(-12));
    }
    assert.equal(pages.flatMap(p => p.slice(2)).join(' '), words);
  });

test('Vietnamese captions balance short final lines and keep the amount beside the unit', {skip}, async t => {
  const { mix } = await setup(t);
  const words = 'Nếu công suất đạt 1,5 GW, chuyện gì sẽ xảy ra?';
  const { master } = await mix({lines: words});
  const lines = captions(master).split('\n').slice(2);
  assert.equal(lines.join(' '),words);
  assert.equal(lines.length,2);
  assert.ok(lines.every(line => line.length > 12 && line.length <= 42));
  assert.match(lines.join('\n'),/1,5 GW/);
});

test('ASR uses spoken words when present and the displayed text otherwise',
  { skip: skip || (spawnSync('python3', ['-V']).status !== 0 && 'Requires Python 3') }, async t => {
    const { dir } = await setup(t);
    // Isolate the Python fixture in the child process's cwd. No model downloads.
    await writeFile(join(dir, 'faster_whisper.py'), `
from types import SimpleNamespace as Cue
class WhisperModel:
    def __init__(self, *a, **kw):
        assert kw['local_files_only']
    def transcribe(self, path, beam_size, word_timestamps):
        assert word_timestamps
        return [Cue(words=[Cue(start=0, end=1, word='mười bảy phần trăm'),
                           Cue(start=3, end=4, word='Cuối cùng')])], None
`);
    const module = new URL('../documentary/mix.mjs', import.meta.url);
    const path = join(dir, 'clip.mp4');
    const config = { dir, asrModel: dir, width: 320, height: 180, fps: 10, language: 'fr', inputs: [
      { path, spoken: 'mười bảy phần trăm', lines: '17%' }, { path, lines: 'Cuối cùng' },
    ] };
    execFileSync(process.execPath, ['--input-type=module', '-e',
      `import { masterEpisode } from '${module.href}'; await masterEpisode(JSON.parse(process.argv[1]));`,
      JSON.stringify(config)], { cwd: dir, timeout: 60000 });
    const qa = JSON.parse(await readFile(join(dir, 'mix-qa.json')));
    assert.deepEqual(qa.chapters.map(c => c.asr.words), [4, 2]);
    assert.deepEqual(qa.chapters.map(c => c.asr.errors), [0, 0]);
    assert.equal(qa.speech.audio,'wer-only');
    assert.match(captions(join(dir, 'master.mp4')), /17%/);
    assert.equal(qa.master.subtitles.language, 'und');
  });

test('decoded MP4 subtitle mismatches preserve precise offending time and fail closed', () => {
  const cue='1\n00:00:00,301 --> 00:00:01,800\nCông suất 10 mW.';
  checkSubtitles(cue+'\n',cue.replaceAll('\n','\r\n'));
  for (const broken of ['',cue.replace('10','11'),cue.replace('mW','MW'),cue.replace('301','302')]) {
    assert.throws(()=>checkSubtitles(cue,broken,'master'),
      error=>error.code==='VIDEO_SPEECH' && error.report.start===.301 && error.report.end===1.8);
  }
});

test('numeric speech rejects changed, missing, extra, reversed and incorrectly scaled measurements',
  {skip:spawnSync('python3',['-V']).status!==0}, async () => {
    const audit = heard=>auditSpeech([{input:{id:'a'},start:2,end:6,
      captions:['Công suất 10 mW, tăng 5%.'],heard}],{language:'vi',measured:true,required:true});
    assert.equal((await audit('Công suất mười mi li oát, tăng năm phần trăm.')).audio,'numeric-asr');
    assert.equal((await audit('Công suất 10 mW, tăng 5%.')).numeric,1);
    for (const heard of ['10 MW, tăng 5%', '10 mWh, tăng 5%', '10 mW, tăng 15%', '10 mW', '',
      'tăng 5%, 10 mW', '10 mW, tăng 5% và 8%', '-10 mW, tăng 5%']) {
      await assert.rejects(audit(heard),error=>error.code==='VIDEO_SPEECH' && error.report.id==='a' &&
        error.report.start===2 && error.report.end===6);
    }
  });

test('failure on the actual master blocks replacement, keeps private timestamps and clears on success',
  {skip:skip || spawnSync('python3',['-V']).status!==0}, async t=>{
    const {dir,mix}=await setup(t);
    const line={lines:'Công suất 10 MW.',spoken:'Công suất mười mê ga oát.'};
    const {master,preview}=await mix(line);
    const approved=[digest(master),digest(preview)];
    await assert.rejects(mix({...line,spoken:'Công suất mười mi li oát.'}),/captions and expected speech differ/);
    await assert.rejects(mix({...line,cues:[{start:0,end:1,text:'Công suất 10 GW.'}]}),/script and captions differ/);
    await assert.rejects(mix(line,{requireNumericAsr:true}),/requires local ASR/);
    await writeFile(join(dir,'faster_whisper.py'),[
      'from types import SimpleNamespace as Cue',
      'class WhisperModel:',
      '    def __init__(self, *a, **kw): assert kw["local_files_only"]',
      '    def transcribe(self, path, beam_size, word_timestamps):',
      '        assert path.endswith("/master.mp4") and word_timestamps',
      '        return [Cue(words=[Cue(start=0, end=1, word="10 GW")])], None',
    ].join('\n'));
    const module=new URL('../documentary/mix.mjs',import.meta.url);
    const config={dir,asrModel:dir,width:320,height:180,fps:10,
      inputs:[{...line,path:join(dir,'clip.mp4'),id:'first'}]};
    const child=spawnSync(process.execPath,['--input-type=module','-e',
      "import { masterEpisode } from '"+module.href+"'; await masterEpisode(JSON.parse(process.argv[1]));",
      JSON.stringify(config)],{cwd:dir,timeout:60000,encoding:'utf8'});
    assert.equal(child.status,1);
    assert.match(child.stderr,/numeric ASR mismatch at 0–3 s/);
    const report=join(dir,'mix-rejection.json');
    assert.deepEqual(JSON.parse(await readFile(report)),{reason:'numeric ASR mismatch',start:0,end:3,id:'first'});
    assert.deepEqual([digest(master),digest(preview)],approved);
    await mix(line);
    await assert.rejects(readFile(report),{code:'ENOENT'});
  });
