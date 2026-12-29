const obj = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
const string = {type:'string'};
const list = (items,maxItems) => ({type:'array', items, maxItems});
export const outlineSchema = obj({
  title:string, thumbnailText:string, description:string, fiction:{type:'boolean'}, continuity:string,
  shortChapters:list({type:'integer'},3),
  chapters:list(obj({title:string, parts:list(obj({
    seconds:{type:'number'}, actors:{type:'boolean'}, visual:string, narration:string, sources:list(string,12),
  }),64)}),48),
});

export function parseOutline(raw, {narrated, sources=''}) {
  const e = JSON.parse(raw);
  const text = (s, n) => typeof s === 'string' && !!s.trim() && !s.includes('\0') && s.length <= n;
  function check(ok) { if (!ok) throw Object.assign(Error('Invalid documentary plan'), {code:'VIDEO_PLAN'}); }
  check(text(e.title,160) && text(e.thumbnailText,120) && text(e.description,2500) && text(e.continuity,2000) &&
    typeof e.fiction === 'boolean' && Array.isArray(e.chapters) && e.chapters.length && e.chapters.length <= 48);
  const urls = new Set(sources.split('\n').map(s => s.trim()).filter(s => /^https:\/\/\S+$/.test(s)));
  const used = new Set();
  let seconds = 0, count = 0;
  for (const c of e.chapters) {
    check(text(c.title,200) && Array.isArray(c.parts) && c.parts.length && c.parts.length <= 64);
    for (const p of c.parts) {
      check(typeof p.actors === 'boolean' && text(p.visual,1800) && Number.isFinite(p.seconds) && p.seconds >= 1 && p.seconds <= 42 &&
        Array.isArray(p.sources) && p.sources.length <= 12 && p.sources.every(u => urls.has(u)) &&
        (narrated ? text(p.narration,2000) : p.narration === ''));
      p.sources.forEach(u => used.add(u));
      seconds += p.seconds;
      count++;
    }
  }
  check(seconds <= 7200 && count <= 512 && Array.isArray(e.shortChapters) && e.shortChapters.length <= 3 &&
    e.shortChapters.every(i => Number.isInteger(i) && i >= 0 && i < e.chapters.length));
  // Keep publication settings, paths and credentials out of model control.
  const {title,thumbnailText,description,fiction,continuity,shortChapters,chapters} = e;
  return {title,thumbnailText,description,fiction,continuity,shortChapters,chapters,credits:[...used]};
}
