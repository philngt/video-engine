// These deterministic checks catch a subset of contradictions. They do not
// establish entailment. The independent reviewer still sees full passages.
export function conditional(text,language) {
  const intro = text.normalize('NFC').trim().toLowerCase().replace(/\s+/gu,' ').replace(/^[“"‘'(]+/u,'').slice(0,120);
  if (language.startsWith('vi')) {
    // "Dữ liệu", "nguyên liệu" and "tài liệu" are nouns, not questions.
    return /^(?:(?:vậy|thế|giờ|bây giờ|còn|nhưng|và)[, ]+)?(?:nếu|giả sử|giả định|giả thuyết|thử hình dung|hãy hình dung|thử tưởng tượng|hãy tưởng tượng|kịch bản|liệu|có thể|có lẽ|có khả năng|biết đâu|trong trường hợp)(?!\p{L})/u.test(intro);
  }
  if (language.startsWith('en')) {
    return /^(?:what if|if|imagine|suppose|perhaps|hypothes(?:is|ize)|hypothetically|scenario|could|might|may(?!\s+\d)|possibly|assuming)\b/u.test(intro);
  }
  return true;
}

// Long names ignore case, symbols preserve SI prefix case. Keep power,
// energy, currency, scale and rates distinct, even for otherwise equal digits.
const symbols = /^(%|‰|°[CF]|[kMGTm]?Wh?|[kMG]?Hz|[kMGT]?B|[kMGT]?bps|mAh|[kM]?V|mA|[mk]?g|km\/h|m\/s|[ckm]?m[²³]?|ms|[hs]|[₫$€]|USD|EUR|VNĐ|VND)(?![\p{L}\p{N}])/u;
const names = new Map([
  ['percent','%'],['per cent','%'],['phần trăm','%'],['percentage points','pp'],['điểm phần trăm','pp'],
  ['đồng','VND'],['VNĐ','VND'],['₫','VND'],['đô la Mỹ','USD'],['đô la','USD'],['US dollars','USD'],
  ['dollars','USD'],['dollar','USD'],['$','USD'],['€','EUR'],['euros','EUR'],['euro','EUR'],
  ['kilograms','kg'],['kilogram','kg'],['ki lô gam','kg'],['grams','g'],['gram','g'],['gam','g'],
]);
for (const [name,prefix] of [['',''],['milli','m'],['mi li ','m'],['kilo','k'],['ki lô ','k'],
  ['mega','M'],['mê ga ','M'],['giga','G'],['ghi ga ','G'],['gi ga ','G'],['tera','T'],['tê ra ','T']]) {
  for (const [word,unit] of [['watt hours','Wh'],['watt hour','Wh'],['oát giờ','Wh'],['watt','W'],['watts','W'],
    ['oát','W'],['volt','V'],['volts','V'],['vôn','V'],['hertz','Hz'],['héc','Hz']]) {
    names.set(name+word,prefix+unit);
  }
}
const longNames = new Map([...names].map(([key,value])=>[key.toLowerCase(),value]));
const unitWords = [...longNames.keys()].filter(s=>/^\p{L}/u.test(s));
const units = new RegExp('^('+unitWords.sort((a,b)=>b.length-a.length).join('|')+')(?![\\p{L}\\p{N}])','iu');
const scales = new Map([['ngàn','k'],['nghìn','k'],['thousand','k'],['triệu','M'],['million','M'],
  ['tỉ','G'],['tỷ','G'],['billion','G'],['trillion','T'],['nghìn tỷ','T']]);
const magnitude = /^(nghìn tỷ|nghìn|ngàn|thousand|triệu|million|tỉ|tỷ|billion|trillion)(?!\p{L})/iu;
const bounds = [
  ['minimum',/(?:ít nhất|tối thiểu|không dưới|at least|no less than|≥)\s*$/iu],
  ['maximum',/(?:tối đa|nhiều nhất|không quá|at most|up to|no more than|≤)\s*$/iu],
  ['above',/(?:hơn|trên|more than|over|>)\s*$/iu],
  ['below',/(?:dưới|less than|under|<)\s*$/iu],
  ['estimate',/(?:khoảng|xấp xỉ|ước tính|about|approximately|roughly|≈)\s*$/iu],
];
const change = /(?<!\p{L})(không |chưa |not |never )?(tăng|giảm|sụt|rớt|tụt|rise|rose|rising|increase[ds]?|up|grow|grew|growth|decrease[ds]?|drop(?:ped)?|fall|fell|down|decline[ds]?)(?!\p{L})/giu;
const negative = /^(?:giảm|sụt|rớt|tụt|decrease|drop|fall|fell|down|decline)/iu;
const per = /(?:mỗi |trên mỗi |per |\/\s*)(giờ|ngày|tháng|năm|hour|day|month|year)(?!\p{L})/iu;
const periods = {giờ:'hour',ngày:'day',tháng:'month',năm:'year'};
const groups = /(?:[Nn]hóm|[Cc]ông ty|[Dd]oanh nghiệp|[Gg]roup|[Cc]ompany|[Đđ]ơn vị)\s+(?:chuyên (?:về )?)?([A-Z][A-Z0-9_-]*)(?!\p{L})/u;
const hasTotal = /(?:toàn bộ|tất cả|all data cent(?:er|re)s)/iu;
const worldwide = /(?:toàn cầu|toàn thế giới|worldwide|global)/iu;
const sentence = /[;!?\n]|[.](?!\d)|\s+(?:trong khi|whereas|while|(?:và|and)(?=\s+(?:công ty|group|company|nhóm) ))\s+/iu;
const quantity = /(?:(USD|EUR|VND|VNĐ|[€$₫])\s*)?([+−-]?\d+(?:[.,]\d+)*(?: \d{3}(?!\d))*)/gu;
const yearPattern = /(?<![\p{L}\d])(?:19|20)\d\d(?![\p{L}\d])/gu;
const heading = /^(?:(?:năm|vào năm|trong năm|vào|in|by|as of|during)\s+)?(?:19|20)\d\d$/iu;
function context(clause, left) {
  const period = clause.match(per)?.[1].toLowerCase();
  const bound = bounds.find(([,pattern])=>pattern.test(left))?.[0];
  const direction = [...left.replace(/up to\s*$/iu,'').matchAll(change)].at(-1);
  const group = clause.match(groups)?.[1];
  return {
    ...(bound && {bound}),
    ...(direction && {direction:negative.test(direction[2])?'decrease':'increase'}),
    ...(direction?.[1] && {negated:true}),
    ...(period && {rate:periods[period] ?? period}),
    ...(group && {group}),
    ...(hasTotal.test(clause) && {population:'all'}),
    ...(worldwide.test(clause) && {geography:'global'}),
  };
}

export function measures(value) {
  const text = String(value).normalize('NFC').replace(/[\t \u00a0\u202f]+/gu,' ');
  const out = [];
  for (const part of text.split(sentence)) {
    const clauses = part.split(/,(?!\d)/u);
    // "In 2025, ..." qualifies measurements in the following clause.
    const period = heading.test(clauses[0].trim()) ? clauses[0].match(yearPattern) : null;
    for (const clause of clauses) {
      const years = clause.match(yearPattern) ?? period;
      let last = 0;
      for (const match of clause.matchAll(quantity)) {
        const [raw,currency,digits] = match;
        let rest = clause.slice(match.index+raw.length,match.index+raw.length+60).trimStart().replace(/(\p{L})-(?=\p{L})/gu,'$1 ');
        const factor = rest.match(magnitude)?.[1];
        if (factor) rest = rest.slice(factor.length).trimStart();
        const symbol = rest.match(symbols)?.[1];
        const unit = symbol ? (names.get(symbol) ?? symbol) :
          longNames.get(rest.match(units)?.[1].toLowerCase()) ?? (names.get(currency) ?? currency);
        const signed = digits.replace('−','-').replace(/^\+/u,'').replaceAll(' ','');
        // Keep 1,500 distinct from 1.500. Only normalize unambiguous decimals.
        const number = /^-?\d+[.,]\d{1,2}$/.test(signed) ? signed.replace(',','.') : signed;
        const measure = {number,...(unit && {unit}),...(factor && {scale:scales.get(factor.toLowerCase())})};
        if (!unit && years?.includes(number)) measure.year = true;
        else {
          Object.assign(measure,context(clause,clause.slice(last,match.index)));
          if (years?.length) measure.years = years;
          if (!measure.direction && digits.startsWith('+') && (unit==='%' || unit==='pp')) measure.direction='increase';
        }
        out.push(measure);
        last = match.index+raw.length;
      }
    }
  }
  return out;
}

function supports(fact,q) {
  return fact.year===q.year && fact.number===q.number && fact.scale===q.scale && fact.unit===q.unit &&
    fact.bound===q.bound &&
    (!q.direction || fact.direction===q.direction) && q.negated===fact.negated && q.rate===fact.rate &&
    (!q.population || q.population===fact.population) && (!q.geography || q.geography===fact.geography) &&
    (!q.group || q.group===fact.group) && (!q.years || q.years.every(y=>fact.years?.includes(y)));
}

export function compare(text, basis, field) {
  return measures(text).map(q => {
    const origin = basis.find(({values})=>values.some(fact=>supports(fact,q)));
    if (!origin) throw Object.assign(new Error('Invalid documentary evidence: unsupported number or unit, direction or scope in '+field), {code:'VIDEO_PLAN'});
    return {...q,scene:origin.id,quote:origin.quote};
  });
}
