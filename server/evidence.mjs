import { collectSources, publicQuestion, suppliedLinks } from './research.mjs';

// Keep source identity on the server. The assessor can rate an existing
// record, but cannot replace a URL, invent a record or grant search access.
const ratings = new Map([
  ['primary', 'Nguồn gốc'], ['independent', 'Đối chiếu độc lập'],
  ['uncertain', 'Chưa chắc chắn'], ['discard', 'Loại'],
]);
const citable = record => ['primary', 'independent'].includes(record.reliability);
const maxRecords = 18;
const maxEvidence = 24_000;
const canonical = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const note = (value, max) => typeof value === 'string' && value.length <= max && value.trim() &&
  !/\0|https?:\/\//iu.test(value);

function assess(answer, records) {
  const result = JSON.parse(answer);
  const { status, question, assessment, sources } = result;
  if (Object.keys(result).length !== 4 || !['enough', 'limited', 'more'].includes(status) ||
      !note(assessment, 1200) || typeof question !== 'string' || question.length > 240 ||
      (status === 'more') !== Boolean(question.trim()) ||
      !Array.isArray(sources) || sources.length !== records.length) throw Error('Invalid assessment');
  const byId = new Map();
  for (const rating of sources) {
    const { id, reliability, reason } = rating;
    if (!Number.isInteger(id) || !records[id - 1] || byId.has(id) ||
        !ratings.has(reliability) || !note(reason, 300) || Object.keys(rating).length !== 3) {
      throw Error('Invalid source rating');
    }
    byId.set(id, rating);
  }
  const rated = records.map(record => ({ ...record, ...byId.get(record.id) }))
    .filter(record => record.reliability !== 'discard');
  const supported = rated.some(citable);
  return { status: status === 'enough' && !supported ? 'limited' : status,
    question, assessment: rated.length ? assessment : '', rated };
}

// Only the server can mark a file as pinned. A later web summary must
// neither overwrite that file nor evict it from the assessment window.
function merge(records, arrivals) {
  const map = new Map();
  for (const record of [...records, ...arrivals]) {
    const { url } = record;
    if (map.get(url)?.pinned) continue;
    map.delete(url);
    map.set(url, record);
  }
  const all = [...map.values()];
  const pinned = all.filter(r => r.pinned).slice(-maxRecords);
  const web = all.filter(r => !r.pinned);
  return [...pinned, ...web.slice(Math.max(0, web.length + pinned.length - maxRecords))]
    .map((record, i) => ({ ...record, id: i + 1 }));
}

function report(review, incomplete, previous) {
  const limited = review?.status !== 'enough';
  const lines = [];
  if (limited) lines.push('Chưa đủ căn cứ. Bỏ chi tiết chưa xác minh hoặc nói rõ giới hạn, không đoán.');
  if (incomplete) lines.push('Có nguồn chưa đọc được đầy đủ.');
  if (review?.assessment) lines.push('Đánh giá nguồn theo mã bên dưới. ' + review.assessment.trim());
  const rated = review?.rated ?? [];
  // Allocate space to all citations before excerpting the body of any one.
  const labels = rated.map(r => '[' + r.id + '] ' + ratings.get(r.reliability) + ' · ' + r.reason.trim() + '\n' + r.url);
  const priorRoom = maxEvidence - [...lines, ...labels].join('\n\n').length - rated.length * 100 - 64;
  const prior = previous && priorRoom > 0 ? 'Tư liệu từ dự án trước, cần đối chiếu lại.\n' +
    previous.slice(0, Math.min(priorRoom, rated.length ? 4500 : 16_000)) : '';
  const room = maxEvidence - [...lines, ...labels, prior].join('\n\n').length;
  const perRecord = Math.max(0, Math.floor(room / Math.max(1, rated.length)) - 6);
  for (const [i, record] of rated.entries()) {
    const summary = record.summary;
    lines.push(labels[i] + '\n' + (summary.length > perRecord ? summary.slice(0, perRecord) + ' […]' : summary));
  }
  if (prior) lines.push(prior);
  return lines.join('\n\n').slice(0, maxEvidence);
}

// A follow-up may narrow the public topic. Never replay the contents of a
// page, a private reply or a QA instruction as a query.
function questionFor(value, job, topic, asked, records, previous) {
  const query = publicQuestion(value);
  const q = canonical(query);
  if (!q || asked.some(old => canonical(old) === q)) return '';
  const subject = new Set(canonical(topic || '').split(' '));
  const brief = job.text.replace(/https?:\/\/\S+/giu, '');
  const known = new Set(canonical([brief, topic].join(' ')).split(' '));
  const privateTexts = [
    ...(job.text.match(/https?:\/\/\S+/giu) ?? []),
    ...(job.history ?? []).flatMap(turn => [turn.user, turn.assistant]),
    job.storyText, job.referenceSummary, job.previousBrief,
    ...(job.recovery?.failures ?? []).flatMap(failure => failure.issues ?? []),
    previous, ...records.flatMap(record => [record.url, record.summary]),
  ].filter(Boolean);
  const privateWords = new Set(canonical(privateTexts.join(' ')).split(' '));
  const words = q.split(' ');
  if (words.some(word => (word.length >= 4 || /\d/u.test(word)) && privateWords.has(word) && !known.has(word))) return '';
  if (topic && !words.some(word => word.length >= 2 && subject.has(word))) return '';
  return query;
}

function pendingCorrection(task) {
  return task.recovery?.failures?.at(-1)?.needsResearch === true &&
    task.investigation?.plan !== task.recovery.round;
}

export function requiresFactCheck(task, runtime) {
  return runtime.research !== 'off' && pendingCorrection(task) &&
    (task.investigation?.corrections ?? 0) < (runtime.researchRounds ?? 3);
}

// Initial research and factual corrections have separate allowances. The
// correction allowance stays with the job across an unbounded number of plans.
export async function gatherEvidence(job, task, agent, stage, fetchImpl) {
  const { runtime, signal, mode, model, bin, direction } = job;
  // A failed fact check invalidates prior citations even if another search is
  // disabled, unsafe, or over budget. Resuming an already checked plan is safe.
  if (pendingCorrection(task)) delete task.evidence;
  const factCheck = requiresFactCheck(task, runtime);
  if (task.sources !== undefined && !factCheck) return;
  const previous = task.previousSources ?? '';
  const state = task.investigation ?? { asked: [], corrections: 0,
    records: (task.evidence ?? []).map(({ reliability, reason, ...record }) => record) };
  const plan = task.recovery?.round ?? 1;
  signal.throwIfAborted();
  const web = runtime.research === 'web';
  const rounds = runtime.researchRounds ?? 3;
  const remaining = factCheck ? Math.max(0, rounds - state.corrections) : rounds;
  const permitted = web || runtime.research === 'links';
  if (!permitted || !remaining) {
    task.sources ??= previous;
    return;
  }
  const asked = [...state.asked];
  const requested = web && direction.research;
  const priorText = [previous, task.sources].filter(Boolean).join(' ');
  let question = web ? questionFor(requested, job, state.topic, asked, state.records, priorText) : '';
  const topic = state.topic || question;
  // Use only the already-approved public seed when the suggested correction
  // repeats a query or copies untrusted words. Do not send the QA note itself.
  if (requested && factCheck && !question && topic && !state.corrections) {
    const focus = publicQuestion(topic + ' kiểm chứng nguồn chính thức');
    if (focus && !asked.some(old => canonical(old) === canonical(focus))) question = focus;
  }
  if (!question) {
    const { links, incomplete } = suppliedLinks(job.text);
    if (!links.length) {
      if (requested || incomplete) delete task.evidence;
      task.sources ??= requested || incomplete ? report(null, true, previous) : previous;
      return;
    }
  }

  const window = mode === 'story' ? 120_000 : Math.min(240_000, (job.quality?.timeoutMinutes ?? 90) * 15_000);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(window)]);
  const refreshed = new Map();
  let records = state.records, review, incomplete = false, spent = 0;
  for (let round = 1; round <= remaining; round++) {
    try {
      deadline.throwIfAborted();
      stage((factCheck ? 'kiểm chứng lại dữ kiện' : 'tra cứu nguồn') + ' lần ' + round);
      if (question) asked.push(question);
      spent++;
      const result = await collectSources({
        runtime, signal: deadline, mode, model, bin, text: round === 1 ? job.text : '',
        direction: { research: question, effort: direction.effort },
      }, agent, fetchImpl);
      deadline.throwIfAborted();
      for (const record of result.records) {
        if (!refreshed.get(record.url)?.pinned) refreshed.set(record.url, record);
      }
      incomplete ||= result.incomplete || (!result.records.length && !question);
      const next = merge(records, result.records);
      if (!next.length && !topic) break;
      stage('đánh giá độ tin cậy và thông tin còn thiếu');
      const canSearch = web && Boolean(question) && spent < remaining;
      const check = AbortSignal.any([deadline, AbortSignal.timeout(45_000)]);
      const answer = await agent({ mode: 'sourceReview', bin, model, runtime, signal: check, effort: direction.effort,
        text: JSON.stringify({ topic, records: next, priorEvidence: previous.slice(0, 6000),
          asked, incomplete, canSearch, factCheck, round }) });
      check.throwIfAborted();
      review = assess(answer, next);
      records = review.rated.map(({ id, reliability, reason, ...record }) => record);
      if (!canSearch || review.status !== 'more') break;
      question = questionFor(review.question, job, topic, asked, next, priorText);
      if (!question) break;
    } catch {
      // Cancellation must never be converted into partial success.
      signal.throwIfAborted();
      incomplete = true;
      break;
    }
  }
  signal.throwIfAborted();
  // Never recover citation authority from prose, embedded URLs, or a limited
  // assessment. On a factual rejection only sources read again can qualify.
  const approved = review?.status === 'enough' ? review.rated.filter(citable) : [];
  task.evidence = approved.filter(r => !factCheck ||
      (refreshed.get(r.url)?.summary === r.summary && refreshed.get(r.url)?.pinned === r.pinned))
    .map(({ id, ...record }) => record);
  if (factCheck && review?.status === 'enough' && !task.evidence.length) {
    review = { ...review, status: 'limited', assessment: 'Chưa đọc lại được nguồn đáng tin cậy sau khi phát hiện lỗi.' };
  }
  task.sources = report(review, incomplete, !review && factCheck ? task.sources || previous : previous);
  task.investigation = { topic, asked, records, plan, corrections: state.corrections + (factCheck ? spent : 0) };
}
