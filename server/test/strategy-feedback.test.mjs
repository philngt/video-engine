import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { channelHistory, episodeFeedback, packageEpisode, retentionReport, studioMeasures } from '../documentary/channel.mjs';
import { hash } from '../documentary/media.mjs';
import { appliedTrials, deriveFeedback } from '../strategy/feedback.mjs';
import { prepareStrategy, strategyReport } from '../strategy/index.mjs';

const channel = 'Thử nghiệm';
const context = {channel,series:'Năng lượng',video:'next'};
const item = (i,patch={}) => ({id:'ep'+i,series:context.series,video:'v'+String(i).padStart(10,'0'),
  releaseHash:hash(i),metadataHash:hash(i),duration:100,overview:{views:200,averageViewPercentage:40},ctrPercent:3,...patch});
const history = episodes => ({channel, episodes});
const run = (episodes,goals) => deriveFeedback(history(episodes),{...context,goals});

test('Feedback is opt-in, rejects mismatched channels and cannot interpret missing measurements as zero', () => {
  assert.equal(deriveFeedback(null,context).status,'disabled');
  assert.throws(() => deriveFeedback({channel:'Other',episodes:[]},context),/history channel/);
  assert.throws(() => run([],{minEpisodes:3,window:2}),/goals/);
  const partial = run([item(1,{ctrPercent:null}),item(2,{overview:{views:100},ctrPercent:0})]);
  assert.equal(partial.sampleSize,2);
  assert.equal(partial.status,'insufficient');
  assert.equal(partial.metrics.openingDropPoints,null);
  assert.equal(partial.metrics.ctrPercent,0);
  assert.equal(partial.metrics.averageViewPercentage,40);
  assert.deepEqual(partial.experiments,[]);
  assert.equal(run([item(1),item(2,{overview:{views:125,averageViewPercentage:51},ctrPercent:5})])
    .experiments.length,0,'one weak video cannot trigger any experiment by default');
});

test('Only distinct eligible videos within the channel, series and newest-first window are used', () => {
  const episodes = [
    item(1,{series:null}),item(2,{series:'Other'}),item(3,{channel:'Other'}),
    item(4,{id:'next'}),item(5,{strategyVideo:'next'}),item(6,{overview:{views:99}}),
    item(7,{video:'not an id'}),item(8,{overview:{views:'200'}}),item(9,{overview:null}),
    item(10,{metadataHash:'old',releaseHash:'new'}),item(11,{from:'2026-02-30',to:'2026-03-01'}),
    item(12,{ctrPercent:'3',overview:{views:101,averageViewPercentage:-1}}),
    item(13,{ctrPercent:0}),item(13,{ctrPercent:9}),item(14,{ctrPercent:4}),item(15),
  ];
  const copy = structuredClone(episodes);
  const result = run(episodes,{window:2});
  assert.equal(result.status,'ready');
  assert.equal(result.sampleSize,2);
  assert.equal(result.metrics.ctrPercent,2);
  assert.equal(result.experiments[0].id,'packaging-specific');
  assert.deepEqual(run(episodes,{window:2}),result);
  assert.deepEqual(episodes,copy);
  assert.equal(deriveFeedback(history(episodes),{channel}).sampleSize,1);
  assert.equal(run([item(1,{series:null})]).sampleSize,0);
});

test('Trials use only measured values, rank severity, select one field per group and keep raw notes out', () => {
  const suggestions = [{start:1,end:2,dropPoints:17,review:'PRIVATE'},
    {start:44,end:45,dropPoints:7},{start:98,end:140,dropPoints:99}];
  const a = item(1,{suggestions,title:'PRIVATE',package:'/etc/PRIVATE'});
  const b = item(2,{suggestions,ctrPercent:1});
  const result = run([a,b]);
  assert.deepEqual(result.experiments.map(t => t.group+'.'+t.field),
    ['narrative.hook','growth.packaging','visual.graphics']);
  assert.deepEqual(result.experiments.map(t => [t.baseline,t.target,t.count]),[[17,5,2],[2,5,2],[7,5,2]]);
  assert.ok(result.experiments.every(t => t.value.length <= 240 && t.reason.includes(String(t.baseline))));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|v0000000001|etc/);
  const high = [item(3,{ctrPercent:5}),item(4,{ctrPercent:6})];
  assert.deepEqual(run(high).experiments.map(t => t.id),['pacing-shorter','angle-payoff']);
  assert.ok(!run([item(1),high[0]]).experiments.some(t => t.id === 'angle-payoff'));
  assert.deepEqual(run(high,{targetViewPercent:40}).experiments,[]);
});

test('Only isolated repeated failures pause a trial, multiple simultaneous changes remain descriptive', () => {
  const feedback = run([item(1),item(2)]);
  const isolated = appliedTrials({feedback,applied:['packaging-specific']});
  const combined = appliedTrials({feedback,applied:feedback.experiments.map(t => t.id)});
  const measured = (trials,ctrPercent) => run([item(3,{trials,ctrPercent}),item(4,{trials,ctrPercent})]);
  const stopped = measured(isolated,2);
  assert.deepEqual(stopped.paused,['packaging-specific']);
  assert.ok(!stopped.experiments.some(t => t.id === 'packaging-specific'));
  assert.deepEqual(stopped.comparisons[0],{id:'packaging-specific',ref:stopped.references[0].ref,
    metric:'ctrPercent',baseline:3,count:2,target:5,observed:2,deltaPoints:-1,metTarget:false,multipleChanges:false});
  assert.deepEqual(measured(isolated,4).paused,[]);
  assert.equal(measured(isolated,5).comparisons[0].metTarget,true);
  assert.deepEqual(measured(combined,2).paused,[]);
  assert.ok(measured(combined,2).comparisons.every(c => c.multipleChanges));
  assert.deepEqual(measured([{...isolated[0],baseline:'3'}],1).comparisons,[]);
  assert.deepEqual(appliedTrials({feedback,applied:[]}),[]);
});

test('An angle trial remains comparable only within its original click-through cohort', () => {
  const feedback = run([item(1,{ctrPercent:6}),item(2,{ctrPercent:5})]);
  const trials = appliedTrials({feedback,applied:['angle-payoff']});
  const result = run([item(3,{trials,ctrPercent:4}),item(4,{trials,ctrPercent:6}),
    item(5,{trials,ctrPercent:null})],{targetCtrPercent:3});
  assert.equal(result.comparisons.length,1);
  assert.equal(result.comparisons[0].ref,result.references[1].ref);
  assert.equal(result.comparisons[0].minCtrPercent,5);
});

test('Studio extracts only the selected video, optional numeric views and average viewed', () => {
  const id = item(1).video;
  const csv = 'Nội dung;CTR;Lượt xem;Tỷ lệ xem trung bình (%)\n'+id+';4,2%;321;53,5%';
  assert.deepEqual(studioMeasures(csv,id),{ctrPercent:4.2,overview:{views:321,averageViewPercentage:53.5}});
  assert.deepEqual(studioMeasures(csv.replace('321','3.210'),id),{ctrPercent:4.2});
});

test('Offline Studio + retention → index → trial on the next release → new measurements, bound to the cut', async t => {
  const root = await mkdtemp(join(tmpdir(),'strategy-feedback-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const file = name => join(root,name);
  const save = (name,value) => writeFile(file(name),JSON.stringify(value));
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('../documentary/channel.mjs',import.meta.url)), ...args],
    {encoding:'utf8',stdio:'pipe'}));
  const meta = {channel,id:'ep3',title:'Thử',duration:100,mediaHash:'first',
    chapters:[{title:'A',start:0,end:100}]};
  const video = item(3).video;
  const rows = [[.01,.99],[.02,.89],[.5,.6],[.51,.58]].map(([elapsedVideoTimeRatio,audienceWatchRatio]) =>
    ({elapsedVideoTimeRatio,audienceWatchRatio}));
  const policy = prepareStrategy({...context,video:meta.id,history:history([item(1),item(2)])});
  const strategy = strategyReport(policy,[],{trials:['packaging-specific']});
  meta.strategyHash = hash(strategy);
  const snapshot = {...strategy,releaseHash:hash(meta)};
  await assert.rejects(() => packageEpisode({strategyHash:'untrusted text'}), /strategy hash/);
  await save('youtube.json',meta);
  await save('strategy.json',snapshot);
  assert.equal((await channelHistory(root,channel)).episodes[0].series,context.series,
    'a completed release carries its series even before analytics arrive');
  await save('rows.json',rows);
  await writeFile(file('table.csv'),'Content,CTR,Views,Average percentage viewed (%)\n'+video+',5.2,200,61');
  const options = ['retention','--metadata',file('youtube.json'),'--input',file('rows.json'),
    '--video',video,'--studio',file('table.csv'),'--threshold','0.15','--save'];
  assert.deepEqual(cli(...options).overview,{views:200,averageViewPercentage:61});
  const from = '2026-10-01', to = '2026-10-10';
  const local = [...options,'--overview-json',file('overview.json'),'--from',from,'--to',to];
  await save('overview.json',{video:item(4).video,views:130});
  assert.throws(() => cli(...local),/overview video/);
  await save('overview.json',{video,views:130,from,to:from});
  assert.throws(() => cli(...local),/reporting window/);
  await save('overview.json',{video,views:130,averageViewPercentage:58,from,to});
  assert.deepEqual(cli(...local).suggestions,[]);
  const index = cli('index','--root',root,'--channel',channel);
  assert.deepEqual(index.episodes[0].retention,{openingDropPoints:10,bodyDropPoints:2});
  const result = deriveFeedback(index,context);
  assert.equal(result.references[0].from,from);
  assert.equal(result.references[0].views,130);
  assert.equal(result.metrics.averageViewPercentage,58);
  assert.equal(result.comparisons[0].deltaPoints,2.2);
  assert.ok(result.comparisons[0].metTarget);
  assert.equal(deriveFeedback(index,{channel}).sampleSize,0);
  const check = async () => (await channelHistory(root,channel)).episodes[0];
  await save('strategy.json',{...snapshot,applied:[]});
  assert.equal((await check()).video,undefined,'trial declaration changed despite identical cut');
  await rm(file('strategy.json'));
  assert.equal((await check()).video,undefined,'missing strategy cannot enter the ungrouped cohort');
  await save('strategy.json',snapshot);
  const changed = {...meta,mediaHash:'second'};
  await save('youtube.json',changed);
  assert.equal((await check()).video,undefined,'media changed, previous report cannot be used');
  await save('feedback.json',episodeFeedback(changed,retentionReport(changed,rows),{video,overview:{views:200}}));
  assert.equal((await check()).video,undefined,'stale strategy cannot enter the ungrouped cohort');
});
