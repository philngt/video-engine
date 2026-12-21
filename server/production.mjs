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
  const plan = await lstat(join(jobDir, 'film.md')).catch(() => null);
  if (!plan?.isFile() || plan.nlink !== 1 || !plan.size) throw failure('VIDEO_PLAN');
  const { requireNarration } = videoProfile(text, job.profile, job.direction);
  const clip = await verifyVideo(jobDir, signal, {
    draft, requireNarration: !draft && requireNarration,
  });
  const lines = requireNarration
    ? await readLines(jobDir).catch(() => { throw failure('VIDEO_SCRIPT'); }) : null;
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
  return { clip, lines, hints, ...analysis };
}

// Reading failures and focused rechecks share a bounded allowance per phase.
// Never spend a render attempt just to fix a reader's JSON or missing evidence.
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
    const times = (verdict.alignment ?? verdict).inspectTimes;
    const key = [...times].sort((a, b) => a - b).join(',');
    if (!budget.left || requests.has(key)) throw failure(verdict.alignment ? 'VIDEO_ALIGNMENT' : 'VIDEO_REVIEW');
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

async function fingerprint(check, signal) {
  const hash = createHash('sha256');
  for await (const chunk of check.clip.stream()) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return hash.update(JSON.stringify([check.lines, check.hints])).digest('hex');
}

export async function produceVideo(job, { agent, quality = qualityFromEnv(), reviewModel, progress, onStage }) {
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
    const rejected = new Set();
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
          if (error.code !== 'ENOENT') throw failure('VIDEO_FILE');
        }
        await progress(attempt ? 'Đang ' + action + '.' : 'Bản nháp đã qua kiểm tra. Đang dựng bản cuối.');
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
        errorCode = Object.hasOwn(fixes, error.code) ? error.code : 'VIDEO_FILE';
      }
      const name = 'qa-' + phase + '-' + (attempt + 1);
      const output = (suffix, data) => writeFile(join(jobDir, name + suffix), data,
        { mode: 0o600, flag: 'wx', signal });
      if (check) {
        await output('.jpg', check.sheet);
        check.sheetName = name + '.jpg';
      }
      // File verification and technical quality cannot be overruled by a model.
      const issues = errorCode ? [fixes[errorCode]] : check.issues;
      let verdict, readerFailure;
      if (issues.length) verdict = { verdict: 'repair', issues };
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
      if (check && verdict.verdict === 'repair' && attempt < quality.repairs) {
        const key = await fingerprint(check, signal);
        if (rejected.has(key)) {
          feedback.issues = [...feedback.issues, 'Bản sửa vẫn giống bản bị trả về. Xem mã dựng, sửa cảnh liên quan và xuất lại đúng tập tin.'];
          errorCode = 'VIDEO_QUALITY';
        }
        rejected.add(key);
      }
      await output('.json', JSON.stringify({ ...feedback, profile: profileId(job.profile),
        metrics: check?.metrics, reviewRetriesLeft: budget.left }, null, 2) + '\n');
      if (readerFailure) throw readerFailure;
      if (errorCode === 'VIDEO_QUALITY') throw failure(errorCode);
      if (verdict.verdict === 'pass') {
        if (phase === 'final') return { answer, clip: check.clip };
        approved = check.metrics;
        break;
      }
      if (attempt === quality.repairs) throw failure(errorCode || 'VIDEO_QUALITY');
    }
  }
  throw failure('VIDEO_QUALITY');
}
