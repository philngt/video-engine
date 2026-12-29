import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, loadJSON, saveJSON } from '../documentary/media.mjs';
import { inspectPicture } from '../documentary/directing.mjs';
import { planEpisode, renderEpisode } from '../documentary/studio.mjs';
import { prepareStrategy } from '../strategy/index.mjs';

const example = fileURLToPath(new URL('../documentary/examples/',import.meta.url));
const sample = await loadJSON(join(example,'dispatch.json'));
const config = await loadJSON(join(example,'dispatch-cinematic.json'));
const directed = episode => planEpisode(episode,'vi',prepareStrategy({config,video:episode.id}));

test('Studio selects authored picture variants with the resolved scene strategy and records the reason', () => {
  const plain = planEpisode(sample), film = directed(sample);
  assert.deepEqual(plain.cuts.map(c=>c.shot.kind),['network','terminal']);
  assert.deepEqual(film.cuts.map(c=>c.shot.kind),['dispatch','dispatch']);
  assert.equal(film.cuts[0].shot.data.nodes,undefined);
  assert.equal(film.cuts[1].shot.claim,'fiction');
  assert.deepEqual(film.direction.beats[0].selectors,[{field:'visual.profile',origin:'global'}]);
  const policy = prepareStrategy({channel:'A',video:'dispatch',config:{...config,channels:{A:{
    videos:{dispatch:{scenes:{depart:{visual:{profile:'auto'}}}}}}}}});
  assert.deepEqual(planEpisode(sample,'vi',policy).cuts.map(c=>c.shot.kind),['network','dispatch']);
  const explicit = structuredClone(sample);
  for (const shot of explicit.chapters[0].shots) {
    delete shot.variants;
    delete shot.beat;
  }
  assert.deepEqual(directed(explicit).cuts,plain.cuts);
  assert.equal(directed(explicit).direction.beats,undefined);
});

test('the MOXIE alternate preserves sources and changes staging while keeping disclosures intact',async () => {
  const spec = await loadJSON(join(example,'evidence.json'));
  const original = planEpisode(spec), film = directed(spec);
  assert.deepEqual(original.cuts.map(c=>c.shot.kind),['terminal','terminal']);
  assert.deepEqual(film.cuts.map(c=>c.shot.kind),['oxygen','oxygen']);
  for (const [i,{shot}] of film.cuts.entries()) {
    for (const field of ['sources','support','claim','seconds','id']) {
      assert.deepEqual(shot[field],original.cuts[i].shot[field]);
    }
  }
});

test('all states carry over between chapters, except for a declared transition or intentional hold', () => {
  const spec = structuredClone(sample);
  const [first,next] = spec.chapters[0].shots;
  spec.chapters = [{title:'Gửi',shots:[first]},{title:'Nhận',shots:[next]}];
  next.beat.transition = 'Chuyển sang buổi sáng ở phòng khác.';
  assert.throws(()=>directed(spec),/anchor needs a continuous cut/);
  delete next.variants[0].anchor;
  delete next.beat.transition;
  for (const axis of ['cast','props','space','light']) {
    const prev = next.beat.before[axis];
    next.beat.before[axis] = 'other';
    assert.throws(()=>directed(spec),new RegExp('continuity '+axis));
    next.beat.transition = 'Chuyển sang buổi sáng ở phòng khác.';
    assert.deepEqual(directed(spec).direction.beats[1].discontinuity,[axis]);
    delete next.beat.transition;
    next.beat.before[axis] = prev;
  }
  next.beat.after = {...next.beat.before};
  assert.throws(()=>directed(spec),/unchanged outcome/);
  next.beat.hold = 'Giữ để đối chiếu';
  assert.ok(directed(spec).direction.beats[1].hold);
  delete next.beat;
  assert.throws(()=>directed(spec),/action\/effect/);
});

test('variants cannot override timing or evidence, disguise a false figure, or overlap', () => {
  const spec = structuredClone(sample);
  const [first] = spec.chapters[0].shots;
  const v = first.variants[0];
  for (const key of ['say','voice','claim','support','seconds','id']) {
    v.visual[key] = 'fake';
    assert.throws(()=>directed(spec),/variant visual/);
    delete v.visual[key];
  }
  first.variants.push({...v,id:'second'});
  assert.throws(()=>directed(spec),/ambiguous variants/);
  first.variants.pop();
  v.when = {'production.maxPlans':'3'};
  assert.throws(()=>directed(spec),/selector/);
  v.when = {'visual.profile':'cinematic'};
  v.focus = [0,.72,1,.18];
  assert.throws(()=>directed(spec),/focus bounds/);
  delete v.focus;
  const summary='Công suất đo được 10 MW.';
  const url='https://example.org/lab';
  spec.sourceRecords=[{url,summary,reliability:'primary',reason:'Fixture'}];
  Object.assign(first,{claim:'fact',sources:[url],support:[summary]});
  v.visual = {kind:'terminal',data:{lines:['Công suất 999 MW.']}};
  assert.throws(()=>directed(spec),/unsupported/);
});

const skip = !spawnSync('ffmpeg',['-filters'],{encoding:'utf8'}).stdout?.includes('drawtext') ||
  spawnSync('python3',['-c','import PIL']).status !== 0;

test('real renders change decoded frames, reject stale assembly, measure the master and block a frozen outcome',
  {skip}, async t => {
  const root=await mkdtemp(join(tmpdir(),'direction-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,'episode.json');
  const spec=structuredClone(sample);
  delete spec.channel;
  Object.assign(spec,{width:320,height:180,fps:12});
  spec.chapters[0].shots.forEach(s=>{s.seconds=.75;});
  await saveJSON(file,spec);
  const out=join(root,'build'), options={out,workers:2}, style={...options,strategy:join(example,'dispatch-cinematic.json')};
  const decoded = path => execFileSync('ffmpeg',['-v','error','-i',path,'-map','0:v','-f','hash','-hash','sha256','-'],{encoding:'utf8'});
  const a=await renderEpisode(file,options);
  const base=decoded(a.master);
  const firstRead=await loadJSON(join(out,'release','comprehension.json'));
  assert.ok(firstRead.issues.some(x=>x.id==='finish' && x.end>x.start && x.term==='tác vụ'));
  await assert.rejects(renderEpisode(file,{...style,assemble:true}),/stale shot/);
  const b=await renderEpisode(file,style);
  assert.notEqual(base,decoded(b.master));
  assert.equal(b.cached,0);
  assert.ok(b.elapsedMs > 0);
  assert.equal((await loadJSON(join(out,'release','production.json'))).elapsedMs,b.elapsedMs);
  const clarity=await loadJSON(join(out,'release','comprehension.json'));
  assert.equal(clarity.releaseHash,(await loadJSON(join(out,'release','strategy.json'))).releaseHash);
  // The selected picture replaces the terminal and removes its text.
  assert.ok(!clarity.issues.some(x=>x.id==='finish' && x.term==='tác vụ'));
  assert.notEqual(firstRead.releaseHash,clarity.releaseHash);
  assert.doesNotMatch(JSON.stringify(await loadJSON(b.metadata)),/unexplained-term|comprehension/);
  const report=await loadJSON(b.pictureQA);
  assert.equal(report.masterHash,await digest(b.master));
  assert.equal(report.semanticReview,'required');
  assert.deepEqual(report.issues,[]);
  assert.equal(report.shots[1].continuity,'stable-region');
  assert.ok(report.shots[1].anchorChange <= report.maxAnchorChange);
  assert.deepEqual(report.shots.map(s=>s.variant),['transfer','complete']);
  assert.deepEqual(report.shots.map(s=>s.frames),[[0,4,8],[9,13,17]]);
  assert.doesNotMatch(await readFile(b.metadata,'utf8'),/selectors|máy bên phải sáng lên/iu);
  await assert.rejects(inspectPicture({master:b.master,chapters:b.chapters,beats:report.shots,fps:10}),/unexpected frames/);
  // Reuse the exact same pixels but require a change in the still background.
  spec.chapters[0].shots[0].variants[0].focus=[0,.18,.13,.12];
  await saveJSON(file,spec);
  await assert.rejects(renderEpisode(file,{...style,assemble:true}),/review motion or continuity in depart/);
  assert.deepEqual((await loadJSON(join(out,'release','picture-rejection.json'))).issues,['depart']);
  assert.deepEqual(await loadJSON(b.pictureQA),report);
  assert.equal(await digest(b.master),report.masterHash);
});

test('a visible jump between two locked shots is reported on the incoming cut', {skip}, async t => {
  const root=await mkdtemp(join(tmpdir(),'locked-cut-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const path=join(root,'jump.mp4');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=320x180:r=12:d=1',
    '-vf',"negate=enable='gte(n,6)'",'-c:v','libx264','-threads','1',path]);
  const beats=directed(sample).direction.beats;
  const shots=beats.map(({id},i)=>({id,start:i/2,end:(i+1)/2}));
  const report=await inspectPicture({master:path,chapters:[{shots}],beats,fps:12});
  assert.equal(report.shots[1].continuity,'review');
  assert.equal(report.shots[1].anchorChange,1);
  assert.ok(report.issues.includes('finish'));
});
