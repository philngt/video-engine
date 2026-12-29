const flat = value => (Array.isArray(value) ? value.join(' ') : value ?? '')
  .normalize('NFC').trim().replace(/\s+/gu,' ');

function mismatch(reason, start, end, id) {
  const report = {reason,start,end,...(id && {id})};
  throw Object.assign(new Error('Episode mix: '+reason+' at '+start+'–'+end+' s'), {
    code:'VIDEO_SPEECH', report,
  });
}

// Compare against the decoded MP4, including the trailer cut-off. A valid
// subtitle track can still lose a page, rewrite a sign or shift a cue.
export function checkSubtitles(expected, decoded, output) {
  const cues = text => text.replaceAll('\r','').trim().split('\n\n');
  const a = cues(expected), b = cues(decoded);
  for (let i=0; i<Math.max(a.length,b.length); i++) {
    if (a[i] === b[i]) continue;
    const times = (a[i] ?? b[i]).split('\n')[1]?.match(/\d+:\d\d:\d\d,\d{3}/gu) ?? [];
    const [start=0,end=start] = times.map(raw => {
      const [hours,minutes,seconds,ms] = raw.split(/[:,]/u).map(Number);
      return hours*3600+minutes*60+seconds+ms/1000;
    });
    mismatch(output+' decoded subtitle mismatch',start,end);
  }
}

// Preserve the order, sign, magnitude and unit of number-bearing phrases.
// Use the same VN parser for ASR digits and display text. A WER threshold
// alone can pass a single wrong digit in an otherwise accurate paragraph.
const quantity = /(?<!\p{L})(?:âm |cộng )?(?:không|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?: (?:không|một|mốt|hai|ba|bốn|năm|sáu|bảy|tám|chín|lăm|lẻ|mười|mươi|trăm|nghìn|triệu|tỷ|phẩy|phần|tháng|ngày|giờ|phút|giây|trên|đồng|đô la(?: mỹ)?|ơ rô|độ(?: xê| ép)?|mi li|ki lô|mê ga|ghi ga|tê ra|mi crô|xen ti|oát|héc|vôn|am pe|gam|mét|vuông|khối|bai|bít)(?!\p{L}))*(?!\p{L})/gu;
const figures = text => flat(text).toLowerCase().replace(/(?<!\p{L})ngàn(?!\p{L})/gu,'nghìn')
  .replace(/(?<!\p{L})tỉ(?!\p{L})/gu,'tỷ').match(quantity) ?? [];

// Normalize bounded batches in one isolated interpreter, not a subprocess per cut.
async function preview(rows, signal) {
  if (!rows.length) return;
  // The stand-alone channel packager never needs the bot's voice dependencies.
  const { speechPreview } = await import('../voice.mjs');
  for (let i=0; i<rows.length;) {
    const batch = [];
    let size = 0;
    while (i<rows.length && size < 32000) {
      const [row,key] = rows[i++];
      size += row[key].length;
      batch.push([row,key]);
    }
    const lines = await speechPreview(batch.map(([row,key])=>row[key]).join('\n'),'vi',signal);
    const words = lines.split('\n');
    if (words.length !== batch.length) throw Error('Unexpected normalization line count');
    batch.forEach(([row,key],j)=>row[key]=words[j]);
  }
}

export async function auditSpeech(parts,{language,measured,required,signal}) {
  const vi = /^(vi|vie)(?:-|$)/iu.test(language);
  const rows = [], normalize = [];
  for (const part of parts) {
    const {input,start,end} = part;
    const text = flat(part.captions);
    const lines = flat(input.lines);
    const spoken = flat(input.spoken);
    const heard = flat(part.heard);
    const reject = reason => mismatch(reason,start,end,input.id);
    if (lines && lines !== text) reject('script and captions differ');
    if (!text) {
      if (spoken) reject('missing captions for recorded speech');
      continue;
    }
    const numeric = /\d/u.test(text) || (vi && figures(text).some(x=>x.includes(' ')));
    if (required && numeric && !measured) reject('numeric narration requires local ASR');
    if (required && numeric && !vi) reject('numeric ASR language unsupported');
    const row = {text,spoken,heard,numeric,reject,start,end,id:input.id};
    rows.push(row);
    if (vi && (measured || spoken)) {
      for (const key of ['text','heard']) if (/(\d|(?<!\p{L})AI(?!\p{L}))/u.test(row[key])) normalize.push([row,key]);
    }
  }
  await preview(normalize,signal);
  for (const {text,spoken,heard,numeric,reject} of rows) {
    if (!vi) continue;
    if (spoken && text !== spoken) reject('captions and expected speech differ');
    if (!measured) continue;
    const expected = figures(text), observed = figures(heard);
    if (numeric && (!expected.length || /\d/u.test(text))) reject('unresolved spoken quantity');
    if (numeric || observed.some(x=>x.includes(' ')) || /\d/u.test(heard)) {
      if (/\d/u.test(heard) || JSON.stringify(expected)!==JSON.stringify(observed)) {
        reject('numeric ASR mismatch');
      }
    }
  }
  return {narrated:rows.length,numeric:rows.filter(r=>r.numeric).length,
    ...(rows.some(r=>r.numeric) && {checkpoints:rows.filter(r=>r.numeric).map(({start,end,id})=>({start,end,...(id && {id})}))}),
    matchedSidecars:vi ? rows.filter(r=>r.spoken).length : 0,
    audio:!rows.length ? 'no-captions' : !measured ? 'unmeasured' : vi ? 'numeric-asr' : 'wer-only'};
}
