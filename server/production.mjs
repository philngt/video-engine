import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readLines, verifyVideo } from './artifact.mjs';
import { castFingerprint } from './cast.mjs';
import { allowStill, profileId, qualityFromEnv, videoProfile } from './profile.mjs';
import { checkCharacterStyle, parseAlignment, parseRetell, parseReview, poseRechecks, reviewTimes } from './review.mjs';
import { stageModelTools } from './model-tools.mjs';
import { resolveScenes } from './scene-plan.mjs';
import { auditComprehension } from './strategy/comprehension.mjs';
import { stageThree } from './three.mjs';
import { verifySpeech } from './voice.mjs';
import { analyzeVideo } from './visual.mjs';

const unavailable = new Set(['IMAGE_UNSUPPORTED', 'VOICE_UNAVAILABLE', 'VOICE_UNSUPPORTED']);

function failure(code) {
  return Object.assign(new Error(code), { code });
}

// Only a rejected render can request another direction. Pass the next
// planner a compact summary, never a raw QA report or a renderer path.
export class ReplanRequired extends Error {
  constructor(phase, code, issues, fingerprint, needsResearch = false) {
    super(code);
    this.name = 'ReplanRequired';
    this.code = code;
    this.failure = { phase, code, issues: issues.slice(0, 5).map(issue => issue
      .replace(/\S*[/\\]\S*/gu, '[…]').replace(/\s+/gu, ' ').trim().slice(0, 350)) };
    if (fingerprint) this.failure.fingerprint = fingerprint;
    if (needsResearch) this.failure.needsResearch = true;
  }
}

const fixes = {
  VIDEO_TOO_LARGE: 'Nén lại MP4 dưới 50 MB, giữ khổ hình và tốc độ khung yêu cầu.',
  VIDEO_NARRATION: 'Kiểm tra narration.wav và độ khớp của lời với luồng âm thanh đầu tiên.',
  VIDEO_FILE: 'Xuất lại đúng MP4 H.264 của lượt này. Kiểm tra giải mã toàn bộ bằng FFmpeg.',
  VIDEO_SCRIPT: 'Cần lines.txt UTF-8, tối đa 32 KiB, chỉ chứa lời đọc thực tế mỗi câu một dòng.',
  VIDEO_SPEECH: 'Thu lại các câu bằng VieNeu theo preset và ngôn ngữ đã chọn. Giữ số gốc trong lines.txt. Kiểm tra voice/NN.spoken.txt và NN.voice.',
  VIDEO_PLAN: 'Cần film.md ghi cách dựng lại, diễn biến, mốc thời gian và kiểm tra cảnh khó.',
  VIDEO_CAST: 'Thiếu mô hình nhân vật hoặc mô hình đã thay đổi. Tạo ở lượt cast, giữ nguyên tệp cast đã duyệt khi dựng phim.',
};

// Optional, numeric-only hints supplement independent sampling. Never follow
// a renderer-selected path, read arbitrary text into review, or wait on a FIFO.
async function readTimes(jobDir, cast) {
  const path = join(jobDir, cast ? 'cast-times.json' : 'review-times.json');
  let file;
  try {
    if (!(await lstat(path)).isFile()) return [];
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 4096) return [];
    const bytes = Buffer.alloc(stat.size + 1);
    if ((await file.read(bytes)).bytesRead !== stat.size) return [];
    const list = JSON.parse(bytes.toString('utf8', 0, stat.size));
    return Array.isArray(list) && list.length <= 12 && list.every(t => Number.isFinite(t) && t >= 0)
      ? list : [];
  } catch {
    return [];
  } finally {
    await file?.close();
  }
}

async function inspect(job, phase, quality, still, approved, model, recheck) {
  const { jobDir, text, signal } = job;
  const cast = phase === 'cast';
  const draft = phase !== 'final';
  let modelHash;
  if (cast || model) {
    modelHash = await castFingerprint(jobDir, signal).catch(() => { throw failure('VIDEO_CAST'); });
    if (model && model.hash !== modelHash) throw failure('VIDEO_CAST');
  }
  const plan = await lstat(join(jobDir, 'film.md')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!plan?.isFile() || plan.nlink !== 1 || !plan.size) throw failure('VIDEO_PLAN');
  const { requireNarration } = videoProfile(text, job.profile, job.direction);
  const clip = await verifyVideo(jobDir, signal, {
    draft, cast, requireNarration: !draft && requireNarration,
  });
  const lines = !cast && requireNarration
    ? await readLines(jobDir).catch(error => {
      if (error.code && !['ENOENT', 'ERR_ENCODING_INVALID_ENCODED_DATA'].includes(error.code)) throw error;
      throw failure('VIDEO_SCRIPT');
    }) : null;
  const spoken = !draft && lines ? await verifySpeech(job, lines).catch(() => {
    signal.throwIfAborted();
    throw failure('VIDEO_SPEECH');
  }) : undefined;
  const hints = await readTimes(jobDir, cast);
  const analysis = await analyzeVideo(clip, signal, { ...quality, draft, cast, allowStill: still, hints, recheck });
  const limit = job.strategy?.groups.production.maxSeconds;
  if (!cast && limit && analysis.metrics.duration > limit + 1e-6) {
    analysis.issues.push('Rút gọn phim để thời lượng thực không vượt quá ' + limit + ' giây.');
  }
  if (cast && (analysis.metrics.duration < 2 || analysis.metrics.duration > 30)) {
    analysis.issues.push('Xuất riêng cast.mp4 dài từ 2 đến 30 giây để kiểm tra các tư thế.');
  }
  if (approved) {
    const { width, height, duration } = analysis.metrics;
    if (Math.abs((width / height) / (approved.width / approved.height) - 1) > 0.02) {
      analysis.issues.push('Khôi phục tỷ lệ khung hình của bản nháp đã duyệt.');
    }
    if (Math.abs(duration - approved.duration) > Math.max(0.35, approved.duration * 0.03)) {
      analysis.issues.push('Đối chiếu thời lượng với bản nháp đã duyệt (' + approved.duration + ' giây).');
    }
  }
  return { clip, lines, spoken, modelHash, castSheet: model?.sheet, ...analysis };
}

// Reading failures and focused rechecks share a bounded allowance per phase.
// A broken reader is different from a valid verdict that the scene remains unclear.
async function review(agent, job, model, phase, still, check, budget, stage, saveFocus) {
  const { bin, signal, runtime, direction } = job;
  const format = direction?.format || 'other';
  const common = { bin, phase, signal, allowStill: still, runtime, effort: direction?.effort || 'default', format };
  async function read(call, parse, code) {
    let retryHint;
    while (true) {
      signal.throwIfAborted();
      try {
        const context = call.mode === 'retell' ? { bin, signal, runtime } : common;
        const answer = await agent({ ...context, ...call, retryHint });
        signal.throwIfAborted();
        return parse(answer);
      } catch {
        signal.throwIfAborted();
        if (!budget.left) throw failure(code);
        budget.left--;
        retryHint = 'Lượt trước chưa trả được kết quả hợp lệ. Kiểm tra lại dữ liệu, giới hạn độ dài, các mốc bắt buộc và schema. Không đoán nếu thiếu bằng chứng.';
      }
    }
  }
  // Nothing from the script, profile, source material, earlier reviews or
  // unrelated conversation enters the blind session.
  async function evaluate() {
    const { sheet, extraSheets, castSheet, metrics, lines } = check;
    const cast = phase === 'cast' ? 'preview' : castSheet ? 'compare' : 'none';
    const visual = await read({ model, mode: 'review', sheet, extraSheets, castSheet, metrics },
      answer => parseReview(answer, metrics, still, format, cast), 'VIDEO_REVIEW');
    if (visual.verdict !== 'pass') return visual;
    const comparison = {
      phase, request: job.text, lines, spoken:check.spoken, visual, profile: videoProfile(job.text, job.profile, direction).visual,
      times: reviewTimes(metrics), duration: metrics.duration, layoutWindow: metrics.layoutWindow,
      still, slideshowRisk:metrics.slideshowRisk,
      cast: direction?.cast,
      focusTimes: metrics.focusTimes, format, brief: direction?.brief,
      storyText: job.storyText, sources: job.sources, referenceSummary: job.referenceSummary,
      previousBrief: job.previousBrief, strategy:job.strategy, sceneStrategies:job.sceneStrategies,
    };
    if (cast === 'none' && !lines && ![job.text, comparison.brief, job.previousBrief, job.storyText, job.sources, job.referenceSummary]
      .some(t => typeof t === 'string' && t.trim())) {
      return checkCharacterStyle(visual, comparison);
    }
    const audience = job.strategy?.groups.audience;
    let listening;
    if (phase === 'final' && lines && audience?.comprehension !== 'off') {
      stage('kiểm tra cách hiểu');
      // Keep author intent, other reviewers' judgments and lexical flags out
      // of the listener's session. TTS input and visible evidence only.
      const narration = (check.spoken ?? lines).split(/\r?\n/);
      const visible = visual.evidence.map(({ frame, visible }) => ({ at: comparison.times[frame - 1], visible }))
        .sort((a, b) => a.at - b.at);
      const retell = await read({ mode: 'retell', model, level: audience?.level ?? 'general', narration, visible },
        answer => parseRetell(answer, narration.length), 'VIDEO_REVIEW');
      // Count figures in the original script, before TTS spells them out.
      const rows = lines.split(/\r?\n/).map((text, i) => ({ id: String(i + 1), text, field: 'narration' }));
      const language = job.narrationLanguage === 'auto' ? undefined : job.narrationLanguage;
      // A documentary's strict limits apply to the assembled narrative, where
      // an earlier line may already have introduced an unfamiliar term.
      const policy = job.section ? { ...audience, comprehension: 'review' } : audience;
      const { status, blocking, total, issues } = auditComprehension(rows, { audience: policy, language });
      const audit = { status, blocking, total, issues: issues.sort((a, b) => b.blocking - a.blocking).slice(0, 20) };
      listening = { retell, audit, section: job.section === true };
      Object.assign(comparison, listening);
    }
    stage(phase === 'cast' ? 'đối chiếu tạo hình' : 'đối chiếu nội dung');
    const alignment = await read({ mode: 'alignment', model: job.model, comparison },
      answer => parseAlignment(answer, comparison), 'VIDEO_ALIGNMENT');
    if (phase === 'cast') alignment.needsResearch = false;
    return { ...visual, ...listening, alignment, verdict: alignment.verdict, issues: alignment.issues };
  }

  const requests = new Set();
  while (true) {
    const verdict = await evaluate();
    if (verdict.verdict !== 'inspect') return verdict;
    const reader = verdict.alignment ?? verdict;
    const times = reader.inspectTimes;
    const key = [...times].sort((a, b) => a - b).join(',');
    if (!budget.left || requests.has(key)) {
      // A valid request for more evidence can be addressed by restaging
      // the scene. A broken reader or a failed extraction cannot.
      const issue = 'Chưa đủ bằng chứng tại ' + times.map(t => t + 's').join(', ') +
        '. Dàn lại cảnh để thấy rõ diễn biến và kết quả. ' + reader.observation.slice(0, 200);
      return { ...verdict, verdict: 'repair', issues: [issue] };
    }
    requests.add(key);
    budget.left--;
    stage('xem lại mốc hình');
    try {
      const { sheet, metrics } = await check.focus(times);
      signal.throwIfAborted();
      check.sheet = sheet;
      check.metrics = metrics;
      check.sheetName = await saveFocus(requests.size, sheet);
    } catch {
      signal.throwIfAborted();
      throw failure('VIDEO_REVIEW');
    }
    stage('duyệt hình');
  }
}

async function fingerprint(clip, signal) {
  const hash = createHash('sha256');
  for await (const chunk of clip.stream()) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return hash.digest('hex');
}

// Stage trusted tools once per fresh workspace, before selection. The
// selected direction and copied project files can never turn them on.
export async function prepareRenderers(jobDir) {
  const three = await stageThree(jobDir).catch(() => {
    console.warn('Không chuẩn bị được Three.js. Kiểm tra npm run setup:three.');
    return false;
  });
  const models = await stageModelTools(jobDir).catch(() => {
    console.warn('Không chuẩn bị được bộ tạo hình. Kiểm tra npm run setup:models.');
    return { forma: false, bonedry: false, blender: false };
  });
  return { ...models, three };
}

export async function produceVideo(job, { agent, quality = qualityFromEnv(), reviewModel, onStage }) {
  const { jobDir, signal } = job;
  const still = allowStill(job.text, job.direction);
  function stage(label) {
    signal.throwIfAborted();
    onStage?.(label);
    signal.throwIfAborted();
  }
  stage('chuẩn bị công cụ');
  const renderers = job.renderers ?? await prepareRenderers(jobDir);
  const scenePlan = resolveScenes(job.direction?.scenes, renderers);
  let approved, feedback, model;
  const phases = job.direction?.cast?.length ? ['cast', 'draft', 'final'] : ['draft', 'final'];
  let recheck = [];
  for (const phase of phases) {
    const cast = phase === 'cast';
    const budget = { left: quality.repairs };
    const rejected = new Map();
    for (const prior of job.recovery?.failures ?? []) {
      if (prior.phase === phase && prior.fingerprint) rejected.set(prior.fingerprint, prior);
    }
    const version = cast ? 'mẫu nhân vật' : phase === 'draft' ? 'bản nháp' : 'bản cuối';
    for (let attempt = 0; attempt <= quality.repairs; attempt++) {
      const action = attempt ? 'sửa ' + version + ' lần ' + attempt : 'dựng ' + version;
      stage(action);
      const resume = phase !== phases[0] || attempt > 0;
      if (resume) {
        // An earlier attempt (including a premature final) must never count as this render.
        const old = join(jobDir, phase + '.mp4');
        try {
          if (attempt && (await lstat(old)).isFile()) {
            const previous = 'previous-' + phase + '.mp4';
            await rename(old, join(jobDir, previous));
            feedback = { ...feedback, previous };
          } else await unlink(old);
        } catch (error) {
          if (error.code === 'EISDIR' || error.code === 'ENOTDIR') {
            throw new ReplanRequired(phase, 'VIDEO_FILE', [fixes.VIDEO_FILE]);
          }
          if (error.code !== 'ENOENT') throw error;
        }
      }
      signal.throwIfAborted();
      const answer = await agent({ ...job, phase, quality, resume, three: renderers.three, renderers, scenePlan,
        allowStill: still, feedback,
        effort: job.direction?.effort || 'default' });
      signal.throwIfAborted();
      if (unavailable.has(answer)) return { answer };

      stage('kiểm tra kỹ thuật ' + version);
      let check, errorCode;
      try {
        check = await inspect(job, phase, quality, still, approved, model, recheck);
      } catch (error) {
        signal.throwIfAborted();
        if (error.code && !Object.hasOwn(fixes, error.code)) throw error;
        errorCode = error.code || 'VIDEO_FILE';
      }
      const name = 'qa-' + phase + '-' + (attempt + 1);
      const output = (suffix, data) => writeFile(join(jobDir, name + suffix), data,
        { mode: 0o600, flag: 'wx', signal });
      if (check) {
        await output('.jpg', check.sheet);
        check.sheetName = name + '.jpg';
        check.extraNames = [];
        for (const [i, sheet] of check.extraSheets.entries()) {
          const suffix = '-page-' + (i + 2) + '.jpg';
          await output(suffix, sheet);
          check.extraNames.push(name + suffix);
        }
      }
      // A repair or a fresh direction must change rejected bytes before
      // another model can judge them, even if the sampling hints changed.
      let digest = check && rejected.size ? await fingerprint(check.clip, signal) : undefined;
      const previous = rejected.get(digest);
      const issues = errorCode ? [fixes[errorCode]] : check.issues;
      let verdict, readerFailure;
      if (previous) {
        const reason = 'Bản sửa vẫn giống bản bị trả về. Đổi cách dựng và xuất lại phim.';
        verdict = { verdict: 'repair', issues: [...new Set([reason, ...(previous.issues ?? [])])] };
      } else if (issues.length) verdict = { verdict: 'repair', issues };
      else {
        stage('duyệt hình ' + version);
        try {
          verdict = await review(agent, job, reviewModel || job.model, phase, still, check, budget,
            label => stage(label + ' ' + version), async (index, sheet) => {
              const suffix = '-focus-' + index + '.jpg';
              await output(suffix, sheet);
              return name + suffix;
            });
        } catch (error) {
          signal.throwIfAborted();
          readerFailure = error;
          verdict = { verdict: 'unavailable', issues: ['Chưa đủ bằng chứng hoặc phản hồi duyệt chưa hợp lệ. Kiểm tra bảng ảnh, mốc cần xem và model duyệt.'] };
        }
      }
      feedback = { phase, ...verdict, sheet: check?.sheetName, extraSheets: check?.extraNames,
        castSheet: model?.sheetName };
      if (check && verdict.verdict === 'repair') {
        recheck = [...new Set([...poseRechecks(verdict, check.metrics), ...recheck])].slice(0, 4);
      }
      // Only the content comparison can flag a public fact for verification.
      // The director handles that decision separately from the review session.
      const needsResearch = verdict.alignment?.needsResearch === true || previous?.needsResearch === true;
      if (needsResearch) feedback.needsResearch = true;
      if (check && verdict.verdict === 'repair') {
        digest ??= await fingerprint(check.clip, signal);
        rejected.set(digest, { issues: feedback.issues, needsResearch });
      }
      await output('.json', JSON.stringify({ ...feedback, profile: profileId(job.profile), renderers, scenePlan,
        metrics: check?.metrics, modelHash: check?.modelHash, reviewRetriesLeft: budget.left }, null, 2) + '\n');
      if (readerFailure) throw readerFailure;
      if (verdict.verdict === 'pass') {
        if (phase === 'final') return { answer, clip: check.clip,
          ...(job.section ? { lines: check.lines, spoken: check.spoken, duration: check.metrics.duration, castSheet: model?.sheet } : {}) };
        if (cast) {
          // Keep approved pixels in memory, never reopen a writable QA file.
          model = { hash: check.modelHash, sheet: check.sheet, sheetName: check.sheetName };
          recheck = []; // Preview and movie have independent clocks.
        } else approved = check.metrics;
        break;
      }
      // Episode renderers must preserve the approved narration verbatim.
      const needsOutline = job.section && verdict.alignment?.comprehension === 'revise-words';
      if (needsOutline || needsResearch || previous || attempt === quality.repairs) {
        const error = new ReplanRequired(phase, errorCode || 'VIDEO_QUALITY', feedback.issues, digest, needsResearch);
        if (needsOutline) error.failure.needsOutline = true;
        throw error;
      }
    }
  }
  throw failure('VIDEO_QUALITY');
}
