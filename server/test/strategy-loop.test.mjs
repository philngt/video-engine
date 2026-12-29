import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadJSON, saveJSON } from '../documentary/media.mjs';

const skip = !spawnSync('ffmpeg',['-filters'],{encoding:'utf8'}).stdout?.includes('drawtext') ||
  spawnSync('python3',['-c','import PIL']).status !== 0;

// Run the real packaging and indexing commands. Only the audience measurements
// are fixtures. The comparison must keep the baseline from before the trial.
test('studio render → offline channel index → confirmed experiment → follow-up plan', {skip}, async t => {
  const root = await mkdtemp(join(tmpdir(),'strategy-loop-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cli = (module,...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('../documentary/'+module+'.mjs',import.meta.url)),...args],
    {cwd:root,encoding:'utf8',stdio:'pipe',env:{PATH:process.env.PATH,LANG:'C.UTF-8'}}));
  const channel = 'Đường về';
  await saveJSON(join(root,'channel.json'),{name:channel,thumbnailVariants:['left']});
  const history = ['--history','build/channel-history.json'];
  const episode = async id => saveJSON(join(root,'episode.json'),{
    id, title:'Chuyến xe '+id, channel:'channel.json', series:'Đường phố', width:320,height:180,fps:12,
    chapters:[{title:'Ra bến',shots:[{id:'start',kind:'terminal',seconds:1,data:{lines:[id]}}]}],
  });
  async function release(id, video, watched, ...opts) {
    await episode(id);
    cli('studio','render','episode.json',...opts);
    const path = join(root,'build',id,'release');
    await saveJSON(join(root,'rows.json'),[
      {elapsedVideoTimeRatio:0.01,audienceWatchRatio:1},
      {elapsedVideoTimeRatio:0.02,audienceWatchRatio:watched},
    ]);
    await writeFile(join(root,'studio.csv'),'Content,CTR,Views\n'+video+',6,500');
    cli('channel','retention','--metadata',join(path,'youtube.json'),'--input','rows.json',
      '--video',video,'--studio','studio.csv','--save');
    cli('channel','index','--root','build','--channel',channel);
    return loadJSON(join(path,'strategy.json'));
  }
  await release('first','ABCDEFGHIJK',.90);
  await release('second','LMNOPQRSTUV',.86,...history);
  const trial = await release('third','abcdefghijk',.97,...history,'--trial','hook-earlier');
  assert.equal(trial.feedback.metrics.openingDropPoints,12);
  assert.deepEqual(trial.applied,['hook-earlier']);
  await episode('next');
  const {feedback,applied} = cli('studio','plan','episode.json',...history).strategy;
  assert.equal(feedback.sampleSize,3);
  assert.equal(feedback.metrics.openingDropPoints,10);
  assert.deepEqual(applied,[]);
  assert.equal(feedback.comparisons.length,1);
  const result = feedback.comparisons[0];
  assert.equal(result.id,'hook-earlier');
  assert.equal(result.baseline,12);
  assert.equal(result.observed,3);
  assert.equal(result.deltaPoints,-9);
  assert.ok(result.metTarget);
});
