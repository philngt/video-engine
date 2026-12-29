import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seasonPlan } from '../strategy/season.mjs';
import example from '../strategy/season.example.json' with {type:'json'};
import { digest, hash, loadJSON, saveJSON } from '../documentary/media.mjs';
import { channelHistory, episodeFeedback, reviewRelease, uploadPrivate } from '../documentary/channel.mjs';
import { farm } from '../documentary/farm.mjs';

async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'ve-scale-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('rank rising topics, reject stale, small, duplicate and unaffordable ideas, mark future refresh',()=>{
  const result=seasonPlan(example);
  assert.equal(result.simulation,true);
  assert.equal(result.selected.length,5);
  assert.equal(result.selected[0].measureOn,'2027-01-08');
  assert.equal(result.selected[4].refreshBeforeRelease,true);
  assert.equal(result.plannedMinutes,575);
  const topic=example.topics[0];
  const list=[topic,{...topic,id:'stale',observedAt:'2026-09-04'},{...topic,id:'new',current:19},
    {...topic,id:'old',title:'  '+topic.title.toUpperCase()},{...topic,id:'falling',current:25}];
  const checked=seasonPlan({...example,topics:list});
  assert.equal(checked.selected.length,1);
  assert.deepEqual(checked.deferred.map(t=>t.reason).sort(),['duplicate','not-rising','stale','too-small']);
  assert.equal(seasonPlan({...example,minutesAvailable:90}).selected.length,0);
  assert.throws(()=>seasonPlan({...example,start:'2027-02-30'}),/date/);
  assert.throws(()=>seasonPlan({...example,topics:[{...topic,source:'file:///bad'}]}),/source/);
});

test('pilot comparisons need a bound release, same age, opted-in thumbnail and measurable effort',()=>{
  const {channel,series}=example;
  const episodes=['abcdefghijk','ABCDEFGHIJK','ABCDEF12345'].map((video,i)=>({
    id:i===0?'cho-dien':'other'+i,channel,series,video,releaseHash:hash(i),metadataHash:hash(i),
    publishedOn:'2026-11-01',from:'2026-11-01',to:i===2?'2026-11-08':'2026-11-07',
    thumbnail:{layout:'left',digest:hash(i)},ctrPercent:2+i,overview:{views:300},duration:120,
    effort:{costVnd:20000,editingMinutes:20},renderMs:120000,
  }));
  episodes.unshift(null,{...episodes[0],video:undefined},{...episodes[0],overview:{views:0},ctrPercent:95,effort:{costVnd:500}},
    {...episodes[0],publishedOn:'bad',from:'bad'},{...episodes[0],synthetic:true,ctrPercent:80});
  const result=seasonPlan({...example,synthetic:false},{history:{channel,episodes}});
  assert.equal(result.selected.length,4);
  assert.equal(result.feedback.sampleSize,2);
  assert.equal(result.feedback.medianVndPerMinute,10000);
  assert.equal(result.feedback.medianRenderSecondsPerMinute,60);
  assert.equal(result.feedback.medianEditMinutesPerMinute,10);
  assert.deepEqual(result.feedback.layouts,{left:{episodes:2,medianCtr:2.5}});
  assert.deepEqual(result.feedback.recommended,['packaging-specific']);
});

test('operator review binds finished media and limits inferred trials, synthetic rows do not feed the index',async t=>{
  const dir=await workspace(t);
  const file=key=>join(dir,key);
  await writeFile(file('master.mp4'),'master');
  await writeFile(file('thumbnail-left.jpg'),'image');
  const masterHash=await digest(file('master.mp4'));
  const image=await digest(file('thumbnail-left.jpg'));
  const context={channel:'A',video:'local',series:'S'};
  const strategy={version:1,context,applied:['hook-earlier','packaging-specific'],trialMode:'outline-reviewed',
    feedback:{experiments:[{id:'packaging-specific',metric:'ctrPercent',baseline:3,target:5,count:2},
      {id:'hook-earlier',metric:'openingDropPoints',baseline:9,target:4,count:2}]}};
  const metadata={id:'local',channel:'A',duration:30,masterHash,mediaHash:hash([masterHash,image]),strategyHash:hash(strategy),
    chapters:[{title:'A',start:0,end:30}],thumbnails:[{layout:'left',file:'thumbnail-left.jpg',digest:image}],
    shorts:[],title:'A', description:'B'};
  await saveJSON(file('youtube.json'),metadata);
  await saveJSON(file('strategy.json'),{...strategy,releaseHash:hash(metadata)});
  const row=()=>channelHistory(dir,'A').then(index=>index.episodes[0]);
  const info={thumbnail:'left',video:'abcdefghijk',overview:{views:100},ctrPercent:2,from:'2026-12-01',to:'2026-12-07',
    publishedOn:'2026-12-01',effort:{costVnd:12000,editingMinutes:22}};
  const measurement=patch=>episodeFeedback(metadata,{dips:[]},{...info,...patch});
  assert.throws(()=>measurement({thumbnail:'bottom'}),/thumbnail/);
  assert.throws(()=>measurement({publishedOn:'2026-12-02'}),/publication/);
  await saveJSON(file('feedback.json'),measurement({synthetic:true}));
  assert.equal((await row()).video,undefined);
  await saveJSON(file('feedback.json'),measurement({}));
  assert.deepEqual((await row()).trials,[]);
  await assert.rejects(reviewRelease(dir,metadata,['other']),/strategy/);
  await saveJSON(file('review.json'),await reviewRelease(dir,metadata,['hook-earlier']));
  assert.equal((await row()).trials[0].id,'hook-earlier');
  assert.equal((await row()).trials[0].multipleChanges,false);
  await saveJSON(file('retention.json'),[{elapsedVideoTimeRatio:.1,audienceWatchRatio:1}]);
  const result = spawnSync(process.execPath,[fileURLToPath(new URL('../documentary/channel.mjs',import.meta.url)),
    'retention','--metadata',file('youtube.json'),'--input',file('retention.json'),'--synthetic','--save'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.equal((await loadJSON(file('feedback-synthetic.json'))).synthetic,true);
  assert.equal((await row()).thumbnail.digest,image);
  assert.deepEqual((await row()).effort,info.effort);
  const pending = {...metadata,numericSpeech:{audio:'unmeasured',checkpoints:[{start:1,end:2}]}};
  await saveJSON(file('numeric.json'),pending);
  await saveJSON(file('strategy.json'),{...strategy,releaseHash:hash(pending)});
  const review=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../documentary/channel.mjs',import.meta.url)),
    'review','--metadata',file('numeric.json'),'--confirm-reviewed',...args],{encoding:'utf8'});
  assert.match(review().stderr,/confirm-numbers/);
  assert.equal(JSON.parse(review('--confirm-numbers').stdout).numbersChecked,true);
  await saveJSON(file('strategy.json'),{...strategy,releaseHash:hash(metadata)});
  await saveJSON(file('review.json'),await reviewRelease(dir,metadata,['hook-earlier']));
  await writeFile(file('thumbnail-left.jpg'),'other');
  await assert.rejects(reviewRelease(dir,metadata),/review media/);
  assert.equal((await row()).video,undefined);
  await writeFile(file('master.mp4'),'other');
  await assert.rejects(uploadPrivate({master:file('master.mp4'),metadata,confirmPrivate:true,
    fetchImpl(){assert.fail('no request');}}),/master mismatch/);
});

test('two workers claim different shards, retries release locks, changed inputs cannot assemble',async t=>{
  const root=await workspace(t), file=join(root,'episode.json');
  await saveJSON(file,{chapters:[{shots:[{},{}]}]});
  const options={root,file,count:2,draft:true};
  await farm('init',options);
  await assert.rejects(farm('init',options),{code:'EEXIST'});
  await assert.rejects(farm('assemble',options),/incomplete/);
  await assert.rejects(farm('work',{...options,series:'another'}),/changed input/);
  await assert.rejects(farm('work',{...options,history:file}),/changed input/);
  await assert.rejects(farm('work',options,async()=>{throw Error('stopped');}),/stopped/);
  const called=[];
  const ready=Promise.withResolvers();
  const render=async (_,opts)=>{
    assert.equal(opts.draft,true);
    called.push(opts.shard);
    if(called.length===2)ready.resolve();
    await ready.promise;
    return {shots:[{id:opts.shard}]};
  };
  await Promise.all([farm('work',options,render),farm('work',options,render)]);
  assert.deepEqual(called.sort(),['1/2','2/2']);
  assert.equal((await farm('status',options)).done,2);
  assert.equal((await farm('assemble',options,async(_,opts)=>({cached:opts.assemble?2:0}))).cached,2);
  await saveJSON(file,{chapters:[{shots:[{id:'changed'},{}]}]});
  await assert.rejects(farm('work',options),/changed input/);
});
