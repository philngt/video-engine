import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { channelHistory, episodeFeedback } from '../documentary/channel.mjs';
import { digest, hash, loadJSON, saveJSON } from '../documentary/media.mjs';
import { appliedTrials, deriveFeedback } from '../strategy/feedback.mjs';
import { prepareStrategy, resumeStrategy } from '../strategy/index.mjs';
import { surveyFor } from '../strategy/survey.mjs';
import { seasonPlan } from '../strategy/season.mjs';
import example from '../strategy/season.example.json' with {type:'json'};

const {channel, series} = example;
const scope = {channel,series,video:'next'};
const period = {from:'2026-10-01',to:'2026-10-07'};
const history = episodes => ({channel,episodes});

function row(i,extra={}) {
  const base = {...period,video:'v'+String(i).padStart(10,'0'),metadataHash:hash(i)};
  return {...base,series,id:'ep'+i,publishedOn:period.from,duration:90,
    releaseHash:hash(i),overview:{views:300},surveys:{
      general:{...base,level:'general',responses:20,mainIdeaCorrect:10,...extra},
      specialist:{...base,level:'specialist',responses:10,mainIdeaCorrect:10,hypothesisCorrect:10},
    }};
}

test('only aggregate survey counts for this exact audience, cut, video and interval are accepted',()=>{
  const e=row(1), input=e.surveys.general;
  for (const patch of [
    {responses:'10'},{responses:0},{responses:301},{mainIdeaCorrect:null},{mainIdeaCorrect:-1},
    {hypothesisCorrect:null},{mainIdeaCorrect:2.5},{hypothesisCorrect:21},{synthetic:true},
    {metadataHash:hash('old')},{video:'ABCDEFGHIJK'},{level:'children'},{from:'2026-09-20'},
    {to:'2026-10-39'},{name:'do not store'},{feedback:'private'},
  ]) assert.equal(surveyFor({...input,...patch},e),undefined);
  assert.deepEqual(surveyFor(input,e),input);
  assert.equal(surveyFor(input,{...e,synthetic:true}),undefined);
  assert.equal(surveyFor(input,{...e,synthetic:true},true).synthetic,true);
  // A manual history cannot inject a guessed percentage or copy a different audience.
  e.surveys.general=e.surveys.specialist;
  e.mainIdeaPercent=0;
  e.ctrPercent=20;
  const missing=deriveFeedback(history([e,row(2,{responses:9,mainIdeaCorrect:0})]),scope);
  assert.equal(missing.metrics.mainIdeaPercent,null);
  assert.equal(missing.metrics.hypothesisPercent,null);
  assert.equal(missing.metrics.ctrPercent,20);
  assert.equal(missing.status,'insufficient');
});

test('repeated confusion prompts one change in the correct audience and respects pinned settings',()=>{
  const h=history([row(1),row(2,{responses:100,mainIdeaCorrect:70}),row(1)]);
  const config={channels:{[channel]:{series:{[series]:{videos:{next:{scenes:{
    advanced:{audience:{level:'specialist'}},manual:{audience:{knowledge:'Giữ cách giải thích của tác giả.'}},
    off:{audience:{comprehension:'off'}},larger:{growth:{minSurveyResponses:30}},
  }}}}}}}};
  const p=prepareStrategy({...scope,history:h,config});
  const f=p.snapshot.feedback;
  assert.equal(f.sampleSize,2);
  assert.equal(f.metrics.mainIdeaPercent,60);
  assert.equal(f.metrics.hypothesisPercent,null);
  assert.deepEqual(f.references.map(r=>r.survey.responses),[20,100]);
  assert.deepEqual(f.experiments.map(t=>t.id),['explain-terms']);
  assert.equal(p.snapshot.origins['audience.knowledge'],'feedback');
  assert.ok(!JSON.stringify(p.pin).includes(h.episodes[0].video));
  for (const current of [p,resumeStrategy(JSON.parse(JSON.stringify(p.pin)))]) {
    for (const id of ['advanced','off','manual','larger']) assert.deepEqual(current.forScene(id).applied,[]);
    assert.equal(current.forScene('manual').origins['audience.knowledge'],'scene');
  }
  const plan=seasonPlan(example,{history:h,config:{global:{audience:{level:'specialist'}}}});
  assert.equal(plan.feedback.metrics.mainIdeaPercent,100);
  assert.equal(plan.feedback.counts.mainIdeaPercent,2);
  assert.deepEqual(plan.feedback.recommended,[]);
  assert.equal(plan.autoPublish,false);
});

test('a hypothesis trial retains its original audience and minimum sample for later comparison',()=>{
  const f=deriveFeedback(history([row(1,{hypothesisCorrect:4}),row(2,{hypothesisCorrect:0})]),scope);
  assert.deepEqual(f.experiments.map(e=>e.id),['mark-hypotheses']);
  assert.deepEqual([f.metrics.hypothesisPercent,f.counts.hypothesisPercent],[10,2]);
  const trials=appliedTrials({applied:['mark-hypotheses'],feedback:f});
  const next=history([{...row(3,{hypothesisCorrect:12}),trials},
    {...row(4,{responses:5,mainIdeaCorrect:4,hypothesisCorrect:1}),trials}]);
  const result=deriveFeedback(next,{...scope,goals:{minSurveyResponses:5}});
  assert.deepEqual(result.comparisons.map(r=>[r.id,r.deltaPoints,r.responses,r.metTarget]),
    [['mark-hypotheses',50,20,false]]);
  assert.deepEqual(deriveFeedback(next,{...scope,audience:{level:'specialist'}}).comparisons,[]);
  assert.deepEqual(deriveFeedback(next,{...scope,audience:{comprehension:'off'}}).experiments,[]);
});

test('survey CLI saves separate real, synthetic and specialist files, preserving other metrics on mismatch',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ve-survey-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=name=>join(root,name);
  await writeFile(file('master.mp4'),'master');
  const masterHash=await digest(file('master.mp4'));
  const metadata={channel,id:'local',duration:90,chapters:[{title:'A',start:0,end:90}],
    masterHash,mediaHash:hash([masterHash]),thumbnails:[],shorts:[]};
  await saveJSON(file('youtube.json'),metadata);
  const {video,overview}=row(1);
  const feedback=episodeFeedback(metadata,{dips:[]},{video,overview,...period,ctrPercent:6});
  const aggregate={...row(1).surveys.general,metadataHash:hash(metadata)};
  await saveJSON(file('feedback.json'),feedback);
  await saveJSON(file('feedback-synthetic.json'),{...feedback,synthetic:true});
  const input=file('aggregate.json');
  const survey=(...options)=>spawnSync(process.execPath,
    [fileURLToPath(new URL('../documentary/channel.mjs',import.meta.url)),'survey',
      '--metadata',file('youtube.json'),'--input',input,...options],{encoding:'utf8'});
  const indexed=()=>channelHistory(root,channel).then(h=>h.episodes[0]);
  await saveJSON(input,aggregate);
  assert.equal(survey().status,0);
  assert.equal((await indexed()).surveys,undefined);
  assert.equal(survey('--save').status,0);
  await saveJSON(input,{...aggregate,mainIdeaCorrect:1,synthetic:true});
  assert.notEqual(survey('--save').status,0);
  assert.equal(survey('--synthetic','--save').status,0);
  assert.equal((await loadJSON(file('survey-general-synthetic.json'))).synthetic,true);
  await saveJSON(input,{...aggregate,level:'specialist',mainIdeaCorrect:18});
  assert.equal(survey('--save').status,0);
  await saveJSON(input,{...aggregate,respondent:'do not store'});
  const invalid=survey('--save');
  assert.notEqual(invalid.status,0);
  assert.doesNotMatch(invalid.stdout+invalid.stderr,/do not store/);
  const {surveys}=await indexed();
  assert.equal(surveys.specialist.mainIdeaCorrect,18);
  assert.deepEqual(surveys.general,aggregate);
  await saveJSON(file('feedback.json'),{...feedback,from:'2026-09-30'});
  assert.equal((await indexed()).surveys,undefined);
  assert.equal((await indexed()).ctrPercent,6);
  await saveJSON(file('feedback.json'),feedback);
  await writeFile(file('master.mp4'),'other');
  await saveJSON(input,aggregate);
  assert.match(survey('--save').stderr,/review master/);
  assert.equal((await indexed()).surveys,undefined);
});
