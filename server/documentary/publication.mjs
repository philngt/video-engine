import { conditional, compare, measures } from './quantities.mjs';

// Review the actual fields consumed by the renderer. Source credit dates,
// camera timings, map coordinates and decorative row counts aren't claims.
export function sceneText(input,mode) {
  const point = mode==='release' ? input.point : input;
  const data = point?.data ?? {};
  const fields = [];
  function add(field, text) {
    if (typeof text === 'string' && text.trim()) fields.push({field,text});
  }
  add('narration',mode==='release' ? input.lines : mode==='studio' ? input.say : input.narration);
  if (mode==='release') {
    input.cues?.forEach((cue,i)=>add('captions.'+i,cue.text));
  }
  const visual = mode==='release' ? point : mode==='bot' ? input.visual : undefined;
  if (typeof visual === 'string') {
    // Quoted copy and measurements in the directions can reach the screen.
    // Unquoted shot timings are instructions, not reported measurements.
    for (const [i,match] of [...visual.matchAll(/["“]([^"”]+)["”]/gu)].entries()) add('visual.quote.'+i,match[1]);
    const prose = visual.replace(/["“][^"”]+["”]/gu,'').replace(/\b\d+(?:[.,]\d+)?\s*(?:s|giây|seconds?|fps|khung hình)(?!\p{L})/giu,'');
    if (measures(prose).some(q => q.unit || q.scale || q.direction)) add('visual',prose);
    return fields;
  }
  add('title',point?.title);
  for (const key of ['title','body','author','kicker']) add('data.'+key,data[key]);
  if (typeof data.source==='string') {
    // The publication date in a source credit is not the date of the claim.
    const credit = data.source.replace(/\b(?:\d\d?[./-]){1,2}(?:19|20)\d\d\b/gu,'');
    if (measures(credit).some(q=>q.unit || q.direction || q.scale)) add('data.source',credit);
  }
  for (const key of ['lines','nodes','labels','points','values']) {
    if (!Array.isArray(data[key])) continue;
    data[key].forEach((value,i) => {
      if (key === 'values') value = (data.labels?.[i] ?? '')+': '+value+(data.unit ?? '');
      if (key === 'points') value = value?.label;
      add('data.'+key+'.'+i,value);
    });
  }
  return fields;
}

export function factBasis(input) {
  return input.support.map((text,quote) => ({id:input.id,quote,values:measures(text)}));
}

// Scope a headline to the passages of its own chapter or exact clipped
// interval. Never "borrow" the same figure from a different part of a film.
// The final pass receives the measured part boundaries, including narration.
export function auditPublication(episode, inputs, {language='vi',parts,bot=false}={}) {
  const surfaces = [];
  const rows = inputs.map((input,i) => {
    const fields = sceneText(input,parts?'release':bot?'bot':'studio');
    const fact = input.claim === 'fact';
    const basis = fact ? factBasis(input) : fields.map(({text}) => ({id:input.id,values:measures(text)}));
    for (const {field,text} of fields) {
      const name = 'scenes.'+input.id+'.'+field;
      surfaces.push({field:name,scene:input.id,claim:input.claim,
        ...(fact && {measurements:compare(text,basis,name)})});
    }
    return {claim:input.claim,chapter:input.chapter,basis,part:parts?.[i]};
  });
  function check(field, text, scope) {
    if (!text || typeof text !== 'string') return;
    if (scope.length && scope.every(row=>row.claim==='fiction')) {
      surfaces.push({field,claim:'fiction'});
      return;
    }
    // Explicit hypothetical copy may reuse numbers from a hypothetical
    // scene. It never grants permission to invent figures in a headline.
    const assumption = conditional(text,language) && scope.some(row=>row.claim==='hypothesis');
    const basis = scope.filter(r=>r.claim==='fact' || (assumption && r.claim==='hypothesis')).flatMap(r=>r.basis);
    const measurements = compare(text,basis,field);
    surfaces.push({field,measurements,...(assumption && {conditional:true})});
  }
  check('title',episode.title,rows);
  check('thumbnailText',episode.thumbnailText ?? episode.title,rows);
  check('description',episode.description,rows);
  for (const [i,section] of episode.chapters.entries()) {
    const title = section.title.replace(/^(?:chương|phần|chapter|part)\s+\d{1,3}(?:\s*[:·–—]\s*|$)/iu,'');
    if (title.trim()===String(i+1)) continue;
    check('chapters.'+i+'.title',title,rows.filter(row=>row.chapter===i));
  }
  for (const [i,clip] of (episode.shorts ?? []).entries()) {
    const scope = parts ? rows.filter(({part})=>part.start < clip.end && part.end > clip.start) : rows;
    check('shorts.'+i+'.title',clip.title ?? episode.title,scope);
  }
  return {timing:parts?'measured':'planned',surfaces};
}
