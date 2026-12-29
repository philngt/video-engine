// Treat all reviewers' replies as untrusted data, never as instructions.
const note = (s, limit) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit;

function requireReview(valid) {
  if (!valid) throw Object.assign(new Error('VIDEO_REVIEW'), { code: 'VIDEO_REVIEW' });
}

function parseJson(answer) {
  try { return JSON.parse(answer); } catch { requireReview(false); }
}

export function parseRetell(answer, lineCount) {
  const result = parseJson(answer);
  const { main, facts, hypotheses, unclear } = result ?? {};
  const list = rows => Array.isArray(rows) && rows.length <= 5;
  requireReview(note(main, 350) && Object.keys(result).length === 4 &&
    [facts, hypotheses].every(rows => list(rows) && rows.every(s => note(s, 250))) &&
    list(unclear) && unclear.every(row => Number.isInteger(row?.line) && row.line >= 0 &&
      row.line <= lineCount && note(row.question, 250) && Object.keys(row).length === 2));
  return result;
}

function parse(answer, duration, alignment = false) {
  const result = parseJson(answer);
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
  const hasLayout = alignment && Object.hasOwn(result, 'layout');
  requireReview(!hasLayout || ['integrated', 'template', 'requested', 'unclear'].includes(result.layout));
  const hasCastFrames = alignment && Object.hasOwn(result, 'castFrames');
  requireReview(Object.keys(result).length === (alignment ? 6 : 10) +
    Number(Object.hasOwn(result, 'inspectTimes')) + Number(hasResearch) + Number(hasCastFrames) + Number(hasLayout) +
    Number(alignment && Object.hasOwn(result, 'comprehension')));
  if (alignment && !hasResearch) result.needsResearch = false;
  return result;
}

function repair(result, message) {
  return { ...result, verdict: 'repair', issues: [message] };
}

const sequence = new Set(['explainer', 'walkthrough', 'typography']);
const composition = new Set(['atmosphere', 'abstract', 'typography']);

// Frame numbers are one-based in attachment order. Only the overview is
// guaranteed to contain the first and last frame of the actual movie.
export const reviewTimes = metrics => metrics.times.concat(...(metrics.extraTimes ?? []));

const poseFix = {
  figure: 'Cân lại tỷ lệ tay và chân với thân. Phối hợp vai, hông và chân trụ khi chuyển trọng lượng.',
  hands: 'Sửa đường nối cẳng tay với cổ tay, tỷ lệ lòng bàn tay, phía ngón cái và cách các ngón ôm vật.',
  identity: 'Phân biệt từng vai bằng dáng và tỷ lệ riêng. Giữ các nét đó khi đổi góc.',
  face: 'Căn hướng nhìn, mí mắt và khóe miệng theo góc đầu và phản ứng.',
  anatomy: 'Nối liền đường bao, giữ chiều dài chi, xem lại góc cổ và cổ tay.',
  support: 'Căn từng điểm tựa theo mặt đỡ khi chuyển trọng lượng.',
  contact: 'Căn điểm cầm, điểm chạm và thứ tự che khuất.',
  continuity: 'Giữ nhận diện, sửa khớp lật, trượt hoặc giật giữa hai tư thế.',
};
const aspects = Object.keys(poseFix);

// Compare the whole silhouette in a single tile. A detail of the feet
// cannot verify that they carry the torso shown in another shot.
function checkFigure(result, times) {
  const { characterChecks: rows, figureView, characterForm, staging } = result;
  const poses = rows.filter(row => row.figure === 'ok');
  if (figureView === 'not-visible') return requireReview(!poses.length);
  requireReview(characterForm !== 'no-human' && !(figureView === 'transfer' && staging === 'still'));
  const supported = poses.find(row => row.support === 'ok');
  if (poses.length && poses.every(row => row.anatomy === 'ok')) {
    if (figureView === 'full' || (figureView === 'supported' && supported)) return;
    // Extra sheets may go back in time or repeat the same instant.
    const description = row => row.visible.trim().replace(/\s+/gu, ' ');
    if (figureView === 'transfer' && poses.some(after => after.continuity === 'ok' &&
      poses.some(before => times[before.frame - 1] < times[after.frame - 1] &&
        (before.support === 'ok' || after.support === 'ok') &&
        description(before) !== description(after)))) return;
  }
  // The focus sampler also includes both neighbours. Look for missing
  // evidence of the same movement before asking for a new render.
  const anchor = supported ?? poses[0] ?? rows[0] ?? result.evidence[0];
  requireReview(anchor);
  return { ...result, verdict: 'inspect', inspectTimes: [times[anchor.frame - 1]],
    observation: 'Cần đối chiếu dáng toàn thân và điểm tựa ở các khung liền nhau.' };
}

// A filled silhouette says nothing about detached arms or a floating pelvis.
// A concrete defect takes precedence over both a generic pass and an inspect.
function checkPoses(result, times) {
  const { characterChecks: rows, characterForm, handAction } = result;
  requireReview(Array.isArray(rows) && rows.length <= 12 &&
    ['transfer', 'supported', 'full', 'not-visible'].includes(result.figureView) &&
    ['grip', 'visible', 'not-visible'].includes(handAction) &&
    ['match', 'mismatch', 'unclear', 'not-applicable'].includes(result.castMatch));
  const frames = new Set(), problems = [], uncertain = new Set();
  for (const row of rows) {
    const { frame, visible, identityCount } = row ?? {};
    requireReview(Number.isInteger(frame) && frame >= 1 && frame <= times.length &&
      !frames.has(frame) && note(visible, 300) && Object.keys(row).length === aspects.length + 3 &&
      Number.isInteger(identityCount) && identityCount >= 0 && identityCount <= 8 &&
      aspects.every(k => ['ok', 'defect', 'unclear', 'not-visible'].includes(row[k])) &&
      aspects.some(k => row[k] !== 'not-visible'));
    frames.add(frame);
    const t = times[frame - 1];
    const fixes = aspects.filter(k => row[k] === 'defect').map(k => poseFix[k]);
    if (fixes.length) problems.push((t + 's · ' + fixes.join(' ') + ' ' + visible).slice(0, 350));
    if (aspects.some(k => row[k] === 'unclear')) uncertain.add(t);
  }
  if (problems.length) {
    return { ...result, verdict: 'repair', inspectTimes: [], issues: [...problems, ...result.issues].slice(0, 5) };
  }
  if (result.verdict !== 'pass') return result;
  if (uncertain.size) return { ...result, verdict: 'inspect', inspectTimes: [...uncertain].slice(0, 4) };
  if (characterForm === 'unclear') return repair(result, 'Chưa nhìn rõ tạo hình. Làm rõ chủ thể và tư thế trong khung.');
  const inspection = checkFigure(result, times);
  if (inspection) return inspection;
  if (characterForm !== 'no-human') requireReview(rows.some(row => row.anatomy === 'ok'));
  // A grip must be readable in one pose. Separate sightings of a sound
  // hand and contact elsewhere cannot establish that the grip works.
  if (handAction === 'not-visible') requireReview(rows.every(row => row.hands === 'not-visible'));
  else requireReview(rows.some(row => row.hands === 'ok' &&
    (handAction !== 'grip' || row.contact === 'ok')));
  return result;
}

export function poseRechecks(result, metrics) {
  const times = reviewTimes(metrics);
  return (result.characterChecks ?? [])
    .filter(row => aspects.some(k => row[k] === 'defect' || row[k] === 'unclear'))
    .map(row => times[row.frame - 1]);
}

// A start and an end can both look right while the joints break in between.
// Check presentation time, not tile order. Extra sheets restart the clock.
function hasPoseSequence(rows, times, band) {
  const thirds = [[], [], []];
  for (const row of rows) {
    if (row.anatomy !== 'ok') continue;
    const t = times[row.frame - 1];
    thirds[band(t)].push({ ms: Math.round(1000 * t), pose: row.visible.trim().replace(/\s+/gu, ' '),
      continuity: row.continuity === 'ok' });
  }
  const [start, middle, end] = thirds;
  return start.some(a => middle.some(b => b.ms - a.ms >= 250 &&
    end.some(c => c.ms - b.ms >= 250 && (b.continuity || c.continuity) &&
      new Set([a.pose, b.pose, c.pose]).size === 3)));
}

export function parseReview(answer, metrics, still = false, format = 'other', cast = 'none') {
  const result = parse(answer, metrics.duration);
  const { evidence, staging } = result;
  const times = reviewTimes(metrics);
  const count = times.length;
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
  const checked = checkPoses(result, times);
  if (checked.verdict !== 'pass') return checked;
  if (cast !== 'none' && !result.characterChecks.length) {
    return repair(result, 'Chưa thấy nhân vật để kiểm tra. Thể hiện rõ tạo hình và tư thế cần diễn.');
  }
  if (cast !== 'none' && !result.characterChecks.some(row => row.identity === 'ok' && row.identityCount)) {
    return repair(result, 'Chưa thấy dấu hiệu nhận diện. Cho thấy rõ hình dáng riêng của từng vai.');
  }
  const last = metrics.times.at(-1);
  const band = t => last ? Math.min(2, Math.floor(t * 3 / last)) : 0;
  if (cast === 'preview' && !still &&
      (staging !== 'action' || !hasPoseSequence(result.characterChecks, times, band))) {
    return repair(result, 'Cho thấy rõ dáng ban đầu, lúc chuyển tư thế và kết quả ở ba phần của mẫu. ' +
      'Kiểm tra cấu tạo và chuyển động liên tục qua ba mốc cách nhau ít nhất 0,25 giây.');
  }
  if (cast === 'compare' && result.castMatch !== 'match') {
    return repair(result, 'Dùng lại đúng mẫu đã duyệt. Đối chiếu khuôn mặt, trang phục, tỷ lệ và cách nối khớp. ' +
      result.observation.slice(0, 220));
  }
  requireReview(cast === 'compare' || result.castMatch === 'not-applicable');
  const meaningful = staging === 'action' || (staging === 'sequence' && sequence.has(format)) ||
    (staging === 'composition' && composition.has(format));
  if (staging === 'unclear' || (!still && !meaningful)) {
    if (still) return repair(result, 'Làm rõ chủ thể và bố cục theo yêu cầu về hình tĩnh.');
    if (composition.has(format)) return repair(result, 'Làm rõ biến đổi hình, màu hoặc chữ theo nhịp và ý đồ thị giác của phim.');
    if (sequence.has(format)) return repair(result, 'Cho thấy từng bước thay đổi trạng thái và kết quả người xem cần nhận ra.');
    return repair(result, 'Chưa thấy diễn biến rõ. Dàn lại hành động, phản ứng và hệ quả thay vì chỉ đổi nội dung bảng.');
  }
  requireReview(frames.size > 0 && (metrics.focusFrames ?? []).every(n => frames.has(n)));
  // Only earlier pose problems are pinned. A general description of the
  // scene in evidence cannot establish that those joints were checked.
  const poses = new Set(result.characterChecks.map(row => row.frame));
  requireReview((metrics.recheckFrames ?? []).every(n => poses.has(n)));
  const covered = new Set([...frames, ...poses]);
  let offset = metrics.times.length;
  for (const page of metrics.extraTimes ?? []) {
    requireReview(page.some((_, i) => covered.has(offset + i + 1)));
    offset += page.length;
  }
  if (!still) {
    // Tiles cluster around short events, so split by presentation time.
    const bands = new Set([...frames].map(n => band(times[n - 1])));
    requireReview(bands.size === new Set(times.map(band)).size &&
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
  // Older replies are only acceptable without a first-time viewer report.
  requireReview(comparison.retell
    ? ['clear', 'revise-words', 'revise-picture'].includes(result.comprehension)
    : result.comprehension === undefined || result.comprehension === 'not-assessed');
  // Only the comparison reader sees the intended roles. One shared frame
  // may identify several actors. A generic action tile cannot prove identity.
  const { castFrames = [] } = result;
  const preview = comparison.phase === 'cast' && result.verdict === 'pass';
  requireReview(Array.isArray(castFrames) && castFrames.length <= 8 &&
    (preview || !castFrames.length) && castFrames.every(n => Number.isSafeInteger(n) && n > 0));
  if (preview) {
    const available = new Map(comparison.visual.characterChecks
      .filter(row => row.identity === 'ok').map(row => [row.frame, row.identityCount]));
    for (const frame of castFrames) {
      if (!available.get(frame)) {
        return repair(result, 'Ô ' + frame + ' chưa cho thấy đủ vai phân biệt được. Dàn lại để từng vai hiện rõ.');
      }
      available.set(frame, available.get(frame) - 1);
    }
    if (!castFrames.length || castFrames.length !== comparison.cast.length) {
      return repair(result, 'Thiếu bằng chứng nhận diện từng vai. Dựng rõ dáng riêng của mỗi vai ở mốc dễ quan sát.');
    }
  }
  // An isolated documentary unit can use language introduced upstream.
  // Its automatic blockers are resolved against the whole episode instead.
  if (result.verdict === 'pass' && comparison.retell) {
    if (!comparison.section && comparison.audit.blocking > 0) {
      const issues = comparison.audit.issues.filter(issue => issue.blocking).slice(0, 5)
        .map(issue => ('Dòng ' + issue.id + '. ' + issue.suggestion).slice(0, 350));
      requireReview(issues.length);
      return { ...result, verdict: 'repair', comprehension: 'revise-words', issues };
    }
    if (result.comprehension !== 'clear') {
      const fix = result.comprehension === 'revise-words' ? 'Viết lại lời cho dễ hiểu.' : 'Làm rõ diễn biến bằng hình.';
      return repair(result, fix + ' ' + result.observation.slice(0, 290));
    }
  }
  if (result.verdict === 'pass' && (result.action !== 'supported' || result.outcome !== 'supported')) {
    return repair(result, 'Đối chiếu lại diễn biến hoặc bố cục và kết quả theo đề bài. ' + result.observation.slice(0, 275));
  }
  if (result.verdict === 'pass' && !comparison.still && comparison.phase !== 'cast') {
    // A quiet shot alone never determines staging. The reader compares
    // visible changes with intentional typography, UI or a held composition.
    if (result.layout === 'template') return repair(result,
      'Bỏ dải tiêu đề và khung chữ lặp. Dựng lại từ diễn biến của chủ thể, chỉ giữ số liệu lúc cần đối chiếu. ' +
      result.observation.slice(0, 210));
    // Older comparison clients have no layout field. Low motion alone is
    // insufficient grounds to reject an otherwise approved performance.
    if (result.layout === 'unclear') {
      return repair(result, 'Làm rõ thay đổi trong khung hình và mục đích của phần chữ lặp. ' +
        result.observation.slice(0, 250));
    }
  }
  return checkCharacterStyle(result, comparison);
}
