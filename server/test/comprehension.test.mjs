import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareStrategy, strategyReport } from '../strategy/index.mjs';
import { auditComprehension, requireClarity, compareWording } from '../strategy/comprehension.mjs';
import { audienceReport } from '../documentary/comprehension.mjs';
import { planEpisode } from '../documentary/studio.mjs';
import { planDocumentary } from '../documentary/bot.mjs';
import sample from '../documentary/examples/dispatch.json' with {type:'json'};

const strict={comprehension:'strict'};
const strategy=prepareStrategy({video:'test',config:{global:{audience:strict}}});
const check=(text,audience,language)=>auditComprehension([{id:'a',text}],{audience,language});
const invalid={code:'VIDEO_PLAN'};

test('Vietnamese narration separates first use from credits, screen labels and later policy scopes',()=>{
  const rows=[
    {id:'intro',field:'description',text:'Độ trễ là thời gian chờ.'},
    {id:'a',text:'Độ trễ của API cao.'},
    {id:'b',text:'Độ trễ của API giảm.'},
    {id:'c',text:'Độ trễ của API giảm.',audience:strict},
  ];
  const report=auditComprehension(rows);
  assert.deepEqual(report.counts,{'unexplained-term':2,acronym:2});
  assert.equal(report.blocking,2);
  assert.throws(()=>requireClarity(report),e=>e.code==='VIDEO_PLAN' && e.comprehension===report);
  assert.equal(check('Đây là một trung tâm dữ liệu. Bên trong là cả dãy máy tính.').total,0);
  assert.equal(check('Độ trễ là thời gian chờ phản hồi.').total,0);
  assert.equal(check('GPU là chip xử lý hình ảnh.').total,0);
  assert.equal(check('GPU là gì?',strict).blocking,1);
  assert.equal(check('Không biết GPU là gì vậy.',strict).blocking,1);
  assert.equal(check('Đấu nối API',{level:'specialist'}).total,0);
  assert.equal(check('Đấu nối API',{comprehension:'off'}).status,'off');
  assert.equal(check('Đấu nối',strict,'en').total,0);
  assert.equal(check('Thực hiện việc điều chỉnh tới 1 GW.',strict).blocking,0);
});

test('counts only displayed quantities, flags vague percentages and caps diagnostics without losing a strict error',()=>{
  assert.equal(check('Tháng 5/2026, mức tăng là 1.500,25%.',strict).total,0);
  assert.equal(check('Mua 3, trả 2, còn 1.',strict).counts['dense-numbers'],1);
  assert.equal(check('Con số ấy là 50%.',strict).blocking,1);
  assert.equal(check('Nhu cầu điện tăng 50% so với năm trước.',strict).blocking,0);
  assert.equal(check('Máy này chạy nhanh hơn máy cũ.',{...strict,maxSentenceWords:5}).blocking,1);
  const report=auditComprehension([{id:'spam',text:'Con số ấy là 50%. '.repeat(200)},
    {id:'must',text:'Đấu nối.',audience:strict}]);
  assert.equal(report.issues.length,120);
  assert.equal(report.truncated,true);
  assert.throws(()=>requireClarity(report),/must/);
});

test('production and preflight share inherited rules and check only copy that reaches the audience',()=>{
  const config={channels:{a:{videos:{dispatch:{scenes:{finish:{audience:strict}}}}}}};
  const policy=prepareStrategy({channel:'a',video:'dispatch',config});
  assert.equal(planEpisode(sample).comprehension.blocking,0);
  assert.throws(()=>planEpisode(sample,'vi',policy),/finish/);
  const shot={id:'finish',point:'Độ trễ máy quay 2 giây. Viết “Đấu nối”.',lines:'Nối vào lưới điện.',
    cues:[{text:'Đấu nối'}]};
  const report=audienceReport({},[shot],{mode:'release',snapshot:strategyReport(policy,['finish']),
    parts:[{start:3,end:5}]});
  assert.equal(report.blocking,1);
  assert.equal(report.issues[0].field,'visual.quote.0');
  assert.equal(report.issues[0].start,3);
  const spec=structuredClone(sample);
  spec.chapters[0].shots[0].claim='fact';
  assert.throws(()=>planEpisode(spec,'vi',prepareStrategy({video:'dispatch',
    config:{global:{audience:{comprehension:'off'}}}})),invalid);
});

const url='https://example.org/test';
const summary='Máy có thể giảm ít nhất 1 MW.';
const source={url,summary,reliability:'primary',reason:'Đơn vị vận hành.'};
const fact={id:'c1-p1',claim:'fact',sources:[url],support:[summary],narration:summary};
test('wording-only rewrites retain references, numbers, comparison direction and qualification',()=>{
  const change=patch=>compareWording([fact],[{...fact,...patch}]);
  assert.deepEqual(change({narration:'Máy này có thể giảm ít nhất 1 MW.'}),[]);
  const vague={...fact,narration:'Con số ấy là 50%.',support:['Nhu cầu điện tăng 50%.']};
  assert.deepEqual(compareWording([vague],[{...vague,narration:'Nhu cầu điện tăng 50%.'}]),[]);
  assert.deepEqual(compareWording([vague],[{...vague,narration:'Nhu cầu điện giảm 50%.'}]),[fact.id]);
  const qualified={...fact,narration:'Theo hợp đồng, máy có thể giảm 1 MW.'};
  assert.deepEqual(compareWording([qualified],[{...fact,narration:'Máy đã giảm 1 MW theo hợp đồng.'}]),[fact.id]);
  for (const patch of [{claim:'hypothesis'},{support:[]},{sources:[]},
    ...['Máy có thể giảm.','Máy có thể tăng ít nhất 1 MW.','Máy có thể giảm 1 MW.',
      'Máy có thể giảm ít nhất 1 MWh.','Máy giảm ít nhất 1 MW.'].map(narration=>({narration}))]) {
    assert.deepEqual(change(patch),[fact.id]);
  }
});

const channel={language:'vi'};
const job={direction:{},evidence:[source],signal:new AbortController().signal};
const plan=narration=>({title:'Máy có thể làm gì?',thumbnailText:'Cùng xem',description:'Thử nghiệm',
  fiction:false,continuity:'Cùng máy',shortChapters:[],chapters:[{title:'Trong xưởng',
    parts:[{...fact,seconds:5,actors:false,visual:'Cảnh máy',narration}]}]});
const onStage=()=>{};
const accepted=JSON.stringify({presentation:{acceptable:true,reason:'Đúng nội dung.'},
  results:[{id:'c1-p1',verdict:'supported',reason:'Khớp với nguồn.'}]});
const difficult='Đấu nối. '+summary;
test('a strict wording retry cannot quietly omit a supported figure and the final text is independently reviewed',async()=>{
  const modes=[];
  const agent=async({mode,text})=>{
    const data=JSON.parse(text);
    modes.push(mode);
    if (mode==='claimReview') {
      assert.equal(data.parts[0].narration,summary);
      assert.equal(data.beforeSimplification[0].narration,difficult);
      return accepted;
    }
    if (modes.length===2) assert.match(data.editorNotes[0],/đấu nối/);
    if (modes.length===3) assert.match(data.retryHint,/Khôi phục/);
    return JSON.stringify(plan([difficult,'Máy có thể giảm.',summary][modes.length-1]));
  };
  await planDocumentary(job,{agent,onStage,strategy},channel,true);
  assert.deepEqual(modes,['episode','episode','episode','claimReview']);
  let count=0;
  await assert.rejects(planDocumentary(job,{agent:async()=>{count++;return JSON.stringify(plan(difficult));},
    onStage,strategy},channel,true),invalid);
  assert.equal(count,3);
});

async function workspace(t) {
  const dir=await mkdtemp(join(tmpdir(),'understanding-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('review mode sends suggestions to the editor, then a retell failure skips the unchanged outline on resume',async t=>{
  const previous=await workspace(t);
  await writeFile(join(previous,'outline.json'),JSON.stringify(plan(difficult)));
  const calls=[];
  const agent=async({mode,text})=>{
    calls.push(mode);
    const data=JSON.parse(text);
    if (mode==='episode') {
      assert.deepEqual(data.feedback,['Khó hiểu']);
      assert.equal(data.rejectedPart,'c1-p1');
      if (calls.length===2) return JSON.stringify(plan(difficult));
      assert.match(data.retryHint,/vẫn chưa được sửa/);
      return JSON.stringify(plan(summary));
    }
    if (calls.length===1) assert.equal(data.comprehensionWarnings[0].term,'đấu nối');
    return accepted;
  };
  const options={agent,onStage,previous,resume:true};
  await planDocumentary(job,options,channel,true);
  await planDocumentary({...job,recovery:{failures:[{needsOutline:true,partId:'c1-p1',issues:['Khó hiểu']}]}},options,channel,true);
  assert.deepEqual(calls,['claimReview','episode','episode','claimReview']);
});

test('CLI uses display text only, ignores untrusted overrides, supports strategy and rejects bad timing',async t=>{
  const dir=await workspace(t), input=join(dir,'timeline.json'), config=join(dir,'policy.json');
  const script=fileURLToPath(new URL('../strategy/reading.mjs',import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[script,'--input',input,...args],{encoding:'utf8'});
  await writeFile(config,JSON.stringify({global:{audience:strict}}));
  await writeFile(input,JSON.stringify({speech:[{start:0,end:3,text:'Đấu nối.',tts:'PrivateMarker',
    audience:{comprehension:'off'}}]}));
  const result=run();
  assert.equal(result.status,0);
  assert.doesNotMatch(result.stdout,/PrivateMarker/);
  assert.equal(JSON.parse(result.stdout).total,1);
  assert.equal(run('--strategy',config).status,1);
  await writeFile(input,JSON.stringify({entries:[{id:'film',lines:'Đấu nối.',spoken:'PrivateMarker'}]}));
  assert.equal(JSON.parse(run().stdout).issues[0].id,'film');
  await writeFile(input,JSON.stringify({speech:[{text:'Chưa xong.',start:10,end:2}]}));
  assert.equal(run().status,2);
});
