import { prepareAssets } from './assets.mjs';
import { prepareSources } from './research.mjs';
import { fallbackDirection, parseDirection } from './profile.mjs';

// Public references, requested experts and generated art are optional inputs.
// They must never be able to grant a tool, change the model or approve a clip.
async function consult(job, agent) {
  const { bin, model, signal, direction, runtime, sources } = job;
  if (!runtime.specialists || !direction.specialists.length) return [];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(job.mode === 'story' ? 45_000 : 150_000)]);
  const tasks = [...new Set(direction.specialists)].slice(0, 3);
  const results = await Promise.allSettled(tasks.map(async assignment => {
    const answer = await agent({ mode: 'specialist', bin, model, runtime, effort: direction.effort,
      signal: deadline, text: JSON.stringify({ assignment, brief: direction.brief, format: direction.format,
        style: direction.style, sources }) });
    deadline.throwIfAborted();
    return { assignment, advice: answer.trim().slice(0, 3500) };
  }));
  signal.throwIfAborted();
  return results.map((result, index) => result.status === 'fulfilled' ? result.value :
    { assignment: tasks[index], unavailable: true });
}

// The plan is pinned to the job before starting expensive work. A new
// /retry receives the same plan, under the operator's current tool policy.
export async function direct(job, task, agent, stage, log) {
  const { bin, model, runtime, signal, hasImage, text, mode, jobDir, history } = job;
  const video = mode === 'video';
  if (!task.direction) {
    stage('lập phương án');
    const { research, imageGeneration, specialists, multiAgent, effort } = runtime;
    const options = { mode: 'profile', targetMode: mode, model, bin, jobDir, text, history, hasImage,
      profile: task.profile, storyProfile: task.storyProfile, storyText: task.storyText,
      previousDirection: task.previousDirection, previousBrief: task.previousBrief,
      capabilities: { research, imageGeneration: video && imageGeneration, specialists,
        multiAgent: video && multiAgent, effort }, runtime,
      signal: AbortSignal.any([signal, AbortSignal.timeout(video ? 120_000 : 60_000)]) };
    try {
      const answer = await agent(options);
      options.signal.throwIfAborted();
      task.direction = parseDirection(answer, options);
    } catch {
      signal.throwIfAborted();
      task.direction = fallbackDirection(options);
      task.profileFallback = true;
      log('Dùng phương án dự phòng cho #' + task.id + '.');
    }
    task.profile = task.direction.profile;
  }
  signal.throwIfAborted();
  const direction = task.direction;
  Object.assign(job, { direction, profile: task.profile, storyText: task.storyText, editId: task.editId,
    previousBrief: task.previousBrief, referenceSummary: direction.referenceSummary });
  stage('chuẩn bị tư liệu');
  if (!task.sources) {
    const material = await prepareSources(job, agent);
    signal.throwIfAborted();
    task.sources = [material, task.previousSources].filter(Boolean).join('\n\n').slice(0, 24_000);
  }
  job.sources = task.sources;
  const wantsArt = video && runtime.imageGeneration && direction.assets.length;
  const wantsAdvice = runtime.specialists && direction.specialists.length;
  if (wantsArt || wantsAdvice) stage(wantsArt ? 'chuẩn bị hình ảnh' : 'tham khảo chuyên gia');
  [job.advice, job.assets] = await Promise.all([
    consult(job, agent),
    wantsArt ? prepareAssets(job, agent) : '',
  ]);
  signal.throwIfAborted();
}
