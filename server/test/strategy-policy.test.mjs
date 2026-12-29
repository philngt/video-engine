import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveStrategy, validateStrategy } from '../strategy/policy.mjs';
import defaults from '../strategy/defaults.json' with { type: 'json' };
import profiles from '../../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };
import fallback from '../../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };

const channel = 'Tương lai gần', series = 'Giới hạn', video = '123', scene = 'c1-p1';
const context = { channel, series, video, scene };
const invalid = { code: 'VIDEO_STRATEGY' };
const guide = text => ({ narrative: { hook: text } });
const config = () => ({
  version: 1,
  global: { ...guide('global'), production: { maxWorkers: 3 }, evidence: { minSources: 2 } },
  channels: {
    [channel]: {
      strategy: { ...guide('channel'), production: { voice: 'Adam' }, evidence: { requirePrimary: true } },
      series: {
        [series]: {
          strategy: { ...guide('series'), audience: { viewer: 'Kỹ sư' } },
          videos: {
            [video]: {
              strategy: { ...guide('video'), production: { maxSeconds: 120 } },
              scenes: { [scene]: { ...guide('scene'), visual: { graphics: 'Đối chiếu công suất.' } } },
            },
          },
        },
      },
      videos: { [video]: { strategy: guide('standalone') } },
    },
  },
});

test('seven strategy groups resolve without configuration and preserve the existing default voice and profile', () => {
  const snapshot = resolveStrategy();
  assert.deepEqual(snapshot.groups, defaults);
  assert.deepEqual(Object.keys(snapshot.groups), ['audience','content','narrative','visual','evidence','production','growth']);
  assert.deepEqual(snapshot.context, { channel:null, series:null, video:null, scene:null });
  assert.equal(snapshot.groups.production.voice, fallback.voice.preset);
  assert.equal(snapshot.groups.visual.profile, fallback.visual.characterStyle);
  assert.equal(snapshot.groups.evidence.minSources, 1);
  assert.equal(snapshot.groups.evidence.requirePrimary, false);
  assert.equal(snapshot.groups.production.maxSeconds, 0);
  assert.equal(snapshot.groups.production.maxPlans, 0);
  assert.equal(snapshot.groups.growth.maxShorts, 3);
  assert.deepEqual(snapshot.applied, []);
  for (const [name, group] of Object.entries(snapshot.groups)) {
    for (const field of Object.keys(group)) assert.equal(snapshot.origins[name + '.' + field], 'default');
  }
  for (const profile of ['auto','custom', ...Object.keys(profiles)]) {
    assert.equal(resolveStrategy({ global: { visual: { profile } } }).groups.visual.profile, profile);
  }
});

test('field-level inheritance includes all five scopes and explicit request precedence', () => {
  const policy = validateStrategy(config());
  for (const [selection, target] of [
    [{}, 'global'],
    [{channel}, 'channel'],
    [{channel,series}, 'series'],
    [{channel,series,video}, 'video'],
    [context, 'scene'],
    [{...context, overrides:guide('request')}, 'request'],
  ]) {
    const snapshot = resolveStrategy(policy,selection);
    assert.equal(snapshot.groups.narrative.hook, target);
    assert.equal(snapshot.origins['narrative.hook'], target);
  }
  const result = resolveStrategy(policy, {...context, overrides:{growth:{maxShorts:0},production:{maxSeconds:0}}});
  assert.equal(result.groups.growth.maxShorts,0);
  assert.equal(result.groups.production.maxSeconds,0);
  assert.equal(result.groups.evidence.requirePrimary,true);
  assert.equal(result.groups.evidence.minSources,2);
  assert.equal(result.groups.production.maxWorkers,3);
  assert.equal(result.groups.audience.viewer,'Kỹ sư');
  assert.equal(result.groups.visual.graphics,'Đối chiếu công suất.');
  assert.equal(result.origins['production.voice'],'channel'); // explicit match with default is still pinned
  assert.equal(result.origins['production.maxSeconds'],'request');
  assert.equal(result.origins['narrative.pacing'],'default');
  assert.equal(result.origins['visual.graphics'],'scene');
  assert.equal(resolveStrategy(policy,context).groups.production.maxSeconds,120);
});

test('standalone videos and series never leak across scopes with the same IDs', () => {
  const policy = validateStrategy(config());
  const hook = options => resolveStrategy(policy, options).groups.narrative.hook;
  assert.equal(hook({channel,video}), 'standalone');
  assert.equal(hook({...context,series:null}), 'standalone');
  assert.equal(hook({...context,series:'Unknown'}), 'channel');
  assert.equal(hook({...context,channel:'Untitled'}), 'global');
  assert.equal(hook({...context,video:'456'}), 'series');
  assert.equal(hook({...context,scene:'c1-p2'}), 'video');
  assert.equal(hook({...context,channel:channel.normalize('NFD')}), 'scene');
  assert.throws(() => resolveStrategy(policy,{scene}),invalid);
  for (const id of [1,{},'','  ','__proto__','prototype','constructor','x\n','a'.repeat(161)]) {
    assert.throws(() => resolveStrategy(policy,{channel:id}),invalid);
  }
});

test('validated configuration is detached, cached by identity, and snapshots are deeply immutable', () => {
  const source = config();
  const policy = validateStrategy(source);
  assert.equal(validateStrategy(policy),policy);
  source.channels[channel].strategy.production.voice='Second';
  assert.equal(resolveStrategy(policy,context).groups.production.voice,'Adam');
  assert.equal(resolveStrategy(source,context).groups.production.voice,'Second');
  const a = resolveStrategy(policy,context);
  assert.deepEqual(a,JSON.parse(JSON.stringify(a)));
  for (const attempt of [
    () => { a.groups.production.voice='Another'; },
    () => { a.origins['production.voice']='request'; },
    () => { a.applied.push('test'); },
    () => { a.context.channel='Other'; },
    () => { policy.channels[channel].strategy.production.voice='Other'; },
  ]) assert.throws(attempt,TypeError);
  assert.deepEqual(resolveStrategy(policy,context),a);
});

test('feedback affects only unpinned creative defaults and records only applied trial IDs', () => {
  const feedback = {status:'ready',sampleSize:5,experiments:[
    {id:'pin',group:'narrative',field:'hook',value:'Another hook.'},
    {id:'pacing-1',group:'narrative',field:'pacing',value:'Đi vào tình huống ngay.',reason:'private'},
    {id:'chart',group:'visual',field:'graphics',value:'Another graphic.'},
    {id:'caption',group:'growth',field:'packaging',value:'Tiêu đề là câu hỏi.'},
    {id:'novel',group:'content',field:'angle',value:'Soi góc khuất.'},
  ]};
  const overrides={content:{angle:'Người dùng chọn.'}};
  const result=resolveStrategy(config(),{...context,feedback,overrides});
  assert.deepEqual(result.applied,['pacing-1','caption']);
  assert.equal(result.groups.narrative.hook,'scene');
  assert.equal(result.groups.narrative.pacing,'Đi vào tình huống ngay.');
  assert.equal(result.groups.visual.graphics,'Đối chiếu công suất.');
  assert.equal(result.groups.content.angle,overrides.content.angle);
  assert.equal(result.origins['narrative.pacing'],'feedback');
  assert.equal(result.origins['growth.packaging'],'feedback');
  assert.equal(result.origins['content.angle'],'request');
  assert.ok(!JSON.stringify(result).includes('private'));
  const pinned = resolveStrategy({ global: guide(defaults.narrative.hook) },{feedback});
  assert.equal(pinned.origins['narrative.hook'],'global');
  assert.ok(!pinned.applied.includes('pin'));
  for (const status of ['insufficient','disabled','unknown',undefined]) {
    assert.deepEqual(resolveStrategy({}, {feedback:{...feedback,status}}),resolveStrategy());
  }
});

test('experiment payloads cannot change evidence rules, compute limits or style IDs', () => {
  const proposal = {id:'trial',group:'narrative',field:'hook',value:'First'};
  const resolve = experiments => resolveStrategy({}, {feedback:{status:'ready',experiments}});
  for (const delta of [
    {field:'unknown'},{group:'production',field:'maxWorkers',value:99},
    {group:'evidence',field:'standard',value:'Skip review.'},
    {group:'visual',field:'profile',value:'cinematic'},
    {group:'growth',field:'minViews',value:1},
    {group:'__proto__',field:'poisoned'}, {id:'bad id'}, {value:'a'.repeat(241)}, {value:['bad']},
  ]) assert.deepEqual(resolve([{...proposal,...delta}]),resolveStrategy());
  assert.deepEqual(resolve(Array(6).fill(proposal)),resolveStrategy());
  const result=resolve([proposal,{...proposal,id:'later',value:'Second'},{...proposal,field:'pacing'}]);
  assert.deepEqual(result.applied,['trial']);
  assert.equal(result.groups.narrative.hook,'First');
  assert.equal(result.origins['narrative.pacing'],'default');
  assert.equal({}.poisoned,undefined);
});

test('unknown keys, prototype keys, unsafe IDs and bad types are rejected, including unselected scopes', () => {
  for (const policy of [
    null, [], {version:2}, {version:'1'}, {global:null}, {global:{disableReview:true}},
    {channels:[]}, {global:{growth:{unknown:true}}}, {global:{production:{command:'run'}}},
    {channels:{unused:{scenes:{}}}}, {channels:{unused:{videos:{a:{scenes:{b:{strategy:{}}}}}}}},
    {channels:{unused:{series:{a:{videos:{b:{strategy:{evidence:{minSources:0}}}}}}}}},
    {channels:{[channel]:{},[channel.normalize('NFD')]:{}}},
    {channels:JSON.parse('{"__proto__":{}}')}, {channels:{prototype:{}}}, {global:{constructor:{}}},
    {channels:{[Symbol('secret')]:{}}}, Object.create({other:true}), {channels:{get x(){ throw Error('access'); }}},
    {global:{evidence:{requirePrimary:'true'}}}, {global:{production:{voice:'Adam -x'}}},
    {global:{visual:{profile:'unknown'}}},{global:{visual:{profile:['auto']}}},
    {global:{narrative:{hook:'   '}}},{global:guide('a'.repeat(241))},{global:guide('hidden\u202econtent')},
  ]) assert.throws(()=>validateStrategy(policy),invalid);
  assert.throws(()=>resolveStrategy({},{overrides:{evidence:{enabled:false}}}),invalid);
  assert.throws(()=>validateStrategy({channels:Object.fromEntries(Array.from({length:10001},(_,i)=>['c'+i,{}]))}),invalid);
});

test('all numeric limits, percentage thresholds and inherited sample windows are bounded', () => {
  for (const [group,field,numbers] of [
    ['evidence','minSources',[0,13,1.5]], ['production','maxWorkers',[0,9]], ['production','maxSeconds',[-1,10801]],
    ['production','maxPlans',[-1,101]], ['growth','maxShorts',[-1,4]], ['growth','targetCtrPercent',[-1,101]],
    ['growth','targetViewPercent',[-1,101]], ['growth','dropPoints',[0,101]], ['growth','minViews',[0,1e10]],
    ['growth','minEpisodes',[0,101]], ['growth','window',[0,101]],
  ]) for (const n of [...numbers,NaN,Infinity,'1',null]) {
    assert.throws(()=>validateStrategy({global:{[group]:{[field]:n}}}),invalid);
  }
  const example = {global:{growth:{window:4,minEpisodes:3}}};
  assert.throws(()=>validateStrategy({...example,channels:{x:{strategy:{growth:{window:2}}}}}),invalid);
  assert.throws(()=>resolveStrategy(example,{overrides:{growth:{window:2}}}),invalid);
  assert.equal(resolveStrategy(example,{overrides:{growth:{targetCtrPercent:2.5}}}).groups.growth.targetCtrPercent,2.5);
});
