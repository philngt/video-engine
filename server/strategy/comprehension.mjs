// Readability signals, not a prediction about people. Never silently rewrite
// a recording, a source passage or the text already approved for a release.
import defaults from './defaults.json' with {type:'json'};
import { compare, measures } from '../documentary/quantities.mjs';

const terms = [
  ['đấu nối','nối vào lưới điện', /nối (?:vào|với) (?:hệ thống|lưới) điện|kết nối .*?(?:nguồn|lưới) điện/iu],
  ['công suất đăng ký','mức công suất các dự án xin cấp', /xin (?:được )?cấp|đề nghị (?:được )?cấp/iu],
  ['phụ tải','mức điện cần dùng tại một thời điểm', /(?:mức|nhu cầu) (?:sử )?dùng điện|nhu cầu điện/iu],
  ['trung tâm dữ liệu','nơi đặt nhiều máy tính để xử lý và lưu dữ liệu', /(?:dãy|nhiều|hàng .{1,16}) (?:máy tính|máy chủ)/iu],
  ['học máy','cách máy tính học từ ví dụ hoặc dữ liệu', /học (?:từ|qua) (?:những |các )?(?:ví dụ|dữ liệu)/iu],
  ['tác vụ','việc máy tính cần làm', /việc (?:mà )?máy tính (?:phải |cần )?làm/iu],
  ['độ trễ','thời gian chờ phản hồi', /thời gian (?:phải )?chờ|mất .{1,22} (?:để|mới) (?:nhận|hiện)/iu],
  ['băng thông','lượng dữ liệu có thể truyền trong một giây', /dữ liệu .{1,28}(?:mỗi|một) giây/iu],
  ['thanh khoản','khả năng mua hoặc bán nhanh mà giá ít thay đổi', /mua (?:hoặc|và) bán nhanh|bán (?:được )?nhanh/iu],
  ['biên lợi nhuận','phần lợi nhuận tính trên doanh thu', /lợi nhuận .{0,12}trên doanh thu/iu],
  ['tỷ lệ chuyển đổi','tỷ lệ người thực hiện hành động đang đo', /(?:cứ|trong) .{1,20} người .{1,30}(?:mua|đăng ký)/iu],
  ['thuật toán','các bước để giải quyết một bài toán', /(?:các|từng|chuỗi) bước (?:để |giúp )?(?:máy tính |thực hiện|giải)/iu],
].map(([term,plain,definition])=>({term,plain,definition,
  match:new RegExp('(?<!\\p{L})'+term+'(?!\\p{L})','iu')}));
const acronyms = /(?<![\p{L}\d])(?:GPU|CPU|API|KPI|RAG|LLM|BESS|PUE|ROI|CTR|CPC|CPM|GDP|FOMO|SLA|IoT|NLP|OCR|ASR|TTS)(?![\p{L}\d])/gu;
const formal = /(?<!\p{L})(?:tiến hành thực hiện|trong khuôn khổ của|trên cơ sở đó|nhằm mục đích|việc triển khai thực hiện|đối với việc|có sự gia tăng|thực hiện việc|công việc học máy|điều chỉnh tới)(?!\p{L})/iu;
const uncertainRate = /(?:con số (?:ấy|này|đó)|tỷ lệ (?:này|ấy|đó)) (?:là|đạt|lên tới)\s*\d+(?:[.,]\d+)?\s*%/iu;
const power = /(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:[kMGT]W|gigawatt|megawatt)(?!\p{L})/u;
const meaning = /xin (?:được )?cấp|đăng ký (?:để|cho)|có thể (?:cấp|giảm|tăng|điều chỉnh)|đủ (?:để|cho)|dùng điện|cấp (?:thêm )?điện|gấp \d|so với|tương đương|nhiều hơn|ít hơn|bằng (?:khoảng )?\d/iu;
const sentenceEnd = /(?:[?!…。！？]+|(?<!\d)\.+|\.(?!\d)|\n+)/u;
const words = /[\p{L}\p{M}\p{N}]+(?:[.,:/-](?=\d)\d+)*/gu;
const figures = /\d{1,4}(?:[/:]\d{1,4}){1,2}|\d+(?:[.,]\d+)*(?:[ \u202f]\d{3}(?!\d))*/gu;
const clean = s => s.normalize('NFC').trim().replace(/[^\S\n]+/gu,' ');

// Separate what can be understood by listening from the copy on screen.
// An explanation in the credits cannot introduce a term in the first line.
export function auditComprehension(rows,{audience={},language='vi'}={}) {
  const local = /^vi(?:e)?(?:-|$)/iu.test(language);
  const known = new Set(), issues = [], counts = {};
  let assessed = 0, sentences = 0, longest = 0, total = 0, blocking = 0, previous = '';
  for (const row of rows) {
    const {id,field='narration',start,end} = row;
    const policy = {...defaults.audience,...audience,...row.audience};
    if (typeof row.text !== 'string' || !row.text.trim() || policy.comprehension === 'off') continue;
    const text = clean(row.text);
    const spoken = field==='narration', general = policy.level==='general';
    const context = (spoken ? previous+' ' : '')+text;
    assessed++;
    const note = (code,term,suggestion,hard=true) => {
      const block = hard && policy.comprehension === 'strict';
      total++;
      counts[code]=(counts[code]??0)+1;
      if (block) blocking++;
      // Bounded prompt and on-disk diagnostics. Preserve a strict failure
      // even when a long run of advisory notices preceded it.
      const issue = {id,field,code,term,suggestion,blocking:block,
        ...(Number.isFinite(start) && {start}),...(Number.isFinite(end) && {end})};
      if (issues.length < 120) issues.push(issue);
      else if (block && !issues.some(x=>x.blocking)) issues[119]=issue;
    };
    for (const phrase of text.split(sentenceEnd)) {
      const length = phrase.match(words)?.length ?? 0;
      if (!length) continue;
      sentences++;
      longest=Math.max(longest,length);
      if (length > policy.maxSentenceWords) note('long-sentence',String(length),
        'Tách câu ở chỗ đổi ý. Mỗi câu nên có tối đa '+policy.maxSentenceWords+' từ hoặc tiếng.');
      const count = phrase.match(figures)?.length ?? 0;
      if (count > policy.maxFigures) note('dense-numbers',String(count),
        'Tách các số theo từng ý. Nhắc lại chủ thể và mốc so sánh, giữ đúng đơn vị.');
      if (!local) continue;
      const vague = phrase.match(uncertainRate);
      if (vague) note('ambiguous-percent',vague[0],
        'Nói rõ phần trăm này là mức tăng, mức giảm hay tỷ trọng. Giữ đúng nhóm và kỳ so sánh trong nguồn.');
      const magnitude = phrase.match(power);
      if (general && magnitude && !meaning.test(phrase)) note('number-context',magnitude[0],
        'Nói rõ đây là mức xin cấp, có thể điều chỉnh hay đã đo. Chỉ so sánh quy mô khi có nguồn tương ứng.',false);
      const style = phrase.match(formal);
      if (style) note('wording',style[0],'Nêu người làm và việc họ làm bằng lời thường ngày.',false);
    }
    if (general) {
      const prefix = policy.comprehension+':'+(spoken ? 'voice:' : id==='episode' ? field+':' : 'screen:');
      if (local) for (const {term,match,plain,definition} of terms) {
        if (!match.test(text) || known.has(prefix+term)) continue;
        known.add(prefix+term);
        if (definition.test(context)) continue;
        note('unexplained-term',term,'Giải thích ngay lần đầu. Có thể nói “'+plain+'” nếu đúng ngữ cảnh.');
      }
      for (const [abbr] of text.matchAll(acronyms)) {
        if (known.has(prefix+abbr)) continue;
        known.add(prefix+abbr);
        const expansion = new RegExp('(?:\\p{L}+ ){2,10}\\('+abbr+'\\)|'+abbr+
          '\\s*(?:\\([\\p{L} ]{5,}\\)|(?:là|nghĩa là|tức là|means|is)\\s+(?!(?:gì|sao|what|which|how)(?!\\p{L}))\\p{L}+\\s+\\p{L}+)','iu');
        if (!expansion.test(text)) note('acronym',abbr,
          'Nêu chức năng bằng từ quen thuộc trước khi dùng chữ viết tắt '+abbr+'.');
      }
    }
    if (spoken) previous=text.slice(-240);
  }
  return {version:1,status:!assessed?'off':total?'review':'clear',language,assessed,sentences,longest,
    total,blocking,counts,issues,truncated:total>issues.length};
}

export function requireClarity(report) {
  if (!report.blocking) return;
  const issue = report.issues.find(i=>i.blocking);
  throw Object.assign(Error('Audience review '+issue.id+' · '+issue.field+' · '+issue.term+' · '+issue.suggestion),
    {code:'VIDEO_PLAN',comprehension:report});
}

// Only used on a wording-only retry. Never allow a more fluent narration to
// erase a number, change its unit or silently drop a qualification.
export function compareWording(before, after) {
  const changes = [];
  function changedFigures(a,b) {
    const before=measures(a.narration), after=measures(b.narration);
    if (before.length!==after.length) return true;
    for (const [i,q] of before.entries()) {
      const next=after[i];
      // Explicitly restating a missing percentage direction is useful only
      // when the original passage actually says it increased or decreased.
      if (!q.direction && next.direction && q.unit==='%' && a.claim==='fact') {
        try {
          compare(b.narration,a.support.map(text=>({values:measures(text)})),a.id);
        } catch { return true; }
        q.direction=next.direction;
      }
      if (Object.keys({...q,...next}).some(key=>JSON.stringify(q[key])!==JSON.stringify(next[key]))) return true;
    }
    return false;
  }
  const qualifiers = [
    /(?<!\p{L})(?:có thể|có khả năng|may|might|could)(?!\p{L})/giu,
    /(?<!\p{L})(?:ước tính|ước lượng|estimated)(?!\p{L})/giu,
    /(?<!\p{L})(?:dự kiến|dự báo|forecast|expected)(?!\p{L})/giu,
    /(?<!\p{L})(?:(?:theo|trong) hợp đồng|theo thỏa thuận|under contract)(?!\p{L})/giu,
  ];
  const losesCondition = (a,b) => qualifiers.some(re=>
    (a.match(re)?.length ?? 0) > (b.match(re)?.length ?? 0));
  if (before.length !== after.length) return ['structure'];
  for (let i=0;i<before.length;i++) {
    const a=before[i], b=after[i];
    if (a.id!==b.id || a.claim!==b.claim ||
        (a.claim==='fact' && losesCondition(a.narration,b.narration)) || JSON.stringify(a.sources)!==JSON.stringify(b.sources) ||
        JSON.stringify(a.support)!==JSON.stringify(b.support) ||
        changedFigures(a,b)) changes.push(a.id);
  }
  return changes;
}
