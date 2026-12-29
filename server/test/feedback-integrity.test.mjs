import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionReport, episodeFeedback } from '../documentary/channel.mjs';
import { hash } from '../documentary/media.mjs';
import { deriveFeedback } from '../strategy/feedback.mjs';
import { prepareStrategy, resumeStrategy, strategyReport, sceneBriefs } from '../strategy/index.mjs';

const scope = {channel:'Phim',video:'new'};
const episodes = ['abcdefghijk','ABCDEF12345'].map(video => ({
  video, releaseHash:hash(video), metadataHash:hash(video), duration:600, ctrPercent:2,
  overview:{views:200,averageViewPercentage:40},retention:{openingDropPoints:25},
}));
const history = {channel:scope.channel,episodes};
const withScenes = scenes => ({channels:{Phim:{videos:{new:{scenes}}}}});

test('unbound, synthetic, stale and duplicate releases cannot manufacture a sample', () => {
  for (const patch of [{metadataHash:undefined,releaseHash:undefined},{metadataHash:null,releaseHash:null},
    {metadataHash:'x',releaseHash:'x'}, {synthetic:true},{metadataHash:hash('stale')}]) {
    const result = deriveFeedback({...history,episodes:episodes.map(e=>({...e,...patch}))},scope);
    assert.equal(result.sampleSize,0);
    assert.deepEqual(result.experiments,[]);
  }
  assert.equal(deriveFeedback({...history,synthetic:true},scope).status,'disabled');
  assert.equal(deriveFeedback({...history,episodes:[episodes[0],{...episodes[0],video:episodes[1].video}]},scope).sampleSize,1);
});

test('eligibility precedes ranking and retry pins scene-specific thresholds including resets in briefs', () => {
  const pinned = prepareStrategy({...scope,history,config:{global:{narrative:{hook:'Đã chọn.'}}}});
  assert.deepEqual(pinned.snapshot.applied,['packaging-specific','pacing-shorter']);
  const cfg = withScenes({first:{growth:{minViews:100000}},second:{narrative:{hook:'Giữ nguyên.'}}});
  const strategy = prepareStrategy({...scope,history,config:cfg});
  for(const p of [strategy,resumeStrategy(JSON.parse(JSON.stringify(strategy.pin)))]) {
    assert.deepEqual(p.forScene('first').applied,[]);
    assert.equal(p.forScene('first').origins['narrative.hook'],'default');
    assert.equal(sceneBriefs(p).first.narrative.hook,p.forScene('first').groups.narrative.hook);
    assert.ok(p.forScene('second').applied.includes('pacing-shorter'));
    assert.ok(p.forScene('other').applied.includes('hook-earlier'));
    assert.deepEqual(strategyReport(p,['first']).recommended,[]);
    assert.ok(strategyReport(p,['first','second'],{trials:['pacing-shorter']}).recommended.includes('pacing-shorter'));
    assert.throws(()=>strategyReport(p,['first','other'],{trials:['hook-earlier']}),/Invalid strategy trial/);
  }
});

test('a drop starting exactly at second 30 belongs to the body', () => {
  const metadata = {duration:600,chapters:[{title:'A',start:0,end:600}]};
  const rows = [.05,.06].map((elapsedVideoTimeRatio,i)=>({elapsedVideoTimeRatio,audienceWatchRatio:1-i*.2}));
  const report = retentionReport(metadata,rows);
  assert.equal(report.dips[0].start,30);
  assert.doesNotMatch(episodeFeedback(metadata,report).suggestions[0].review,/ảnh bìa/u);
});

test('a confirmed scene trial keeps its own baseline and cannot combine distinct cohorts',()=>{
  const rows=['abcdefghijk','ABCDEFGHIJK','ABCDEF12345','00000000000'].map((video,i)=>({
    video, releaseHash:hash(video),metadataHash:hash(video),duration:60,ctrPercent:[1,2,4,4][i],
    overview:{views:i<2?1500:200},
  }));
  const config=withScenes({intro:{growth:{minViews:1000,targetCtrPercent:8}}});
  const s=prepareStrategy({...scope,history:{channel:scope.channel,episodes:rows},config});
  const trials=['packaging-specific'];
  const e=strategyReport(s,['intro'],{trials}).feedback.experiments[0];
  assert.deepEqual([e.baseline,e.target,e.count],[1.5,8,2]);
  assert.throws(()=>strategyReport(s,['intro','other'],{trials}),/Invalid strategy trial/);
});
