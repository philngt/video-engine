import { auditComprehension } from '../strategy/comprehension.mjs';
import { sceneText } from './publication.mjs';
export { requireClarity } from '../strategy/comprehension.mjs';

// Use the same public surfaces as the evidence check. Exclude camera notes,
// credit lines and split subtitle cues already verified against the script.
export function audienceReport(episode, inputs, {mode='studio',policy,snapshot=policy?.snapshot,parts,language}={}) {
  const rows=[];
  for (const field of ['title','thumbnailText','description']) {
    rows.push({id:'episode',field,text:episode[field]});
  }
  for (const group of ['chapters','shorts']) {
    episode[group]?.forEach(({title},i)=>rows.push({id:'episode',field:group+'.'+i+'.title',text:title}));
  }
  for (const [i,input] of inputs.entries()) {
    const {id}=input;
    const audience=policy?.forScene(id).groups.audience ?? snapshot?.scenes?.[id]?.audience;
    const {start,end}=parts?.[i] ?? {};
    for (const {field,text} of sceneText(input,mode)) {
      if (['visual','data.author','data.source'].includes(field) || field.startsWith('captions.')) continue;
      rows.push({id,field,text,start,end,audience});
    }
  }
  return auditComprehension(rows,{language,audience:snapshot?.groups.audience});
}
