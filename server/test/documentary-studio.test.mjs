import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeReference, editorialContext, localFile, searchCatalog, subtitleStats } from '../documentary/media.mjs';
import { planEpisode, renderEpisode } from '../documentary/studio.mjs';
import { parseOutline } from '../documentary/outline.mjs';

const item = {id:'lab',file:'local.mp4',author:'Studio',license:'Own footage',source:'Studio',tags:['máy chủ']};
const base = {id:'ep-1',title:'Giờ cao điểm',width:320,height:180,fps:24};
const plan = shots => ({...base, chapters:[{title:'Khởi đầu',shots}]});
const part = {seconds:31,visual:'Một vòng sáng',narration:'Một vòng sáng.',actors:false,claim:'fiction',sources:[],support:[]};
const outline = {title:'Một ngày',description:'Giả tưởng',thumbnailText:'Ngày mai',fiction:true,
  continuity:'Ánh sáng lạnh',shortChapters:[0],chapters:[{title:'Mở đầu',parts:[part]}]};

test('accepts hundreds of shots, protects provenance and rejects duplicate identities', () => {
  const shots = Array.from({length:320},(_,i) => ({id:'s'+i,kind:'network',seconds:6}));
  assert.equal(planEpisode(plan(shots)).cuts.length,320);
  assert.throws(()=>planEpisode(plan([shots[0],shots[0]])), /shot.id/);
  const fact = {...shots[0],claim:'fact',sources:['https://example.org']};
  assert.throws(()=>planEpisode(plan([fact])), /factual visual data/);
  assert.throws(()=>planEpisode(plan([{...fact,data:{nodes:['A']},sources:[]}])), /sources/);
  assert.throws(()=>planEpisode(plan([{...shots[0],claim:'fiction'}])), /fiction/);
  assert.throws(()=>planEpisode(plan([{...shots[0],kind:'stock',asset:'unknown'}])), /stock/);
  assert.deepEqual(searchCatalog([item],'CHỦ lab'),[item]);
});

test('outline requires attributable sources and handles more than 32KiB per episode', () => {
  const script = JSON.stringify({...outline,chapters:Array.from({length:7},()=>({
    title:'Một chương',parts:Array(10).fill({...part,narration:'Một câu tiếng Việt. '.repeat(28)})}))});
  assert.ok(Buffer.byteLength(script)>32768);
  assert.equal(parseOutline(script,{narrated:true}).chapters.length,7);
  const url = 'https://example.org/';
  const summary = 'Một vòng sáng.';
  const withSource = JSON.stringify({...outline,chapters:[{title:'A',parts:[
    {...part,claim:'fact',sources:[url],support:[summary]}]}]});
  assert.throws(()=>parseOutline(withSource,{narrated:true}),{code:'VIDEO_PLAN'});
  assert.throws(()=>parseOutline(withSource,{narrated:true,sources:'Nguồn\n'+url}),{code:'VIDEO_PLAN'});
  const evidence = [{url,summary,reliability:'primary',reason:'Đơn vị công bố'}];
  assert.deepEqual(parseOutline(withSource,{narrated:true,evidence}).credits,[url]);
  assert.throws(()=>parseOutline(script,{narrated:false}),{code:'VIDEO_PLAN'});
});

const skip = !spawnSync('ffmpeg',['-filters'],{encoding:'utf8'}).stdout?.includes('drawtext') ||
  spawnSync('python3',['-c','import PIL']).status !== 0;
test('one edited shot invalidates only its local cache, master carries credits, timeline and subtitles', {skip}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'studio-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await assert.rejects(localFile(dir, '/etc/hosts'),/outside/);
  const file = join(dir,'episode.json');
  const a = {id:'one',kind:'terminal',seconds:1,title:'Đã tới',data:{lines:['Khởi động']}};
  const b = {id:'two',kind:'stock',asset:'lab',seconds:1,say:'Giả sử có một ví dụ.',voice:'local.wav'};
  const spec = {...plan([a,b]),catalog:'stock.json'};
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=2',
    '-c:v','libx264','-threads','1',join(dir,'local.mp4')]);
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=d=1',join(dir,'local.wav')]);
  await writeFile(join(dir,'stock.json'),JSON.stringify({assets:[item]}));
  await writeFile(file,JSON.stringify(spec));
  const result = await renderEpisode(file,{workers:2});
  assert.equal(result.cached,0);
  assert.deepEqual(result.chapters[0].shots.map(c=>[c.id,c.start,c.end]),[['one',0,1],['two',1,2]]);
  assert.match(await readFile(result.description,'utf8'),/Own footage/);
  assert.match(await readFile(join(dir,'build','ep-1','release','captions.srt'),'utf8'),/00:00:01,000.*\nGiả sử có một ví dụ/);
  const report = await analyzeReference(result.master);
  assert.equal(report.duration,2);
  assert.ok(report.palette.length>1 && report.hasAudio);
  a.title='Chỉnh lời';
  await writeFile(file,JSON.stringify(spec));
  await assert.rejects(renderEpisode(file,{assemble:true}),/Missing or stale shot one/);
  const warm = await renderEpisode(file,{shard:'2/2'});
  assert.deepEqual(warm.shots,[{id:'two',hit:true}]);
  const edited = await renderEpisode(file,{shard:'1/2'});
  assert.deepEqual(edited.shots,[{id:'one',hit:false}]);
  const changed = await renderEpisode(file,{assemble:true});
  assert.equal(changed.cached,2);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(renderEpisode(file,{signal:controller.signal}),{name:'AbortError'});
});

test('editorial context includes only aggregates, matching channel and selected notes', async t => {
  const dir = await mkdtemp(join(tmpdir(),'editorial-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const stats=subtitleStats('1\n00:00:00,000 --> 00:00:02,000\nMột hai ba.\n');
  assert.equal(stats.unitsPerCaptionMinute,90);
  const env={VIDEO_REFERENCE_REPORT:join(dir,'ref.json'),VIDEO_CHANNEL_HISTORY:join(dir,'channel.json')};
  await writeFile(env.VIDEO_REFERENCE_REPORT,JSON.stringify({width:640,height:360,duration:3,
    meanShotSeconds:1.5,palette:[],subtitles:stats,transcript:'private'}));
  await writeFile(env.VIDEO_CHANNEL_HISTORY,JSON.stringify({channel:'Test',episodes:[{title:'Test',package:'private',
    suggestions:[{review:'Giữ đoạn đầu'}]}]}));
  await assert.rejects(editorialContext('other',env),/Wrong channel/);
  const result=await editorialContext('Test',env);
  assert.equal(result.reference.meanShotSeconds,1.5);
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual(result.previousEpisodes[0].suggestions,['Giữ đoạn đầu']);
});
