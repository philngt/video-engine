// Treat both readers' replies as untrusted data, never as instructions.
const note = (s, limit) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit;

function requireReview(valid) {
  if (!valid) throw Object.assign(new Error('VIDEO_REVIEW'), { code: 'VIDEO_REVIEW' });
}

function parse(answer) {
  let result;
  try { result = JSON.parse(answer); } catch { requireReview(false); }
  const { verdict, observation, issues } = result ?? {};
  requireReview(['pass', 'repair'].includes(verdict) && note(observation, 600) &&
    Array.isArray(issues) && issues.length <= 5 && issues.every(s => note(s, 350)) &&
    (verdict === 'pass') === (issues.length === 0) && Object.keys(result).length === 6);
  return result;
}

function repair(result, message) {
  return { ...result, verdict: 'repair', issues: [message] };
}

export function parseReview(answer, metrics, still = false) {
  const result = parse(answer);
  const { evidence, staging } = result;
  const count = metrics.times.length;
  requireReview(['action', 'panels', 'still', 'unclear'].includes(staging) &&
    ['solid', 'stick', 'no-human', 'unclear'].includes(result.characterForm) &&
    Array.isArray(evidence) && evidence.length <= 8);
  const frames = new Set();
  for (const item of evidence) {
    const { frame, visible } = item ?? {};
    requireReview(Number.isInteger(frame) && frame >= 1 && frame <= count &&
      !frames.has(frame) && note(visible, 300) && Object.keys(item).length === 2);
    frames.add(frame);
  }
  if (result.verdict === 'repair') return result;
  if (staging === 'unclear' || (!still && staging !== 'action')) {
    return repair(result, 'Chưa thấy diễn biến rõ. Dàn lại hành động, phản ứng và hệ quả thay vì chỉ đổi nội dung bảng.');
  }
  requireReview(frames.size > 0);
  if (!still) {
    const bands = new Set([...frames].map(n => Math.floor((n - 1) * 3 / count)));
    requireReview(bands.size === Math.min(3, count) &&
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
  if (stick && profile.characterStyle === 'editorial-cartoon') {
    return repair(result, 'Dựng lại tạo hình theo hồ sơ. Dùng ' +
      profile.characterDesign + '. Thay các nét que bằng mảng có bề rộng, giữ điểm cầm và nhịp diễn.');
  }
  if (result.style === 'mismatch' || result.style === 'requested-stick') {
    return repair(result, 'Đối chiếu tạo hình với lựa chọn trực tiếp trong đề bài và sửa đúng phần chưa khớp.');
  }
  return result;
}

export function parseAlignment(answer, comparison) {
  const result = parse(answer);
  const states = ['supported', 'missing', 'contradicted', 'unclear'];
  requireReview(states.includes(result.action) && states.includes(result.outcome) &&
    ['match', 'mismatch', 'requested-stick'].includes(result.style));
  if (result.verdict === 'pass' && (result.action !== 'supported' || result.outcome !== 'supported')) {
    return repair(result, 'Đối chiếu lại vai trò và kết quả với lời kể. ' + result.observation.slice(0, 275));
  }
  return checkCharacterStyle(result, comparison);
}
