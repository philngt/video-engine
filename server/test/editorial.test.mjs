import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseAlignment } from '../review.mjs';
import { selectionInput, videoProfile } from '../profile.mjs';
import { planEpisode } from '../documentary/studio.mjs';
import { sameScript, planDocumentary } from '../documentary/bot.mjs';
import { checkClaim, evidenceReport, sourceTable } from '../documentary/claims.mjs';
import { alignment, viewer } from '../fixtures/replies.mjs';
import { speechPreview, verifySpeech } from '../voice.mjs';

test('production defaults apply across styles while switches and designed typography are respected', () => {
  for (const profile of ['editorial','cinematic','paper-cutout','slice-of-life','storytime','custom']) {
    const input = selectionInput({targetMode:'video',profile,text:'Giải thích vì sao.'});
    assert.match(input.editorial.text,/dải tiêu đề/);
    assert.match(input.editorial.speech,/số và đơn vị/);
    assert.equal(videoProfile('',profile).voice.preset,'Adam');
  }
  const { editorial } = selectionInput({text:'--silent --still Cảnh phố'});
  assert.equal(editorial.speech,undefined);
  assert.match(editorial.staging,/khoảnh khắc/);
});

test('a repeated template triggers repair even for a sequence, a comparison may intentionally hold', () => {
  const comparison = {phase:'final', format:'explainer', request:'Diễn giải', duration:16,
    visual:{...JSON.parse(viewer()),staging:'sequence'},layoutWindow:[0,15]};
  const check = (layout, fields={}) =>
    parseAlignment(JSON.stringify({...JSON.parse(alignment),layout}),{...comparison,...fields});
  assert.equal(check('template').verdict,'repair');
  assert.equal(check('unclear').verdict,'repair');
  assert.equal(check('integrated').verdict,'pass');
  assert.equal(check(undefined).verdict,'pass');
  assert.equal(check('requested',{format:'typography'}).verdict,'pass');
  assert.equal(check('template',{still:true}).verdict,'pass');
  assert.equal(check('unclear',{still:true}).verdict,'pass');
  assert.throws(()=>check('invalid'),{code:'VIDEO_REVIEW'});
});

test('the CLI flags repeated graphic setups across chapters without blocking a deliberate comparison', () => {
  const shot = (id,kind='chart') => ({id,kind,seconds:3,claim:'hypothesis'});
  const result = planEpisode({id:'a',title:'A',chapters:[
    {title:'1',shots:[shot('a'),shot('b')]},
    {title:'2',shots:[shot('c'),shot('d','map'),shot('e'),shot('f')]},
  ]});
  assert.deepEqual(result.layoutWarnings.map(({from,to,count})=>[from,to,count]),[['a','c',3]]);
  assert.equal(result.direction.speech,undefined);
});

test('a presentation-only issue reopens documentary planning before any rendering', async () => {
  const part = {actors:false,seconds:6,narration:'',visual:'Ba bảng chữ liên tiếp',claim:'hypothesis',sources:[],support:[]};
  const episode = {title:'Nếu trời mưa?',thumbnailText:'Nếu?',description:'Một thử nghiệm',fiction:false,
    shortChapters:[],continuity:'Mưa mùa hè',chapters:[{title:'Mưa',parts:[part]}]};
  let attempts=0;
  const agent=async ({mode,text})=>{
    const data=JSON.parse(text);
    if (mode==='episode') {
      assert.match(data.treatment.text,/tiêu đề/);
      if (++attempts===2) {
        assert.match(data.editorNotes[0],/bảng chữ/);
        part.visual='Mưa rơi, nước dâng qua vạch, bánh xe khựng lại.';
      }
      return JSON.stringify(episode);
    }
    assert.equal(mode,'claimReview');
    return JSON.stringify({presentation:{acceptable:attempts>1,reason:'Thay bảng chữ bằng vệt nước dâng.'},
      results:[{id:'c1-p1',verdict:'conditional',reason:'Đã đặt điều kiện.'}]});
  };
  const job={text:'Mưa',direction:{format:'explainer'},signal:new AbortController().signal};
  const result=await planDocumentary(job,{onStage(){},agent},{language:'vi'},false);
  assert.equal(attempts,2);
  assert.match(result.episode.chapters[0].parts[0].visual,/nước dâng/);
});

test('the locked script keeps signs, punctuation and case while allowing sentence line breaks', () => {
  assert.ok(sameScript('Nếu có 1,5 GW.\nThì sao?', 'Nếu có 1,5 GW. Thì sao?'));
  for (const [a,b] of [['1,5','15'],['-12%','12%'],['17%','17'],['17 MW','17 mW'],['1.000','1,000']]) {
    assert.equal(sameScript(a,b),false);
  }
});

test('fact checks pair the printed number with its unit, including values on a chart', () => {
  const url='https://www.iea.org/reports/powering-artificial-intelligence';
  const summary='Dữ liệu thử nghiệm giả lập có 1,5 GW, 10 MW và 5% trong cùng bảng.';
  const table=sourceTable([{url,summary,reliability:'primary',reason:'Fixture'}]);
  const base={sources:[url],support:[summary],claim:'fact'};
  assert.equal(checkClaim({...base,narration:'1,5 GW'},table).claim,'fact');
  for (const narration of ['1,5 MW','10 mW','10 MWh','5 GW','10%','15 GW']) {
    assert.throws(()=>checkClaim({...base,narration},table),/unsupported number/);
  }
  assert.throws(()=>checkClaim({...base,data:{values:[1.5],unit:'MW'}},table,{cli:true}),/unit/);
  assert.throws(()=>sourceTable([{url:'https://example.org/reports/'+'x'.repeat(40),summary,
    reliability:'primary',reason:'Fixture'}]),{code:'VIDEO_PLAN'});
});

test('the server validates each printed and spoken take with the trusted offline script', async t => {
  const jobDir=await mkdtemp(join(tmpdir(),'voice-verify-'));
  t.after(()=>rm(jobDir,{recursive:true,force:true}));
  const job={jobDir,section:true,narrator:'Adam',narrationLanguage:'vi-VN',signal:new AbortController().signal};
  const lines='1,5 GW.\n17%.';
  assert.equal(await verifySpeech({...job,section:false},lines),undefined);
  await assert.rejects(verifySpeech(job,lines));
  const expected='một phẩy năm ghi ga oát.\nmười bảy phần trăm.';
  assert.equal(await speechPreview(lines,'vi-VN',job.signal),expected);
  assert.equal(await speechPreview(lines,'en-US',job.signal),lines);
  const dir=join(jobDir,'voice');
  await mkdir(dir);
  for (const [i,line] of lines.split('\n').entries()) {
    await writeFile(join(dir,'0'+i+'.txt'),line);
    await writeFile(join(dir,'0'+i+'.spoken.txt'),expected.split('\n')[i]);
    await writeFile(join(dir,'0'+i+'.voice'),'Adam');
  }
  assert.equal(await verifySpeech(job,lines),expected);
  await assert.rejects(verifySpeech({...job,narrator:'Another'},lines),/Stale/);
  await writeFile(join(dir,'01.spoken.txt'),'mười bảy.');
  await assert.rejects(verifySpeech(job,lines),/Unexpected/);
  await rm(join(dir,'01.spoken.txt'));
  await symlink(join(dir,'01.txt'),join(dir,'01.spoken.txt'));
  await assert.rejects(verifySpeech(job,lines));
  const report = evidenceReport({inputs:[{id:'cut',sourceIds:[],claim:'hypothesis',lines,spoken:expected}],sources:[]},
    [{start:0,end:3}]);
  assert.equal(report.audit.entries[0].spoken,expected);
  assert.ok(!JSON.stringify(report.publicIndex).includes('phẩy'));
});
