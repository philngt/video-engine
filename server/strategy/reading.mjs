import { parseArgs } from 'node:util';
import { loadJSON } from '../documentary/media.mjs';
import { prepareStrategy } from './index.mjs';
import { auditComprehension } from './comprehension.mjs';

// Audit approved display text, never TTS phonetic spellings. The input file
// is content, not a way to override the operator's policy.
try {
  const {values:{input,strategy,language='vi',...context}} = parseArgs({
    options:Object.fromEntries(['input','strategy','channel','series','video','language'].map(k=>[k,{type:'string'}])),
  });
  if (!input) throw Error('Expected --input timeline.json');
  const data = await loadJSON(input);
  const speech = data.speech ?? (Array.isArray(data.entries) && data.entries
    .filter(row=>row.lines?.trim()).map(({id,start,end,lines})=>({id,start,end,text:lines})));
  if (!Array.isArray(speech) || !speech.length || speech.length>10000) throw Error('Invalid speech list');
  const policy=prepareStrategy({video:'timeline',...context,config:strategy ? await loadJSON(strategy) : undefined});
  let last=0;
  const rows=speech.map(({id,text,start,end},i)=>{
    if (id===undefined) id='speech-'+(i+1);
    if (typeof id!=='string' || !id.trim()) throw Error('Invalid speech id at '+(i+1));
    if (typeof text!=='string' || !text.trim()) throw Error('Invalid speech text at '+(i+1));
    if (start!==undefined || end!==undefined) {
      if (!Number.isFinite(start) || start<last || !Number.isFinite(end) || end<=start) {
        throw Error('Invalid speech timing at '+(i+1));
      }
      last=start;
    }
    const scene=policy.forScene(id);
    return {id:scene.context.scene,text,start,end,audience:scene.groups.audience};
  });
  const report=auditComprehension(rows,{language});
  console.log(JSON.stringify(report,null,2));
  if (report.blocking) process.exitCode=1;
} catch (e) {
  console.error(e.message);
  process.exitCode=2;
}
