// A second read-only session sees only the material it has to audit. The host
// checks coverage and expected classification before the renderer can start.
const string = {type:'string'};
const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
export const claimReviewSchema = object({
  presentation:object({acceptable:{type:'boolean'},reason:string}),
  results:{type:'array',items:object({id:string,
    verdict:{type:'string',enum:['supported','conditional','fiction','revise']},reason:string})},
});
const expected = {fact:'supported',hypothesis:'conditional',fiction:'fiction'};
function reason(text) {
  return typeof text === 'string' && text.trim().length >= 8 && text.length <= 500 && !text.includes('\0');
}
function assess(reply, parts) {
  const {presentation,results} = JSON.parse(reply);
  const revised = [];
  const invalid = () => { throw Error('Incomplete editorial assessment'); };
  if (!Array.isArray(results) || results.length !== parts.length ||
      typeof presentation?.acceptable !== 'boolean' || !reason(presentation.reason)) invalid();
  if (!presentation.acceptable) revised.push(presentation.reason);
  const byId = new Map(parts.map(p=>[p.id,p]));
  const findings = {};
  for (const result of results) {
    const part = byId.get(result?.id);
    if (!part || !reason(result.reason)) invalid();
    byId.delete(part.id);
    if (result.verdict !== expected[part.claim]) revised.push(part.id + ' · ' + result.reason);
    findings[part.id] = result.reason.trim();
  }
  return {revised,findings};
}

export function splitParts(episode) {
  return episode.chapters.flatMap(({title,parts},chapter) => parts.map((part,i) =>
    ({chapter,title,part,id:'c'+(chapter+1)+'-p'+(i+1)})));
}

export async function reviewClaims(episode, job, {agent,reviewModel,onStage}) {
  const {bin,model,runtime,signal,evidence=[]} = job;
  const {title,thumbnailText,description,fiction} = episode;
  const all = splitParts(episode).map(({title,id,part})=>({chapter:title,id,...part}));
  const findings = {};
  const revised = [];
  const batchSize = 12;
  for (let i=0; i<all.length; i+=batchSize) {
    signal.throwIfAborted();
    onStage('đối chiếu căn cứ ' + (i+1) + '–' + Math.min(i+batchSize,all.length) + '/' + all.length);
    const parts = all.slice(i,i+batchSize);
    const records = evidence.filter(r => episode.credits.includes(r.url));
    // Read across batch boundaries without exposing the original request.
    const previousVisual = all[i-1]?.visual, nextVisual = all[i+batchSize]?.visual;
    const text = JSON.stringify({title,thumbnailText,description,fiction,parts,records,
      format:job.direction?.format, motion:job.direction?.motion, previousVisual, nextVisual});
    let assessment;
    for (let attempt=0; attempt<2; attempt++) {
      const reply = await agent({mode:'claimReview',model:reviewModel||model,bin,runtime,signal,text});
      signal.throwIfAborted();
      try { assessment = assess(reply,parts); break; }
      catch { /* An incomplete assessment can never clear a plan. */ }
    }
    if (!assessment) throw Object.assign(Error('Missing editorial assessment'),{code:'VIDEO_PLAN'});
    Object.assign(findings,assessment.findings);
    revised.push(...assessment.revised);
    if (revised.length >= 8) break;
  }
  return {revised,findings};
}
