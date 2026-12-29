import { publicLink } from '../research.mjs';
import { compare, conditional } from './quantities.mjs';
import { factBasis, sceneText } from './publication.mjs';
export { auditPublication } from './publication.mjs';

const normalized = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
const valid = (s, limit) => typeof s === 'string' && !!s.trim() && !s.includes('\0') && s.length <= limit;
const requireField = (ok, field) => {
  if (!ok) throw Object.assign(Error('Invalid documentary evidence: ' + field), {code:'VIDEO_PLAN'});
};

// Only the host supplies this table to the planner. A URL in a prompt, an old
// report, a stock credit or a model response cannot add a record to it.
export function sourceTable(records = []) {
  requireField(Array.isArray(records), 'sourceRecords');
  const table = new Map();
  for (const r of records) {
    requireField(valid(r?.url,768) && publicLink(r.url)?.href === r.url &&
      !table.has(r.url) && ['primary','independent'].includes(r.reliability) &&
      valid(r.summary,5000) && valid(r.reason,500), 'public source, reliability, summary and reason');
    table.set(r.url, {url:r.url, reliability:r.reliability, summary:normalized(r.summary), reason:r.reason});
  }
  return table;
}

export function checkClaim(part, table, { fiction, language = 'vi', cli = false } = {}) {
  const claim = part.claim === undefined && cli ? (fiction ? 'fiction' : 'hypothesis') : part.claim;
  const sources = part.sources === undefined && cli ? [] : part.sources;
  const support = part.support === undefined && cli ? [] : part.support;
  requireField(['fact','hypothesis','fiction'].includes(claim), 'claim');
  requireField(claim !== 'fiction' || fiction === true, 'fiction label');
  requireField(Array.isArray(sources) && sources.length <= 12 && new Set(sources).size === sources.length &&
    (claim !== 'fact' || sources.length) && (claim !== 'fiction' || !sources.length), 'sources');
  requireField(Array.isArray(support) && support.length === sources.length, 'one support passage per source');
  for (const [i,url] of sources.entries()) {
    const r = table.get(url), quote = support[i];
    requireField(r && valid(quote,800) && normalized(quote).length >= 12 &&
      r.summary.includes(normalized(quote)), 'support must be present in the cited record');
  }
  const speech = cli ? part.say : part.narration;
  if (cli && part.voice && claim !== 'fiction') requireField(valid(speech,1200), 'voice transcript in say');
  if (claim === 'hypothesis' && speech) requireField(conditional(speech,language), 'conditional narration');
  if (claim === 'fact') {
    const basis = factBasis({...part,support});
    for (const {field,text} of sceneText(part,cli?'studio':'bot')) compare(text,basis,field);
  }
  return {claim, sources:[...sources], support:support.map(normalized)};
}

// IDs follow order of first use. Numbered sources remain stable across chapters,
// and a private audit can be traced to the exact boundaries used by the muxer.
export function indexEvidence(inputs, records) {
  const table = sourceTable(records);
  const byUrl = new Map();
  const labeled = inputs.map(input => {
    const sourceIds = input.sources.map(url => {
      requireField(table.has(url), 'unknown source');
      if (!byUrl.has(url)) byUrl.set(url, {id:byUrl.size+1,...table.get(url)});
      return byUrl.get(url).id;
    });
    return {...input,sourceIds};
  });
  return {inputs:labeled, sources:[...byUrl.values()]};
}

export function evidenceReport({inputs,sources}, parts) {
  const entries = inputs.map(({id,claim,sourceIds},i) =>
    ({id, start:parts[i].start, end:parts[i].end, claim, sourceIds}));
  const publicIndex = {sources:sources.map(({id,url})=>({id,url})), entries};
  const audit = {sources, entries:entries.map((entry,i) => {
    const {point,lines,spoken,support,assessment} = inputs[i];
    return {...entry, point, lines, spoken, support, assessment};
  })};
  return {publicIndex,audit};
}
