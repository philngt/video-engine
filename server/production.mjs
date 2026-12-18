import { lstat, rename, unlink, writeFile } from 'node:fs/promises';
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

async function inspect(job, phase, quality, still, approved) {
  const { jobDir, text, signal } = job;
  const draft = phase === 'draft';
  const plan = await lstat(join(jobDir, 'film.md')).catch(() => null);
  if (!plan?.isFile() || plan.nlink !== 1 || !plan.size) throw failure('VIDEO_PLAN');
  const { requireNarration } = videoProfile(text, job.profile);
  const clip = await verifyVideo(jobDir, signal, {
    draft, requireNarration: !draft && requireNarration,
  });
  const lines = requireNarration
    ? await readLines(jobDir).catch(() => { throw failure('VIDEO_SCRIPT'); }) : null;
  const analysis = await analyzeVideo(clip, signal, { ...quality, draft, allowStill: still });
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

// First capture what can be seen without the answer. Only then compare it
// with the brief and spoken lines in a new, text-only renderer-model session.
async function review(agent, job, model, phase, still, { sheet, metrics, lines }, stage) {
  const { bin, signal } = job;
  const common = { bin, phase, signal, allowStill: still };
  let code = 'VIDEO_REVIEW';
  try {
    const answer = await agent({ ...common, model, mode: 'review', sheet, metrics });
    signal.throwIfAborted();
    const visual = parseReview(answer, metrics, still);
    if (visual.verdict === 'repair') return visual;
    const comparison = {
      request: job.text, lines, visual, profile: videoProfile(job.text, job.profile).visual,
      times: metrics.times, layoutWindow: metrics.layoutWindow,
    };
    if (!lines && !job.text.trim()) return checkCharacterStyle(visual, comparison);
    code = 'VIDEO_ALIGNMENT';
    stage();
    const answerText = await agent({ ...common, mode: 'alignment', model: job.model, comparison });
    signal.throwIfAborted();
    const alignment = parseAlignment(answerText, comparison);
    return { ...visual, alignment, verdict: alignment.verdict, issues: alignment.issues };
  } catch {
    signal.throwIfAborted();
    throw failure(code);
  }
}

export async function produceVideo(job, { agent, quality = qualityFromEnv(), reviewModel, progress, onStage }) {
  const { jobDir, signal } = job;
  const still = allowStill(job.text);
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
      const answer = await agent({ ...job, phase, quality, resume, three, allowStill: still, feedback });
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
      if (check) await output('.jpg', check.sheet);
      // Hard failures do not consume a model call and cannot be overruled by the reviewer.
      const issues = errorCode ? [fixes[errorCode]] : check.issues;
      if (!issues.length) stage('duyệt hình ' + version);
      const verdict = issues.length ? { verdict: 'repair', issues } :
        await review(agent, job, reviewModel || job.model, phase, still, check,
          () => stage('đối chiếu nội dung ' + version));
      feedback = { phase, ...verdict, sheet: check ? name + '.jpg' : undefined };
      await output('.json', JSON.stringify({ ...feedback, profile: profileId(job.profile), metrics: check?.metrics }, null, 2) + '\n');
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
