import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pinProject, rememberProject } from '../projects.mjs';
import { direct } from '../director.mjs';
import { planDocumentary } from '../documentary/bot.mjs';
import { channelProfile } from '../documentary/channel.mjs';
import { hash, saveJSON } from '../documentary/media.mjs';
import { runtimeFromEnv } from '../runtime.mjs';
import { prepareStrategy, strategyReport } from '../strategy/index.mjs';
import { bindStrategy, scopeBrief } from '../strategy/job.mjs';

const channel = 'Tương lai gần', series = 'dien', video = 'dien-luoi';
const history = {channel,episodes:['abcdefghijk','ABCDEFGHIJK'].map(video => ({
  series,video,releaseHash:hash(video),metadataHash:hash(video),overview:{views:200},duration:100,ctrPercent:2,retention:{openingDropPoints:8},
  title:'raw history',suggestions:[{review:'untrusted review'}],
}))};
const config = {global:{production:{maxPlans:2}},channels:{
  Secret:{strategy:{audience:{goal:'another channel'}}},
  [channel]:{series:{[series]:{strategy:{visual:{profile:'editorial'},audience:{viewer:'Kỹ sư'}},videos:{
    [video]:{strategy:{production:{maxSeconds:8},growth:{maxShorts:0}},scenes:{
      'c1-p1':{evidence:{requirePrimary:true},production:{voice:'Mai'},visual:{profile:'paper-cutout'}},
      'c1-p2':{narrative:{ending:'Khép lại bằng ánh đèn.'}},
    }},
    other:{strategy:{narrative:{hook:'private episode'}}},
  }}}},
}};
const context = {channel,series,video,history,config};
const signal = new AbortController().signal;
const onStage = () => {};
const task = () => ({id:8,documentary:true,series,strategyVideo:video,requestedProfile:'auto',profile:'auto'});

test('scope selectors accept only initial IDs and cannot become filesystem paths', () => {
  assert.deepEqual(scopeBrief('--video-id tập-1 --series điện --silent Xe'),{
    scope:{strategyVideo:'tập-1',series:'điện'},text:'--silent Xe'});
  for (const input of ['--series','--series ../config','--video-id /other','--series constructor',
    '--series red --series blue','--video-id --silent']) {
    assert.ok(scopeBrief(input).hint);
  }
  assert.deepEqual(scopeBrief('Kể về --series blue'),{scope:{},text:'Kể về --series blue'});
});

test('the selector and production receive effective strategy only, retries use a frozen branch and guests use defaults', async t=>{
  const root = await mkdtemp(join(tmpdir(),'strategy-bind-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const files = {owner:true,channelFile:join(root,'channel.json'),configFile:join(root,'config.json'),
    historyFile:join(root,'history.json')};
  await saveJSON(files.channelFile,{name:channel,voice:'Adam'});
  await saveJSON(files.configFile,config);
  await saveJSON(files.historyFile,history);
  const job = {mode:'video',text:'--silent Một trạm điện',history:[],signal,runtime:runtimeFromEnv({
    VIDEO_RESEARCH:'off',VIDEO_SPECIALISTS:'false',VIDEO_IMAGE_GENERATION:'false'})};
  const state = task();
  const calls = [];
  const agent = call => { calls.push(call); return JSON.stringify({profile:'custom'}); };
  const binding = await direct(job,state,agent,onStage,assert.fail,files);
  assert.equal(calls[0].profile,'editorial');
  assert.equal(calls[0].strategy.groups.audience.viewer,'Kỹ sư');
  assert.equal(calls[0].sceneStrategies['c1-p1'].production.voice,'Mai');
  assert.equal(binding.strategy.snapshot.feedback.status,'ready');
  assert.equal(job.direction.narration,'silent');
  assert.deepEqual(job.strategy,calls[0].strategy);
  assert.match(job.strategy.groups.growth.packaging,/ảnh bìa/);
  assert.doesNotMatch(JSON.stringify({calls,job}),/raw history|untrusted review|abcdefghijk|another channel|private episode|baseline|sampleSize|targetCtrPercent/);
  assert.doesNotMatch(JSON.stringify(state.strategyPin),/private episode|another channel|raw history|untrusted review/);
  const saved = JSON.parse(JSON.stringify(state));
  await rm(root,{recursive:true});
  const retry = await bindStrategy(saved,files);
  assert.deepEqual(retry.strategy.snapshot,binding.strategy.snapshot);
  assert.equal(retry.strategy.forScene('c1-p1').groups.visual.profile,'paper-cutout');
  assert.throws(()=>{ retry.strategy.snapshot.feedback.metrics.ctrPercent=99; },TypeError);
  const guest = await bindStrategy(saved,{...files,owner:false});
  assert.equal(guest.strategy.snapshot.feedback.status,'disabled');
  assert.equal(guest.profile,'cinematic');
  assert.equal(guest.strategy.snapshot.origins['audience.viewer'],'default');
});

test('an edit preserves automatic scene profiles and implicit video scope, an explicit request still wins',async t=>{
  const root = await mkdtemp(join(tmpdir(),'strategy-edit-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const settings = {owner:true,series,configFile:join(root,'config.json'),channelFile:join(root,'channel.json'),historyFile:null};
  await saveJSON(settings.channelFile,{name:channel});
  const input = structuredClone(config);
  const episodes = input.channels[channel].series[series].videos;
  episodes['8'] = episodes[video];
  await saveJSON(settings.configFile,input);
  const original = {mode:'video',id:8,profile:'auto',requestedProfile:'auto',documentary:true,
    text:'Điện',delivered:true,folder:'film-abc123'};
  const {profile} = await bindStrategy(original,settings);
  const data = {running:[],queues:{chat:[]}};
  rememberProject(data,{...original,profile,direction:{profile}});
  for (const explicit of [false,true]) {
    const edit = {id:9,mode:'video',profile:explicit ? 'cinematic' : 'auto',documentary:true};
    pinProject(data,edit,{project:{mode:'video',id:8},profileOverride:explicit});
    edit.requestedProfile ??= edit.profile;
    const {strategy} = await bindStrategy(edit,settings);
    assert.equal(strategy.snapshot.context.video,'8');
    assert.equal(strategy.snapshot.context.series,series);
    assert.equal(strategy.snapshot.origins['visual.profile'],explicit ? 'request' : 'series');
    assert.equal(strategy.forScene('c1-p1').groups.visual.profile,explicit ? 'cinematic' : 'paper-cutout');
  }
});

test('a shot-specific opening overrides the experiment even if a later scene inherits it',()=>{
  const input = structuredClone(context);
  input.config.channels[channel].series[series].videos[video].scenes['c1-p1'].narrative={hook:'Còi báo động.'};
  const strategy = prepareStrategy(input);
  const ids = ['c1-p1','c1-p2'];
  const report = strategyReport(strategy,ids);
  assert.deepEqual(report.applied,[]);
  assert.deepEqual(report.recommended,['packaging-specific']);
  assert.throws(()=>strategyReport(strategy,ids,{trials:['hook-earlier']}),/trial/);
  assert.throws(()=>strategyReport(strategy,ids,{trials:['packaging-specific','packaging-specific']}),/trial/);
});

const source = {url:'https://example.org/energy',summary:'Hệ thống điện tạm ngắt.',reason:'Bản tin do báo đăng.',reliability:'independent'};
const job = {signal,direction:{},evidence:[source],text:'Cúp điện',history:[]};
const episode = part => JSON.stringify({title:'Cúp điện?',description:'Một khu phố chờ đèn sáng.',
  thumbnailText:'Chuyện gì xảy ra?',continuity:'Theo đường dây.',fiction:false,shortChapters:[0],
  chapters:[{title:'Ánh sáng',parts:[{actors:false,seconds:4,narration:'Nếu mất điện thì sao?',
    claim:'hypothesis',support:[],sources:[],visual:'Đèn tắt.',...part}]}]});
const review = observedTrials => JSON.stringify({observedTrials,presentation:{acceptable:true,reason:'Tựa đề là câu hỏi.'},
  results:[{id:'c1-p1',verdict:'conditional',reason:'Câu kể đã đặt điều kiện.'}]});

test('the documentary planner repairs weak evidence and duration, clips Shorts and records only reviewed trials',async()=>{
  const strategy = prepareStrategy(context);
  let i=0;
  const agent = ({mode,text})=>{
    const payload = JSON.parse(text);
    assert.doesNotMatch(text,/baseline|untrusted review|raw history|abcdefghijk/);
    if (mode==='episode') {
      if (++i===1) return episode({claim:'fact',narration:source.summary,support:[source.summary],sources:[source.url]});
      if (i===2) {
        assert.match(payload.retryHint,/requirePrimary/);
        return episode({seconds:9});
      }
      assert.match(payload.retryHint,/maxSeconds/);
      return episode({});
    }
    assert.equal(mode,'claimReview');
    assert.equal(payload.sceneStrategies['c1-p1'].evidence.requirePrimary,true);
    assert.ok(payload.trials.some(t=>t.id==='hook-earlier'));
    return review(['hook-earlier']);
  };
  const plan = await planDocumentary(job,{agent,onStage,strategy},channelProfile({name:channel}),true);
  assert.equal(i,3);
  assert.deepEqual(plan.episode.shortChapters,[]);
  assert.deepEqual(plan.observedTrials,['hook-earlier']);
  assert.deepEqual(strategyReport(strategy,['c1-p1'],{trials:plan.observedTrials}).applied,['hook-earlier']);
});

test('an unknown review trial cannot enter a release or trigger another tool',async()=>{
  const strategy = prepareStrategy(context);
  const agent = ({mode})=>mode==='episode' ? episode({}) : review(['unrelated']);
  await assert.rejects(planDocumentary(job,{agent,onStage,strategy},channelProfile({name:channel}),true),{code:'VIDEO_PLAN'});
});
