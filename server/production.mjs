import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readLines, verifyVideo } from './artifact.mjs';
import { allowStill, profileId, qualityFromEnv, videoProfile } from './profile.mjs';
import { checkCharacterStyle, parseAlignment, parseReview } from './review.mjs';
import { stageThree } from './three.mjs';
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
  VIDEO_PLAN: 'Cần film.md ghi cách dựng lại, diễn biến, mốc thời gian và kiểm tra cảnh khó.',
};

// Optional, numeric-only hints supplement independent sampling. Never follow
// a renderer-selected path, read arbitrary text into review, or wait on a FIFO.
async function readTimes(jobDir) {
  const path = join(jobDir, 'review-times.json');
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

async function inspect(job, phase, quality, still, approved) {
  const { jobDir, text, signal } = job;
  const draft = phase === 'draft';
  const plan = await lstat(join(jobDir, 'film.md')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!plan?.isFile() || plan.nlink !== 1 || !plan.size) throw failure('VIDEO_PLAN');
  const { requireNarration } = videoProfile(text, job.profile, job.direction);
  const clip = await verifyVideo(jobDir, signal, {
    draft, requireNarration: !draft && requireNarration,
  });
  const lines = requireNarration
    ? await readLines(jobDir).catch(error => {
      if (error.code && !['ENOENT', 'ERR_ENCODING_INVALID_ENCODED_DATA'].includes(error.code)) throw error;
      throw failure('VIDEO_SCRIPT');
    }) : null;
  const hints = await readTimes(jobDir);
  const analysis = await analyzeVideo(clip, signal, { ...quality, draft, allowStill: still, hints });
  if (approved) {
    const { width, height, duration } = analysis.metrics;
    if (Math.abs((width / height) / (approved.width / approved.height) - 1) > 0.02) {
      analysis.issues.push('Khôi phục tỷ lệ khung hình của bản nháp đã duyệt.');
    }
    if (Math.abs(duration - approved.duration) > Math.max(0.35, approved.duration * 0.03)) {
      analysis.issues.push('Đối chiếu thời lượng với bản nháp đã duyệt (' + approved.duration + ' giây).');
    }
  }
  return { clip, lines, ...analysis };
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
        const answer = await agent({ ...common, ...call, retryHint });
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
    const { sheet, metrics, lines } = check;
    const visual = await read({ model, mode: 'review', sheet, metrics },
      answer => parseReview(answer, metrics, still, format), 'VIDEO_REVIEW');
    if (visual.verdict !== 'pass') return visual;
    const comparison = {
      request: job.text, lines, visual, profile: videoProfile(job.text, job.profile, direction).visual,
      times: metrics.times, duration: metrics.duration, layoutWindow: metrics.layoutWindow,
      focusTimes: metrics.focusTimes, format, brief: direction?.brief,
      storyText: job.storyText, sources: job.sources, referenceSummary: job.referenceSummary,
      previousBrief: job.previousBrief,
    };
    if (!lines && ![job.text, comparison.brief, job.previousBrief, job.storyText, job.sources, job.referenceSummary]
      .some(t => typeof t === 'string' && t.trim())) {
      return checkCharacterStyle(visual, comparison);
    }
    stage('đối chiếu nội dung');
    const alignment = await read({ mode: 'alignment', model: job.model, comparison },
      answer => parseAlignment(answer, comparison), 'VIDEO_ALIGNMENT');
    return { ...visual, alignment, verdict: alignment.verdict, issues: alignment.issues };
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

export async function produceVideo(job, { agent, quality = qualityFromEnv(), reviewModel, onStage }) {
  const { jobDir, signal } = job;
  const still = allowStill(job.text, job.direction);
  function stage(label) {
    signal.throwIfAborted();
    onStage?.(label);
    signal.throwIfAborted();
  }
  stage('chuẩn bị công cụ');
  const three = await stageThree(jobDir).catch(() => {
    console.warn('Không chuẩn bị được Three.js. Kiểm tra npm run setup:three.');
    return false;
  });
  let approved, feedback;
  for (const phase of ['draft', 'final']) {
    const budget = { left: quality.repairs };
    const rejected = new Map();
    for (const prior of job.recovery?.failures ?? []) {
      if (prior.phase === phase && prior.fingerprint) rejected.set(prior.fingerprint, prior);
    }
    const version = phase === 'draft' ? 'bản nháp' : 'bản cuối';
    for (let attempt = 0; attempt <= quality.repairs; attempt++) {
      const action = attempt ? 'sửa ' + version + ' lần ' + attempt : 'dựng ' + version;
      stage(action);
      const resume = phase === 'final' || attempt > 0;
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
      const answer = await agent({ ...job, phase, quality, resume, three, allowStill: still, feedback,
        effort: job.direction?.effort || 'default' });
      signal.throwIfAborted();
      if (unavailable.has(answer)) return { answer };

      stage('kiểm tra kỹ thuật ' + version);
      let check, errorCode;
      try {
        check = await inspect(job, phase, quality, still, approved);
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
      feedback = { phase, ...verdict, sheet: check?.sheetName };
      // Only the content comparison can flag a public fact for verification.
      // The director handles that decision separately from the review session.
      const needsResearch = verdict.alignment?.needsResearch === true || previous?.needsResearch === true;
      if (needsResearch) feedback.needsResearch = true;
      if (check && verdict.verdict === 'repair') {
        digest ??= await fingerprint(check.clip, signal);
        rejected.set(digest, { issues: feedback.issues, needsResearch });
      }
      await output('.json', JSON.stringify({ ...feedback, profile: profileId(job.profile),
        metrics: check?.metrics, reviewRetriesLeft: budget.left }, null, 2) + '\n');
      if (readerFailure) throw readerFailure;
      if (verdict.verdict === 'pass') {
        if (phase === 'final') return { answer, clip: check.clip };
        approved = check.metrics;
        break;
      }
      if (needsResearch || previous || attempt === quality.repairs) {
        throw new ReplanRequired(phase, errorCode || 'VIDEO_QUALITY', feedback.issues, digest, needsResearch);
      }
    }
  }
  throw failure('VIDEO_QUALITY');
}
