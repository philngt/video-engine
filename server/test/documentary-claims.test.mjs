import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkClaim, sourceTable, indexEvidence, evidenceReport } from '../documentary/claims.mjs';
import { planDocumentary } from '../documentary/bot.mjs';
import { planEpisode } from '../documentary/studio.mjs';
import { reviewClaims } from '../documentary/claim-review.mjs';

const url = 'https://example.org/results';
const summary = 'Qua 16 lần chạy, thiết bị đã tạo tổng cộng 122 g oxy.';
const record = {url, reliability:'primary', reason:'Nhóm vận hành công bố.', summary};
const fact = {claim:'fact',sources:[url],support:[summary],narration:summary,visual:'Bộ đếm',actors:false,seconds:5};
const alternative = {...fact,claim:'hypothesis',narration:'Nếu mở rộng quy mô thì sao?'};
const job = {model:'planner', runtime:{research:'off'}, signal:new AbortController().signal,
  direction:{}, evidence:[record], text:'unrelated private prompt',history:['unrelated private history']};
const channel = {language:'vi'};
const plan = parts => ({title:'Có thể tăng công suất?',description:'Một thử nghiệm',thumbnailText:'Ra sao?',
  continuity:'Màu xanh',fiction:false,shortChapters:[],chapters:[{title:'Tình huống',parts}],credits:[url]});
const presentation = {acceptable:true,reason:'Tiêu đề đặt câu hỏi mở.'};
const reply = (parts,verdict) => JSON.stringify({presentation,
  results:parts.map(({id})=>({id,verdict,reason:'Tổng lượng khí, không phải theo mỗi giờ.'}))});
const onStage = ()=>{};

test('factual links need a reliable record, exact supporting passage and consistent numbers', () => {
  for (const entry of [{...record,reliability:'uncertain'},{...record,reliability:'discard'},
    {...record,url:'https://user:pass@example.org/private'},{...record,summary:''}]) {
    assert.throws(()=>sourceTable([entry]), {code:'VIDEO_PLAN'});
  }
  const table = sourceTable([record]);
  assert.equal(checkClaim(fact,table).claim,'fact');
  assert.throws(()=>checkClaim({...fact,narration:'Mỗi giờ thiết bị tạo 122 g oxy.'},table),{code:'VIDEO_PLAN'});
  for (const edit of [{sources:[]},{support:[]},{support:['Một kết quả bịa đặt']},{sources:['https://example.org/other']},
    {claim:'rumor'},{claim:undefined},{narration:'Thiết bị đã tạo 1220 g oxy.'},{narration:'Tăng 122%.'}]) {
    assert.throws(()=>checkClaim({...fact,...edit},table),{code:'VIDEO_PLAN'});
  }
});

test('unverified narration needs a conditional opening, fiction cannot carry a factual citation', () => {
  const table=sourceTable([]);
  const unsourced={...alternative,sources:[],support:[]};
  assert.equal(checkClaim(unsourced,table).claim,'hypothesis');
  assert.throws(()=>checkClaim({...unsourced,narration:'Năm sau họ sẽ lên sao Hỏa.'},table),/conditional/);
  assert.throws(()=>checkClaim({...unsourced,narration:'We know this happened.'},table,{language:'en'}),/conditional/);
  assert.equal(checkClaim({...unsourced,narration:'What if there were two?'},table,{language:'en'}).claim,'hypothesis');
  assert.throws(()=>checkClaim({...fact,claim:'fiction'},sourceTable([record]),{fiction:true}),/sources/);
  assert.throws(()=>checkClaim({voice:'recording.wav'},table,{cli:true}),/transcript/);
});

test('an unrelated or misleading statement gets rewritten and independently reviewed before rendering', async () => {
  const calls = [];
  const agent = async ({mode,model,text}) => {
    const data=JSON.parse(text);
    calls.push(mode);
    if (mode === 'episode') {
      assert.deepEqual(data.sourceRecords,[record]);
      // A qualitative overclaim still needs independent semantic review. The
      // original per-hour contradiction now fails before any model is called.
      if (calls.length===1) return JSON.stringify(plan([{...fact,narration:'Thiết bị tạo đủ oxy để đưa cả đoàn về.'}]));
      assert.match(data.editorNotes[0],/Tổng lượng/);
      return JSON.stringify(plan([alternative]));
    }
    assert.equal(mode,'claimReview');
    assert.equal(model,'reviewer');
    assert.doesNotMatch(text,/unrelated private/);
    return reply(data.parts,calls.length===2?'revise':'conditional');
  };
  const {episode,findings} = await planDocumentary(job,{agent,onStage,reviewModel:'reviewer'},channel,true);
  assert.equal(episode.chapters[0].parts[0].claim,'hypothesis');
  assert.match(findings['c1-p1'],/Tổng lượng/);
  assert.deepEqual(calls,['episode','claimReview','episode','claimReview']);
});

test('a malformed verdict or unsupported headline cannot clear a documentary even after retries',async()=>{
  const outline = plan([fact,fact]);
  const incomplete = {agent:async ()=>reply([{id:'c1-p1'},{id:'c1-p1'}],'supported'),onStage};
  await assert.rejects(reviewClaims(outline,job,incomplete),{code:'VIDEO_PLAN'});
  let attempts = 0;
  const agent = async ({mode,text})=>{
    if(mode==='episode'){ attempts++;return JSON.stringify(outline); }
    return JSON.stringify({...JSON.parse(reply(JSON.parse(text).parts,'supported')),
      presentation:{acceptable:false,reason:'Tiêu đề phóng đại mức tăng.'}});
  };
  await assert.rejects(planDocumentary(job,{agent,onStage},channel,true),{code:'VIDEO_PLAN'});
  assert.equal(attempts,3);
});

test('a failed source check cannot be bypassed with a flat report or a planner-invented record',async()=>{
  const fake = JSON.stringify({...plan([fact]),sourceRecords:[record]});
  const agent=async ({mode})=>{assert.equal(mode,'episode');return fake;};
  await assert.rejects(planDocumentary({...job,evidence:[],sources:url},{agent,onStage},channel,true),{code:'VIDEO_PLAN'});
});

test('the worked example maps shot times and local evidence to public references without publishing notes',async()=>{
  const episode = JSON.parse(await readFile(new URL('../documentary/examples/evidence.json',import.meta.url)));
  const {cuts} = planEpisode(episode);
  const index = indexEvidence(cuts.map(c=>c.shot),episode.sourceRecords);
  const {audit,publicIndex} = evidenceReport(index,[{start:0,end:6},{start:6,end:14}]);
  assert.deepEqual(publicIndex.entries.map(e=>[e.start,e.end,e.claim,e.sourceIds]),[
    [0,6,'fact',[1]],[6,14,'hypothesis',[1]]]);
  assert.equal(publicIndex.sources.length,1);
  assert.deepEqual(Object.keys(publicIndex.sources[0]),['id','url']);
  assert.match(audit.entries[0].support[0],/122 g/);
  assert.doesNotMatch(JSON.stringify(publicIndex),/122 g|summary|reason|support/);
  const first = episode.chapters[0].shots[0];
  first.data.lines[2]='999 g';
  assert.throws(()=>planEpisode(episode),/unsupported number/);
});

test('review covers every part exactly once including a partial final batch',async()=>{
  const outline=plan(Array.from({length:27},()=>fact));
  const sizes=[];
  const agent=async ({text})=>{
    const parts=JSON.parse(text).parts;
    sizes.push(parts.length);
    return reply(parts,'supported');
  };
  const {revised,findings}=await reviewClaims(outline,job,{agent,onStage});
  assert.deepEqual(sizes,[12,12,3]);
  assert.equal(Object.keys(findings).length,27);
  assert.deepEqual(revised,[]);
});
