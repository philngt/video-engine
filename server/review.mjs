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
    (verdict === 'pass') === (issues.length === 0) && Object.keys(result).length === 5);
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

export function parseAlignment(answer) {
  const result = parse(answer);
  const states = ['supported', 'missing', 'contradicted', 'unclear'];
  requireReview(states.includes(result.action) && states.includes(result.outcome));
  if (result.verdict === 'pass' && (result.action !== 'supported' || result.outcome !== 'supported')) {
    return repair(result, 'Đối chiếu lại vai trò và kết quả với lời kể. ' + result.observation.slice(0, 275));
  }
  return result;
}
