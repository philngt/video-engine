// Trusted Studio workers share a project and one POSIX directory. Job files
// never specify commands, input paths or network endpoints for the workers.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, hash, loadJSON, localFile, saveJSON } from './media.mjs';
import { renderEpisode } from './studio.mjs';

function check(ok,reason) { if (!ok) throw Error('Studio farm: '+reason); }

async function exclusive(path,fn) {
  try { await mkdir(path); }
  catch (e) { if (e.code === 'EEXIST') return {status:'busy'}; throw e; }
  try { return await fn(); }
  finally { await rm(path,{recursive:true,force:true}); }
}

export async function farm(action,{root,file,count,workers=1,draft=false,strategy,history,series,device='cpu',signal},render=renderEpisode) {
  check(root && file,'need episode and dedicated shared root');
  const base = resolve(root);
  const project = resolve(file);
  const plan = join(base,'farm.json');
  const snapshot = async () => {
    const episode = await loadJSON(project);
    const input = async (key,flag,fallback) => {
      const path = flag ?? (episode[key] === undefined ? fallback : await localFile(dirname(project),episode[key]));
      return path ? digest(path,signal) : null;
    };
    const hashes = await Promise.all([digest(project,signal),input('channel'),input('catalog'),
      input('strategy',strategy,process.env.VIDEO_STRATEGY_FILE),input('history',history,process.env.VIDEO_CHANNEL_HISTORY)]);
    return hash([...hashes,series ?? episode.series ?? process.env.VIDEO_STRATEGY_SERIES ?? null]);
  };
  const fingerprint = await snapshot();
  if (action === 'init') {
    const episode = await loadJSON(project);
    const size = episode.chapters.flatMap(c=>c.shots).length;
    check(Number.isSafeInteger(count) && count>0 && count<=Math.min(128,size),'invalid shard count');
    await mkdir(base,{recursive:true});
    const spec = {version:1,count,draft,fingerprint};
    await writeFile(plan,JSON.stringify(spec)+'\n',{flag:'wx',mode:0o600});
    return {status:'ready',count};
  }
  const spec=await loadJSON(plan);
  check(spec.version===1 && Number.isSafeInteger(spec.count) && spec.count>=1 && spec.count<=128 &&
    typeof spec.draft==='boolean' && spec.fingerprint===fingerprint,'changed input or invalid plan');
  const opts={out:base,workers,draft:spec.draft,device,signal,strategy,history,series};
  const pending=[], done=[];
  const receipt = n => join(base,'part-'+n+'.json');
  for(let i=1;i<=spec.count;i++) {
    const info=await loadJSON(receipt(i)).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if (info) {
      check(info.fingerprint===fingerprint && info.shard===i+'/'+spec.count && Array.isArray(info.shots),'invalid receipt');
      done.push(info);
    } else pending.push(i);
  }
  if (action==='status') return {done:done.length,pending,workerMs:done.reduce((s,r)=>s+r.elapsedMs,0)};
  if (action==='assemble') {
    check(!pending.length,'incomplete shards');
    return exclusive(join(base,'.assembling'),async()=>{
      const result=await render(project,{...opts,assemble:true});
      check(await snapshot()===fingerprint,'project changed during assembly');
      return {status:'assembled',...result};
    });
  }
  check(action==='work','use init, work, status or assemble');
  for (const i of pending) {
    const result = await exclusive(join(base,'.lock-'+i),async()=>{
      // Another worker may have finished in between scanning and claiming.
      try { await readFile(receipt(i)); return {status:'busy'}; }
      catch (e) { if (e.code!=='ENOENT') throw e; }
      signal?.throwIfAborted();
      const shard=i+'/'+spec.count;
      const started=Date.now();
      const {shots}=await render(project,{...opts,shard});
      check(await snapshot()===fingerprint,'project changed during render');
      const report={fingerprint,shard,shots,elapsedMs:Date.now()-started};
      await saveJSON(receipt(i),report);
      return {status:'rendered',...report};
    });
    if (result.status!=='busy') return result;
  }
  return {status:pending.length?'busy':'complete'};
}

if (import.meta.main) {
  try {
    const {positionals:[action,file,...extra],values:v}=parseArgs({allowPositionals:true, options:{
      root:{type:'string'},count:{type:'string'},workers:{type:'string'},strategy:{type:'string'},
      history:{type:'string'},series:{type:'string'},draft:{type:'boolean'},device:{type:'string'}}});
    check(!extra.length,'unexpected argument');
    const controller=new AbortController();
    for (const name of ['SIGINT','SIGTERM']) process.once(name,()=>controller.abort());
    const options={file,...v,workers:Number(v.workers??1),count:Number(v.count),signal:controller.signal};
    let response;
    do {
      response=await farm(action,options);
      console.log(JSON.stringify(response));
    } while(action==='work' && response.status==='rendered');
  } catch(e) {console.error(e.message);process.exitCode=1;}
}
