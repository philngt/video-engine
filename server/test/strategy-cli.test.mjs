import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hash } from '../documentary/media.mjs';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../strategy/cli.mjs',import.meta.url));
const config = fileURLToPath(new URL('../strategy/example.json',import.meta.url));
const channel = 'Tương lai gần', series = 'gioi-han-ai', video = 'ai-cho-dien';
const args = ['--strategy',config,'--channel',channel,'--series',series,'--video',video];

function run(input, opts = {}) {
  const result = spawnSync(process.execPath,[cli,...input],{
    encoding:'utf8',timeout:20000,env:{PATH:process.env.PATH},...opts,
  });
  assert.ifError(result.error);
  return result;
}
function read(input, opts) {
  const result = run(input,opts);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  return JSON.parse(result.stdout);
}
async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(),'strategy preview '));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  return cwd;
}

test('strategy CLI previews defaults and the provided five-level example with field origins', () => {
  assert.equal(run(['--help']).status,0);
  const defaults=read([]);
  assert.deepEqual(defaults.context,{channel:null,series:null,video:null,scene:null});
  assert.equal(defaults.groups.production.voice,'Adam');
  assert.equal(defaults.feedback.status,'disabled');
  const preview=read([...args,'--scene','c1-p1']);
  assert.equal(preview.trialMode,'preview');
  assert.deepEqual(preview.context,{channel,series,video,scene:'c1-p1'});
  assert.equal(Object.keys(preview.groups).length,7);
  assert.equal(preview.groups.visual.profile,'cinematic');
  assert.equal(preview.groups.evidence.requirePrimary,true);
  assert.equal(preview.groups.production.maxSeconds,120);
  assert.match(preview.groups.narrative.hook,/công tắc/);
  assert.equal(preview.origins['production.voice'],'global');
  assert.equal(preview.origins['audience.viewer'],'channel');
  assert.equal(preview.origins['content.promise'],'series');
  assert.equal(preview.origins['content.topic'],'video');
  assert.equal(preview.origins['narrative.hook'],'scene');
  assert.equal(preview.origins['narrative.pacing'],'default');
  assert.deepEqual(preview.applied,[]);
});

test('diagnostics read the selected channel index but never mark a recommendation as an applied trial',async t=>{
  const cwd=await workspace(t);
  const history=join(cwd,'history.json');
  const episodes=[1,2].map(index=>({
    releaseHash:hash(index),metadataHash:hash(index),id:'prior-'+index,video:'exampleTES'+index,series,duration:90,overview:{views:300},
    ctrPercent:2,retention:{openingDropPoints:12},title:'private-title',package:'private-folder',
  }));
  await writeFile(history,JSON.stringify({channel,episodes}));
  const active=read([...args,'--history',history],{cwd});
  assert.equal(active.feedback.status,'ready');
  assert.equal(active.feedback.sampleSize,2);
  assert.equal(active.origins['narrative.hook'],'feedback');
  assert.ok(active.recommended.includes('hook-earlier'));
  assert.deepEqual(active.applied,[]);
  assert.doesNotMatch(JSON.stringify(active),/private-folder|private-title|exampleTES/);
  const preview=read(['--channel',channel,'--video',video,'--scene','c1-p1'],{
    cwd,env:{PATH:process.env.PATH,VIDEO_CHANNEL_HISTORY:history,VIDEO_STRATEGY_FILE:config,VIDEO_STRATEGY_SERIES:series},
  });
  assert.equal(preview.feedback.status,'ready');
  assert.deepEqual(preview.feedback.experiments,active.feedback.experiments.filter(t=>t.id!=='hook-earlier'));
  assert.equal(preview.origins['narrative.hook'],'scene');
  assert.ok(!preview.recommended.includes('hook-earlier'));
  assert.ok(preview.recommended.includes('packaging-specific'));
  assert.deepEqual(preview.applied,[]);
  assert.deepEqual(await readdir(cwd),['history.json']);
});

test('the preview rejects invalid input, unsupported side effects, and cross-channel history',async t=>{
  const cwd=await workspace(t);
  await writeFile(join(cwd,'invalid.json'),'private-json-fragment');
  await writeFile(join(cwd,'other.json'),JSON.stringify({channel:'Another',episodes:[]}));
  for (const input of [
    ['--output','file.json'],['--video','1','--video','2'],['--scene','x'],['--series',' '],
    ['--history','other.json'],['--history','other.json','--channel',channel],
    ['--strategy','invalid.json'],['--strategy','unknown.json'],['upload'],['--trial','hook-earlier'],
  ]) {
    const result=run(input,{cwd});
    assert.equal(result.status,1,JSON.stringify(input));
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/private-json-fragment|node:internal/);
  }
  assert.deepEqual((await readdir(cwd)).sort(),['invalid.json','other.json']);
});
