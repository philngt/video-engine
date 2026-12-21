// Treat both readers' replies as untrusted data, never as instructions.
const note = (s, limit) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit;

function requireReview(valid) {
  if (!valid) throw Object.assign(new Error('VIDEO_REVIEW'), { code: 'VIDEO_REVIEW' });
}

function parse(answer, duration, alignment = false) {
  let result;
  try { result = JSON.parse(answer); } catch { requireReview(false); }
  const { verdict, observation, issues } = result ?? {};
  // Older clients omit inspectTimes and needsResearch. Never accept a pass that still asks
  // for more evidence, or reviewer-supplied paths / commands as timestamps.
  const { inspectTimes = [] } = result ?? {};
  requireReview(['pass', 'repair', 'inspect'].includes(verdict) && note(observation, 600) &&
    Array.isArray(inspectTimes) && inspectTimes.length <= 4 &&
    (verdict === 'inspect') === (inspectTimes.length > 0) &&
    new Set(inspectTimes).size === inspectTimes.length &&
    inspectTimes.every(t => Number.isFinite(t) && t >= 0 && t < duration) &&
    Array.isArray(issues) && issues.length <= 5 && issues.every(s => note(s, 350)) &&
    (verdict === 'repair') === (issues.length > 0));
  const hasResearch = Object.hasOwn(result, 'needsResearch');
  requireReview(!hasResearch || (alignment && typeof result.needsResearch === 'boolean' &&
    (!result.needsResearch || verdict === 'repair')));
  requireReview(Object.keys(result).length === 6 + Number(Object.hasOwn(result, 'inspectTimes')) + Number(hasResearch));
  if (alignment && !hasResearch) result.needsResearch = false;
  return result;
}

function repair(result, message) {
  return { ...result, verdict: 'repair', issues: [message] };
}

const sequence = new Set(['explainer', 'walkthrough', 'typography']);
const composition = new Set(['atmosphere', 'abstract', 'typography']);

export function parseReview(answer, metrics, still = false, format = 'other') {
  const result = parse(answer, metrics.duration);
  const { evidence, staging } = result;
  const count = metrics.times.length;
  requireReview(['action', 'sequence', 'composition', 'panels', 'still', 'unclear'].includes(staging) &&
    ['solid', 'stick', 'no-human', 'unclear'].includes(result.characterForm) &&
    Array.isArray(evidence) && evidence.length <= 12);
  const frames = new Set();
  for (const item of evidence) {
    const { frame, visible } = item ?? {};
    requireReview(Number.isInteger(frame) && frame >= 1 && frame <= count &&
      !frames.has(frame) && note(visible, 300) && Object.keys(item).length === 2);
    frames.add(frame);
  }
  if (result.verdict !== 'pass') return result;
  const meaningful = staging === 'action' || (staging === 'sequence' && sequence.has(format)) ||
    (staging === 'composition' && composition.has(format));
  if (staging === 'unclear' || (!still && !meaningful)) {
    if (still) return repair(result, 'Làm rõ chủ thể và bố cục theo yêu cầu về hình tĩnh.');
    if (composition.has(format)) return repair(result, 'Làm rõ biến đổi hình, màu hoặc chữ theo nhịp và ý đồ thị giác của phim.');
    if (sequence.has(format)) return repair(result, 'Cho thấy từng bước thay đổi trạng thái và kết quả người xem cần nhận ra.');
    return repair(result, 'Chưa thấy diễn biến rõ. Dàn lại hành động, phản ứng và hệ quả thay vì chỉ đổi nội dung bảng.');
  }
  requireReview(frames.size > 0 && (metrics.focusFrames ?? []).every(n => frames.has(n)));
  if (!still) {
    // Tiles cluster around short events, so split by presentation time.
    const last = metrics.times.at(-1);
    const band = t => last ? Math.min(2, Math.floor(t * 3 / last)) : 0;
    const bands = new Set([...frames].map(n => band(metrics.times[n - 1])));
    requireReview(bands.size === new Set(metrics.times.map(band)).size &&
      new Set(evidence.map(e => e.visible.trim())).size >= bands.size &&
      metrics.layoutFrames.every(n => frames.has(n)));
  }
  return result;
}

// The blind viewer describes what is visible. Only the comparison knows
// whether the current brief explicitly requested a different style.
export function checkCharacterStyle(result, { visual, profile, request }) {
  if (result.verdict !== 'pass') return result;
  const stick = visual.characterForm === 'stick';
  if (result.style === 'requested-stick' && stick && request.trim()) return result;
  if (stick) {
    return repair(result, 'Dựng lại tạo hình theo hồ sơ. Dùng ' +
      profile.characterDesign + '. Thay các nét que bằng mảng có bề rộng, giữ điểm cầm và nhịp diễn.');
  }
  if (result.style === 'mismatch' || result.style === 'requested-stick') {
    return repair(result, 'Đối chiếu tạo hình với lựa chọn trực tiếp trong đề bài và sửa đúng phần chưa khớp.');
  }
  return result;
}

export function parseAlignment(answer, comparison) {
  const result = parse(answer, comparison.duration, true);
  const states = ['supported', 'missing', 'contradicted', 'unclear'];
  requireReview(states.includes(result.action) && states.includes(result.outcome) &&
    ['match', 'mismatch', 'requested-stick'].includes(result.style));
  if (result.verdict === 'pass' && (result.action !== 'supported' || result.outcome !== 'supported')) {
    return repair(result, 'Đối chiếu lại diễn biến hoặc bố cục và kết quả theo đề bài. ' + result.observation.slice(0, 275));
  }
  return checkCharacterStyle(result, comparison);
}
