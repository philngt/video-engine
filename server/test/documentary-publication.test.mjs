import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPublication, checkClaim, sourceTable } from '../documentary/claims.mjs';
import { parseOutline } from '../documentary/outline.mjs';
import { planEpisode } from '../documentary/studio.mjs';
import { reviewClaims } from '../documentary/claim-review.mjs';

const url='https://example.org/measurements';
const source = 'Trong mẫu này công suất 10 MW và mức tăng 5% năm 2025.';
const record = summary=>({url,summary,reliability:'primary',reason:'Measurements by the operator'});
const table = sourceTable([record(source)]);
const fact = {id:'alpha',claim:'fact',sources:[url],support:[source]};
const shot = {...fact,kind:'terminal',seconds:3,data:{lines:['Công suất 10 MW']},say:'Tăng 5%.'};
const episode = {id:'test',title:'Báo cáo',sourceRecords:[record(source)],
  chapters:[{title:'Quan sát',shots:[shot]}]};
const plan = (changes={},metadata={})=>planEpisode({...episode,...metadata,
  chapters:[{title:'Quan sát',shots:[{...shot,...changes}]}]});
const error = {code:'VIDEO_PLAN'};
const part = {...fact,narration:shot.say,visual:'Cận cảnh thiết bị',actors:false,seconds:3};
const outline = {title:'Tăng 5%',thumbnailText:'5%',description:'Kết quả đo 10 MW',fiction:false,
  continuity:'Theo thiết bị',shortChapters:[0],chapters:[{title:'Phép đo',parts:[part]}]};

test('Studio rejects the five audit failures while preserving supported facts and actual hypotheses',()=>{
  assert.doesNotThrow(()=>plan({say:'Công suất 10 MW, mức tăng 5%.'}));
  assert.throws(()=>plan({say:'Công suất 10 gigawatt.'}),error);
  assert.throws(()=>plan({say:'Mức giảm 5%.'}),error);
  for (const field of ['title','thumbnailText','description']) {
    assert.throws(()=>plan({},{[field]:'Tăng 999%.'}),new RegExp('in '+field));
    assert.doesNotThrow(()=>plan({},{[field]:'Tăng 5%.'}));
  }
  const claim='hypothesis';
  for (const noun of ['Dữ liệu','Tài liệu','Nguyên liệu']) {
    assert.throws(()=>plan({claim,say:noun+' xác nhận ngày mai giá điện chắc chắn tăng.'}),/conditional/);
  }
  assert.doesNotThrow(()=>plan({claim,say:'Nếu giá điện tăng thì sao?'}));
  assert.doesNotThrow(()=>plan({claim,say:'Giờ, thử tưởng tượng bạn đang dựng một video.'}));
  assert.doesNotThrow(()=>plan({claim,say:'Liệu điều gì sẽ xảy ra?'}));
});

test('measurements keep prefix case, full SI names, scale, amount and direction together',()=>{
  const verify = (summary,narration)=>checkClaim({...fact,support:[summary],narration},sourceTable([record(summary)]));
  for (const value of ['10 megawatts','10 mê ga oát','10 MW','5 phần trăm','5 percent','Tăng 5%','+5%']) {
    assert.doesNotThrow(()=>verify(source,value),value);
  }
  for (const value of ['10 mW','10 MWh','10 gigawatts','10 ghi ga oát','10 triệu MW','10','5 điểm phần trăm',
    '5% mỗi giờ','Không tăng 5%','Giảm 5 phần trăm','Down 5%','10 million dollars']) {
    assert.throws(()=>verify(source,value),error,value);
  }
  assert.doesNotThrow(()=>verify('Revenue rose by USD 85 million.', 'Tăng 85 triệu USD.'));
  assert.throws(()=>verify('Kho hàng hiện có 85 kiện hàng năm nay.', 'Công ty lãi 85 triệu USD.'),error);
  assert.throws(()=>verify('Công ty lãi 85 triệu USD.', 'Công ty lãi 85 tỷ USD.'),error);
  assert.throws(()=>verify('A total of 122 grams of oxygen.', '122 g per hour'),error);
  assert.doesNotThrow(()=>verify('Tổng số 1 500 kWh trong tuần.', '1500 kilowatt-hours'));
  assert.throws(()=>verify('Tổng số 1.500 kWh trong tuần.', '1,500 kWh'),error);
  assert.throws(()=>verify('Revenue grew by 5% in 2025.', 'Sales dropped 5 percent.'),error);
  assert.doesNotThrow(()=>verify('At least 180 GW of capacity.', 'Ít nhất 180 GW.'));
  assert.doesNotThrow(()=>verify('Up to 180 GW of capacity.', 'Tối đa 180 GW.'));
  for (const claim of ['Tối đa 180 GW','180 GW','Hơn 180 GW']) {
    assert.throws(()=>verify('Ít nhất 180 GW công suất.',claim),error,claim);
  }
});

test('years and named cohorts cannot be switched between measurements across clauses',()=>{
  const summary = 'Năm 2025, nhóm A tăng 5%. Năm 2024, nhóm B tăng 12%.';
  const verify = narration=>checkClaim({...fact,support:[summary],narration},sourceTable([record(summary)]));
  assert.doesNotThrow(()=>verify('Nhóm A tăng 5% năm 2025.'));
  assert.doesNotThrow(()=>verify('Nhóm A tăng 5% và nhóm B tăng 12%.'));
  for (const value of ['Nhóm B tăng 5%.','Năm 2024, nhóm A tăng 5%.','Tất cả tăng 5%.','Toàn cầu tăng 5%.']) {
    assert.throws(()=>verify(value),error,value);
  }
});

test('bot checks public titles, supplied copy and visuals without treating camera time as a measurement',()=>{
  const parse = (metadata={},patch={})=>parseOutline(JSON.stringify({...outline,...metadata,
    chapters:[{title:'Thử',parts:[{...part,...patch}]}]}),{narrated:true,evidence:[record(source)]});
  assert.doesNotThrow(()=>parse({}, {visual:'Hiện “10 MW” trong 3 giây.'}));
  for (const visual of ['Máy hiển thị “999%”.','Cảnh máy chạy 999 MW.']) {
    assert.throws(()=>parse({},{visual}),error);
  }
  for (const field of ['title','description','thumbnailText']) {
    assert.throws(()=>parse({[field]:'Tăng 999%'}),error);
  }
  assert.throws(()=>parse({},{narration:'Tăng 999%',lines:'Tăng 5%'}),error);
  assert.throws(()=>plan({say:'Tăng 999%',lines:'Tăng 5%'}),error);
  assert.throws(()=>plan({point:{},visual:'Đường phố',data:{lines:['999%']}}),error);
  assert.throws(()=>plan({data:{lines:['Máy'],source:'Tăng 999%'}}),error);
  assert.throws(()=>plan({data:{lines:['Máy'],source:'Tăng 9999%'}}),error);
  assert.throws(()=>plan({kind:'chart',data:{labels:['Mức giảm'],values:[5],unit:'%'}}),error);
  assert.doesNotThrow(()=>plan({kind:'chart',data:{labels:['Mức tăng'],values:[5],unit:'%'}}));
});

test('publication audit links measured subtitles and public text to passages without copying them',()=>{
  const parts = [{start:0,end:3},{start:3,end:6}];
  const another = {...shot,id:'beta',support:['Lợi nhuận tăng 17%.'],say:'Tăng 17%',data:{lines:['Tăng 17%']}};
  const inputs = [shot,another].map(({id,say,support,data},chapter)=>({
    id,chapter,support,claim:'fact',lines:say,cues:[{text:say}],point:{data},
  }));
  const second = {title:'Kỳ sau',shots:[another]};
  const spec = {...episode,chapters:[...episode.chapters,second],title:'Tăng 5%',
    shorts:[{start:3,end:6,title:'Tăng 17%'}]};
  const audit = auditPublication(spec,inputs,{parts});
  assert.equal(audit.timing,'measured');
  assert.doesNotMatch(JSON.stringify(audit),/Trong mẫu này|Lợi nhuận tăng/);
  const links = Object.fromEntries(audit.surfaces.map(s=>[s.field,s.measurements]));
  assert.equal(links.title[0].scene,'alpha');
  assert.equal(links['scenes.alpha.captions.0'][0].quote,0);
  assert.equal(links['shorts.0.title'][0].scene,'beta');
  assert.throws(()=>auditPublication({...spec,shorts:[{start:3,end:6}]},inputs,{parts}),/shorts.0.title/);
  assert.throws(()=>auditPublication({...spec,chapters:[episode.chapters[0],{...second,title:'5%'}]},inputs,{parts}),/chapters.1.title/);
  assert.throws(()=>plan({},{shorts:[{start:0,end:3,title:'Tăng 999%'}]}),error);
  inputs[0].cues[0].text='999%';
  assert.throws(()=>auditPublication(spec,inputs,{parts}),/captions/);
});

test('hypothetical amounts stay conditional on exported surfaces',()=>{
  const input={claim:'hypothesis',sources:[],support:[],say:'Nếu giá chỉ còn 15.000 đồng?'};
  assert.doesNotThrow(()=>plan(input,{title:'Nếu giá chỉ còn 15.000 đồng?'}));
  assert.throws(()=>plan(input,{title:'Giá chỉ còn 15.000 đồng'}),error);
  assert.throws(()=>plan(input,{title:'Nếu giá chỉ còn 999 đồng?'}),error);
});

test('reviewer sees the selected Short chapter names alongside the audited public fields',async()=>{
  const job={signal:new AbortController().signal,evidence:[record(source)]};
  await reviewClaims({...outline,credits:[url]},job,{onStage(){},agent:({text})=>{
    const data=JSON.parse(text);
    assert.deepEqual(data.shortTitles,['Phép đo']);
    assert.equal(data.thumbnailText,'5%');
    return JSON.stringify({presentation:{acceptable:true,reason:'Tựa đề khớp.'},
      results:[{id:data.parts[0].id,verdict:'supported',reason:'Có căn cứ.'}]});
  }});
});
