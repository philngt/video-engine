import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, loadJSON, saveJSON } from '../documentary/media.mjs';
import { planEpisode } from '../documentary/studio.mjs';
import { prepareStrategy } from '../strategy/index.mjs';

const studio = fileURLToPath(new URL('../documentary/studio.mjs', import.meta.url));
const channel = 'Tầm nhìn', series = 'Di chuyển', video = 'ep-1';
const configFor = (opening = {}, strategy = {}) => ({
  version:1, global:{production:{voice:'Adam'}},
  channels:{[channel]:{strategy:{audience:{viewer:'Người đi làm'}}, series:{[series]:{
    strategy:{content:{angle:'Từ bến xe'}}, videos:{[video]:{strategy, scenes:{opening}}},
  }}}},
});
const episode = () => ({
  id:video, title:'Chờ xe', channel:'channel.json', series, width:320, height:180, fps:24,
  chapters:['Ra bến','Về nhà'].map((title,i) => ({title, shots:[{
    id:i ? 'ending' : 'opening', kind:'terminal', data:{lines:[title]}, seconds:0.5,
  }]})), shortChapters:[0,0,1],
});
async function project(t) {
  const dir = await mkdtemp(join(tmpdir(),'studio-policy-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root = join(dir,'episode');
  await mkdir(root);
  const save = (file, data) => saveJSON(join(root,file),data);
  await save('channel.json',{name:channel});
  const cli = (action,...args) => JSON.parse(execFileSync(process.execPath,
    [studio,action,'episode.json',...args],{cwd:root,encoding:'utf8',stdio:'pipe',
      env:{PATH:process.env.PATH,LANG:'C.UTF-8',VIDEO_ENGINE_VOICE_DIR:join(dir,'tts')}}));
  return {root,dir,save,cli};
}

test('studio plan resolves the requested series, protects local paths and requires explicit trial attribution', async t => {
  const {save,cli} = await project(t);
  const config = configFor({production:{voice:'Bella'}},{growth:{maxShorts:1}});
  await save('../strategy.json',config);
  await save('../history.json',{channel, episodes:['abcdefghijk','lmnopqrstuv'].map(video => ({
    releaseHash:hash(video),metadataHash:hash(video),video,series,duration:100,overview:{views:800},ctrPercent:2,retention:{openingDropPoints:12},
  }))});
  await save('episode.json',{...episode(),series:'Khác',strategy:'../strategy.json',history:'../history.json'});
  assert.throws(()=>cli('plan'),/outside project/);
  assert.throws(()=>cli('plan','--strategy','../strategy.json'),/outside project/);
  const flags = ['--strategy','../strategy.json','--history','../history.json','--series',series];
  const {strategy,minimumSeconds,shorts} = cli('plan',...flags);
  assert.deepEqual(strategy.context,{channel,series,video,scene:null});
  assert.equal(Object.keys(strategy.groups).length,7);
  assert.equal(strategy.groups.audience.viewer,'Người đi làm');
  assert.equal(strategy.origins['content.angle'],'series');
  assert.equal(strategy.origins['growth.maxShorts'],'video');
  assert.deepEqual(strategy.scenes,{opening:{production:{voice:'Bella'}}});
  assert.equal(minimumSeconds,1);
  assert.equal(shorts,1);
  assert.equal(strategy.feedback.status,'ready');
  assert.deepEqual(strategy.recommended.sort(),['hook-earlier','packaging-specific']);
  assert.deepEqual(strategy.applied,[]);
  assert.throws(()=>cli('plan',...flags,'--trial','angle-payoff'),/Invalid strategy trial/);
  await save('channel.json',{name:channel,voice:'Mai'});
  const confirmed = cli('plan',...flags,'--trial','hook-earlier','--trial','packaging-specific').strategy;
  assert.deepEqual(confirmed.applied,['hook-earlier','packaging-specific']);
  assert.equal(confirmed.groups.production.voice,'Mai');
  assert.equal(confirmed.origins['production.voice'],'channel');
  assert.deepEqual(confirmed.scenes,{opening:{production:{voice:'Bella'}}});
});

test('declared timings, scene evidence, normalized IDs and explicit clip requests are checked before rendering', () => {
  const spec = episode(), shot = spec.chapters[0].shots[0];
  const plan = (scene,policy) => planEpisode(spec,'vi',
    prepareStrategy({channel,series,video,config:configFor(scene,policy)}));
  const record = {url:'https://example.org/route',summary:'Tuyến xe có 12 điểm dừng.',
    reliability:'independent',reason:'Khảo sát độc lập'};
  spec.sourceRecords = [record];
  Object.assign(shot,{claim:'fact',sources:[record.url],support:[record.summary],data:{lines:[record.summary]}});
  assert.throws(()=>plan({evidence:{requirePrimary:true}}),/evidence.requirePrimary/);
  assert.throws(()=>plan({evidence:{minSources:2}}),/evidence.minSources/);
  assert.deepEqual(plan().clips.shortChapters,[0,1]);
  spec.shorts = Array.from({length:4},(_,i)=>({start:i,end:i+1}));
  assert.deepEqual(plan().clips.shorts,spec.shorts);
  assert.deepEqual(plan({},{growth:{maxShorts:0}}).clips,{shorts:[],shortChapters:[]});
  shot.seconds = 1;
  assert.throws(()=>plan({},{production:{maxSeconds:1}}),/production.maxSeconds/);
  shot.seconds = 2;
  assert.throws(()=>plan({production:{maxSeconds:1}}),/production.maxSeconds/);
  shot.id = ' ending ';
  assert.throws(()=>plan(),/shot.id/);
});

const skip = !spawnSync('ffmpeg',['-filters'],{encoding:'utf8'}).stdout?.includes('drawtext') ||
  spawnSync('python3',['-c','import PIL']).status !== 0;
test('studio applies a scene voice and worker cap, reuses unchanged cuts and checks measured duration during assembly',
  {skip}, async t => {
  const {root,dir,save,cli} = await project(t);
  // A local TTS stand-in logs the actual preset and produces one second of
  // sound per cut, intentionally longer than each declared minimum.
  const bin = join(dir,'tts','venv','bin');
  await mkdir(bin,{recursive:true});
  await writeFile(join(bin,'python'),`#!/usr/bin/env python3
import os, subprocess, sys
assert '--offline' in sys.argv
os.mkdir('voice')
with open('voice/preset', 'w') as f:
    f.write(sys.argv[sys.argv.index('--voice') + 1])
with open('lines.txt') as src, open('voice/00.spoken.txt','w') as dst:
    dst.write(src.read().strip())
subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','sine=d=1','voice/00.wav'],check=True)
`,{mode:0o700});
  const spec = episode();
  for (const chapter of spec.chapters) chapter.shots[0].say = 'Giả sử xe tới trễ.';
  await save('episode.json',{...spec,strategy:'strategy.json'});
  const configure = (voice,viewer,maxSeconds=0) => save('strategy.json',configFor(
    {production:{voice,maxWorkers:1}}, {audience:{viewer},growth:{maxShorts:0},production:{maxSeconds}}));
  await configure('Bella','Chỉ dùng nội bộ');
  const release = join(root,'build',video,'release');
  const result = cli('render','--workers','4');
  assert.equal(result.cached,0);
  const production = await loadJSON(join(release,'production.json'));
  assert.equal(production.settings.workers,1);
  const voices = await Promise.all(production.shots.map(({key}) =>
    readFile(join(release,'.cache',key,'voice','preset'),'utf8')));
  assert.deepEqual(voices,['Bella','Adam']);
  const metadata = await loadJSON(join(release,'youtube.json'));
  assert.deepEqual(metadata.shorts,[]);
  assert.doesNotMatch(JSON.stringify(metadata),/Chỉ dùng nội bộ/);
  const strategy = await loadJSON(join(release,'strategy.json'));
  assert.equal(strategy.releaseHash,hash(metadata));
  assert.deepEqual(strategy.scenes,production.strategy.scenes);
  await configure('Bella','Người thường xuyên đi xe');
  assert.equal(cli('render','--assemble').cached,2);
  await configure('Mai','Người thường xuyên đi xe');
  assert.throws(()=>cli('render','--assemble'),/stale shot opening/);
  await configure('Bella','Người thường xuyên đi xe',1);
  assert.throws(()=>cli('render','--assemble'),/production.maxSeconds/);
});
