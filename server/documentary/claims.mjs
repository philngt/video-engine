import { publicLink } from '../research.mjs';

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

// A spoken excerpt should still sound conditional when separated from the image.
// Semantic review remains necessary for the rest of the sentence and for other languages.
function conditional(line, language) {
  const intro = normalized(line).toLowerCase().slice(0,120);
  if (language.startsWith('vi')) {
    return /(?:^|[^\p{L}])(?:nếu|giả sử|giả định|giả thuyết|thử hình dung|hãy hình dung|thử tưởng tượng|hãy tưởng tượng|kịch bản|liệu|có thể|có lẽ|có khả năng|biết đâu|trường hợp)(?!\p{L})/u.test(intro);
  }
  if (language.startsWith('en')) {
    return /\b(?:if|imagine|suppose|perhaps|hypothes(?:is|ize)|hypothetically|scenario|could|might|may|possibly|assuming)\b/u.test(intro);
  }
  return true;
}

// Match the printed quantity before TTS. Never convert power into energy,
// change a prefix, or treat 1.500 and 1,500 as interchangeable. Human review
// still has to check which date, population or condition a number describes.
const quantity = /([-−]?\d+(?:[.,]\d+)*)(?:\s*(%|‰|°[CF]|[kMGTm]?Wh?|[kMG]?Hz|[kMGT]?B|[kMGT]?bps|mAh|[kM]?V|mA|[mk]?g|km\/h|m\/s|[ckm]?m[²³]?|ms|[hs]|[₫$€]|USD|EUR|VNĐ|VND)(?![\p{L}\p{N}]))?/gu;
function quantities(value) {
  return Array.from(String(value).matchAll(quantity), ([,digits,unit]) => {
    const signed = digits.replace('−','-');
    const key = /^-?\d+[.,]\d{1,2}$/.test(signed) ? signed.replace(',','.') : signed;
    return [key,unit];
  });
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
    const data = part.data ?? {};
    const texts = cli ? [part.title, data.title, data.body, data.author, data.kicker, data.labels, data.nodes,
      data.lines, data.points?.map(p=>p.label), data.values?.map(n=>String(n)+(data.unit ?? ''))] : [];
    const supported = new Set();
    for (const [key,unit] of support.flatMap(quantities)) {
      if (unit !== '%' && unit !== '‰') supported.add(key);
      if (unit) supported.add(key + unit);
    }
    requireField([speech,...texts].flat().flatMap(quantities).every(([key,unit]) =>
      supported.has(key + (unit ?? ''))), 'unsupported number or unit');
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
