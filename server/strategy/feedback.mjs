import defaults from './defaults.json' with { type: 'json' };
import { hash } from '../documentary/media.mjs';
import { surveyFor, surveyLevels } from './survey.mjs';

// No free-form text from the history can become a production instruction.
// Experiments affect the next brief only. They cannot modify sources, safety,
// operational permissions, renderer settings or an already published video.
const trials = [
  ['hook-earlier', 'narrative', 'hook', 'openingDropPoints', 'Mức giảm đầu phim',
    'Thử mở ngay bằng tình huống chính và để câu hỏi xuất hiện qua hành động đầu tiên.'],
  ['packaging-specific', 'growth', 'packaging', 'ctrPercent', 'Tỷ lệ nhấp',
    'Thử một ảnh bìa tập trung vào chủ thể và tiêu đề nêu câu hỏi cụ thể mà tập này trả lời.'],
  ['graphics-in-context', 'visual', 'graphics', 'bodyDropPoints', 'Mức giảm sau phần mở đầu',
    'Thử nối mỗi biểu đồ với cảnh thể hiện tác động thực tế. Chỉ hiện số khi cần so sánh.'],
  ['pacing-shorter', 'narrative', 'pacing', 'averageViewPercentage', 'Tỷ lệ xem trung bình',
    'Thử rút gọn phần dẫn giữa các ý, giữ khoảng nghỉ ở dữ kiện quan trọng.'],
  ['angle-payoff', 'content', 'angle', 'averageViewPercentage', 'Tỷ lệ xem khi tỷ lệ nhấp đạt mục tiêu',
    'Thử bám sát một câu hỏi của người xem, cho thấy kết quả đầu tiên sớm rồi giải thích giới hạn.'],
  ['explain-terms', 'audience', 'knowledge', 'mainIdeaPercent', 'Tỷ lệ kể lại đúng ý chính',
    'Thử mở bằng ví dụ quen thuộc. Giải thích từ mới ở lần dùng đầu tiên. Cuối phim nhắc lại ý chính bằng một câu ngắn.'],
  ['mark-hypotheses', 'audience', 'knowledge', 'hypothesisPercent', 'Tỷ lệ nhận ra giả thuyết',
    'Nếu có ví dụ giả định, nói rõ điều đã biết rồi mở bằng “Giả sử…”. Giữ nhãn giả định cả khi cắt ngắn.'],
];
const metrics = [...new Set(trials.map(t => t[3]))];
const videoId = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(s);
const range = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const validDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const drop = metric => metric.endsWith('DropPoints');
const surveyMetric = metric => metric === 'mainIdeaPercent' || metric === 'hypothesisPercent';
const measurement = (value, metric) => range(value, metric === 'ctrPercent' || surveyMetric(metric) ? 100 : 10000);
const responseLimit = n => Number.isSafeInteger(n) && n>=1 && n<=1_000_000;
const rounded = value => Number(value.toFixed(4));
const median = values => {
  if (!values.length) return null;
  const sorted = values.slice().sort((a,b) => a-b);
  const mid = Math.floor(sorted.length / 2);
  return rounded((sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2);
};

function validTrial(test,id,metric,minEpisodes) {
  return test?.metric === metric && measurement(test.baseline,metric) && range(test.target,100) &&
    Number.isInteger(test.count) && test.count >= minEpisodes && test.count <= 100 &&
    (id !== 'angle-payoff' || range(test.minCtrPercent,100)) &&
    (!surveyMetric(metric) || (surveyLevels.includes(test.level) && responseLimit(test.minResponses)));
}

// Accept only a known intervention and the baseline which was recorded
// BEFORE the episode. Never replay old recommendation text or settings.
export function appliedTrials(snapshot) {
  const applied = snapshot?.applied;
  const proposals = snapshot?.feedback?.experiments;
  if (!Array.isArray(applied) || !Array.isArray(proposals)) return [];
  const rows = [];
  for (const [id,,,metric] of trials) {
    const test = proposals.find(p => p?.id === id);
    if (applied.includes(id) && validTrial(test,id,metric,1)) {
      rows.push({ id, metric, baseline:test.baseline, target:test.target, count:test.count,
        ...(id === 'angle-payoff' && {minCtrPercent:test.minCtrPercent}),
        ...(surveyMetric(metric) && {level:test.level,minResponses:test.minResponses}),
        multipleChanges:applied.length > 1 });
    }
  }
  return rows;
}

function observation(episode, minViews, level, minResponses) {
  const { duration, overview, ctrPercent, from, to } = episode;
  if (!videoId(episode.video) || !Number.isSafeInteger(overview?.views) || overview.views < minViews ||
      !Number.isFinite(duration) || duration <= 0 ||
      ((from != null || to != null) && (!validDay(from) || !validDay(to) || from > to))) return;
  const values = {};
  if (measurement(ctrPercent,'ctrPercent')) values.ctrPercent = ctrPercent;
  if (measurement(overview.averageViewPercentage,'averageViewPercentage')) {
    values.averageViewPercentage = overview.averageViewPercentage;
  }
  // Old reports store only thresholded dips. Missing dips are unknown,
  // never zero. New indexes use actual adjacent samples for each phase.
  if (episode.retention != null) {
    for (const key of metrics.filter(drop)) {
      if (measurement(episode.retention[key],key)) values[key] = episode.retention[key];
    }
  } else if (Array.isArray(episode.suggestions)) {
    for (const d of episode.suggestions) {
      if (!range(d?.start, duration) || !range(d.end,duration) || d.end <= d.start ||
          !range(d.dropPoints,10000)) continue;
      const key = Math.round(d.start * 1000) < 30_000 ? 'openingDropPoints' : 'bodyDropPoints';
      values[key] = Math.max(values[key] ?? 0,d.dropPoints);
    }
  }
  // Same denominators within an episode. Survey results are never inferred
  // from CTR, watch time, comments, reviewer opinions or automated scores.
  const survey = surveyLevels.includes(level) && surveyFor(episode.surveys?.[level],episode);
  const included = survey?.level===level && survey?.responses>=minResponses;
  if (included) {
    values.mainIdeaPercent = rounded(100*survey.mainIdeaCorrect/survey.responses);
    if (survey.hypothesisCorrect !== undefined) {
      values.hypothesisPercent = rounded(100*survey.hypothesisCorrect/survey.responses);
    }
  }
  if (!Object.keys(values).length) return;
  const ref = 'v-' + hash(episode.video).slice(0,12);
  return { ref, values, views:overview.views, ...(from && { from, to }),
    ...(included && {survey:{level,responses:survey.responses}}),
    trials:Array.isArray(episode.trials) ? episode.trials : [] };
}

function compare(rows,minEpisodes) {
  const comparisons = [];
  for (const {ref,values,trials:tests,survey} of rows) {
    for (const [id,,,metric] of trials) {
      const test = tests.find(t => t?.id === id);
      if (!validTrial(test,id,metric,minEpisodes) || values[metric] == null) continue;
      // A view-through rate measured with a weak or unknown click-through
      // rate is outside this trial's original cohort, even if goals changed.
      if (id === 'angle-payoff' && !(values.ctrPercent >= test.minCtrPercent)) continue;
      if (surveyMetric(metric) && (survey?.level !== test.level || survey.responses < test.minResponses)) continue;
      const {baseline,target,count} = test;
      const observed = values[metric];
      comparisons.push({ id, ref, metric, baseline, count, observed, target,
        ...(id === 'angle-payoff' && {minCtrPercent:test.minCtrPercent}),
        ...(surveyMetric(metric) && {level:survey.level,responses:survey.responses,minResponses:test.minResponses}),
        deltaPoints:rounded(observed-baseline),
        metTarget:drop(metric) ? observed < target : observed >= target,
        multipleChanges:tests.length > 1 || test.multipleChanges === true });
    }
  }
  return comparisons;
}

export function deriveFeedback(history, {channel,series,video,goals={},origins={},audience={},onEligible} = {}) {
  const {minViews,minEpisodes,targetCtrPercent,targetViewPercent,dropPoints,window,
    targetComprehensionPercent,minSurveyResponses} = {...defaults.growth,...goals};
  const level = audience.comprehension==='off' ? null : audience.level ?? defaults.audience.level;
  const targets = {ctrPercent:targetCtrPercent, averageViewPercentage:targetViewPercent,
    openingDropPoints:dropPoints,bodyDropPoints:dropPoints,
    mainIdeaPercent:targetComprehensionPercent,hypothesisPercent:targetComprehensionPercent};
  const result = {status:'disabled',sampleSize:0,metrics:{},counts:{},targets,
    references:[],comparisons:[],experiments:[],paused:[]};
  if (history == null || history.synthetic === true) return result;
  if (typeof channel !== 'string' || !channel || history.channel !== channel || !Array.isArray(history.episodes)) {
    throw Error('Invalid strategy history channel');
  }
  if (![minViews,minEpisodes,window].every(n => Number.isSafeInteger(n) && n > 0) ||
      minViews > 1_000_000_000 || minEpisodes > window || window > 100 || !Object.values(targets).every(n => range(n,100)) ||
      !dropPoints || !responseLimit(minSurveyResponses)) throw Error('Invalid strategy feedback goals');
  const rows = [], seen = new Set(), releases = new Set();
  // channelHistory orders packages newest first. Never count a copied export
  // twice, a different series, an unbound cut or the video under revision.
  for (const e of history.episodes) {
    if (!e || (e.series ?? null) !== (series ?? null) || (e.channel != null && e.channel !== channel) ||
        (video && [e.id,e.strategyVideo,e.video].includes(video)) || seen.has(e.video) ||
        e.synthetic === true || typeof e.releaseHash !== 'string' || !/^[a-f0-9]{64}$/u.test(e.releaseHash) ||
        e.releaseHash !== e.metadataHash || releases.has(e.releaseHash)) continue;
    const row = observation(e,minViews,level,minSurveyResponses);
    if (!row) continue;
    rows.push(row);
    onEligible?.(e);
    seen.add(e.video);
    releases.add(e.releaseHash);
    if (rows.length >= window) break;
  }
  result.sampleSize = rows.length;
  result.references = rows.map(({ref,views,values,from,to,survey}) =>
    ({ref,views,values,...(from && {from,to}),...(survey && {survey})}));
  result.comparisons = compare(rows,minEpisodes);
  for (const key of metrics) {
    const values = rows.map(row => row.values[key]).filter(n => n != null);
    result.counts[key] = values.length;
    result.metrics[key] = median(values);
  }
  result.status = metrics.some(key => result.counts[key] >= minEpisodes) ? 'ready' : 'insufficient';
  if (result.status !== 'ready') return result;

  // Compare like with like. For a mismatch between promise and payoff,
  // require BOTH measures on the same releases, not two unrelated medians.
  const candidates = [];
  for (const [id,group,field,metric,label,value] of trials) {
    // Locked choices must not consume a group slot ahead of another eligible field.
    const origin = origins[group + '.' + field];
    if (origin && origin !== 'default') continue;
    const cohort = rows.filter(r => r.values[metric] != null &&
      (id !== 'angle-payoff' || r.values.ctrPercent >= targetCtrPercent));
    const target = targets[metric];
    const baseline = median(cohort.map(r => r.values[metric]));
    const missed = n => drop(metric) ? n >= target : n < target;
    const count = cohort.length;
    if (cohort.filter(r => missed(r.values[metric])).length < minEpisodes || !missed(baseline)) continue;
    // Suspend recurring unsuccessful experiments. Multi-change observations
    // stay in the audit but never determine which single change to drop.
    const recent = result.comparisons.filter(c => c.id === id && !c.multipleChanges).slice(0,minEpisodes);
    if (recent.length === minEpisodes && recent.every(c => !c.metTarget &&
      (drop(metric) ? c.deltaPoints >= 0 : c.deltaPoints <= 0))) {
      result.paused.push(id);
      continue;
    }
    const reason = label + ' có trung vị ' + baseline + (drop(metric) ? ' điểm phần trăm' : '%') +
      ' trên ' + count + ' tập. Mục tiêu ' + (drop(metric) ? 'dưới ' + target + ' điểm phần trăm.' :
        'từ ' + target + '% trở lên.');
    const score = count * Math.abs(baseline-target) / Math.max(target,1);
    candidates.push({score, proposal:{id,group,field,value,reason,metric,baseline,target,count,
      ...(id === 'angle-payoff' && {minCtrPercent:targetCtrPercent}),
      ...(surveyMetric(metric) && {level,minResponses:minSurveyResponses})}});
  }
  const chosen = new Set();
  for (const {proposal} of candidates.sort((a,b) => b.score-a.score)) {
    if (chosen.has(proposal.group)) continue;
    result.experiments.push(proposal);
    chosen.add(proposal.group);
  }
  return result;
}
