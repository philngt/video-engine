import { bindStrategy, jobBrief } from './strategy/job.mjs';
import { resolveScenes } from './scene-plan.mjs';
import { prepareAssets } from './assets.mjs';
import { gatherEvidence, requiresFactCheck } from './evidence.mjs';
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

// A new label, synopsis, review rubric or set of tool requests does not
// change how a shot will actually be staged.
function repeatedDirection(plan, failures, renderers) {
  const modes = direction => resolveScenes(direction.scenes, renderers).map(s => s.mode).join(',');
  const normalize = value => (value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const current = modes(plan);
  return failures.some(({ strategy }) => strategy && current === modes(strategy) &&
    ['style', 'artDirection', 'camera', 'acting', 'characterDesign'].every(key =>
      normalize(plan[key]) === normalize(strategy[key])));
}

// When the selector stalls, ask the renderer to design a new implementation
// around the failed step. Leave the actual shot, medium and tools to it.
function alternative(options) {
  const { failures, constraints, round } = options.recovery;
  const { code, phase } = failures.at(-1);
  const focus = {
    VIDEO_NARRATION: 'Dựng nhịp từ bản thu gốc, thử ghép và đối chiếu lời trước khi dựng hình.',
    VIDEO_SPEECH: 'Thu lại từ lời gốc bằng preset đã chọn, đối chiếu từng số và đơn vị với bản đọc trước khi ghép.',
    VIDEO_SCRIPT: 'Đặt lời đã chốt làm nguồn chung cho bản thu, văn bản và thời gian từng cảnh.',
    VIDEO_TOO_LARGE: 'Đo dung lượng trên cảnh phức tạp rồi tính lại ngân sách mã hóa cho toàn phim.',
    VIDEO_FILE: 'Thử một đường xuất H.264 khác và giải mã thử trước khi dựng cả phim.',
    VIDEO_PLAN: 'Lập hồ sơ cảnh và lệnh dựng lại trong film.md trước khi viết mã.',
    VIDEO_TIMEOUT: 'Đo thời gian dựng cảnh khó và thay phần tốn thời gian nhất bằng cách tính nhẹ hơn.',
  }[code] ?? (constraints.motion === 'still'
    ? 'Dàn lại bố cục và phân cấp thị giác cho một khung tĩnh.'
    : 'Dàn lại cảnh từ dấu hiệu mà khán giả cần nhìn thấy ở mốc bị trả về.');
  const probes = [
    'Thử hai cách thể hiện khác nhau ở phần khó nhất rồi chọn cách có bằng chứng rõ hơn.',
    'Giảm số lớp phụ, cô lập và dựng lại phần đang gây lỗi bằng kỹ thuật khác.',
    'Bắt đầu từ kết quả bắt buộc và thiết kế ngược các bước để thể hiện rõ kết quả đó.',
    'Tách hình, lời và nhịp cần giữ. Dựng thử phần gây lỗi độc lập rồi mới ghép lại.',
    'Dựng một thử nghiệm nhỏ bằng công cụ khác và so với tiêu chí của cảnh trước khi triển khai rộng.',
  ];
  const plan = fallbackDirection({ ...options, profile: options.profile === 'auto' ? 'custom' : options.profile });
  const check = phase === 'final' ? 'Thử đoạn khó ở chất lượng xuất cuối ngay từ đầu.' : '';
  const original = plan.artDirection;
  for (let i = 0; i < probes.length; i++) {
    plan.artDirection = [focus, probes[(round - 2 + i) % probes.length], check, original]
      .filter(Boolean).join(' ').slice(0, 1500);
    if (!repeatedDirection(plan, failures, options.capabilities.renderers)) break;
  }
  return plan;
}

// Pin one direction for all repairs of a draft and final. A failed approach
// starts a fresh plan with the original brief and evidence still in force.
export async function direct(job, task, agent, stage, log, settings) {
  const binding = await bindStrategy(task,settings);
  const {strategy,profile} = binding;
  Object.assign(job,jobBrief(strategy));
  if (strategy.snapshot.origins['production.voice'] !== 'default') job.narrator = binding.channel.voice;
  const { bin, model, runtime, signal, hasImage, text, mode, jobDir, history } = job;
  const video = mode === 'video';
  const recovery = video ? task.recovery : undefined;
  const factCheck = video && requiresFactCheck(task, runtime);
  if (!task.direction) {
    stage(recovery ? 'đổi phương án dựng' : 'lập phương án');
    const { research, imageGeneration, specialists, multiAgent, effort } = runtime;
    const options = { mode: 'profile', targetMode: mode, model, bin, jobDir, text, history, hasImage,
      profile, strategy:job.strategy, sceneStrategies:job.sceneStrategies, storyProfile: task.storyProfile, storyText: task.storyText,
      previousDirection: task.previousDirection, previousBrief: task.previousBrief,
      ...(video ? { quality: job.quality } : {}),
      ...(recovery ? { recovery, sources: task.sources } : {}),
      capabilities: { ...(video ? { renderers: job.renderers } : {}),
        ...(video && task.documentary ? { documentary: true } : {}),
        research: recovery && !factCheck ? 'off' : research, imageGeneration: video && !recovery && imageGeneration,
        specialists: !recovery && specialists,
        multiAgent: video && multiAgent, effort }, runtime,
      signal: AbortSignal.any([signal, AbortSignal.timeout(video ? 120_000 : 60_000)]) };
    try {
      const answer = await agent(options);
      options.signal.throwIfAborted();
      const direction = parseDirection(answer, options);
      // A factual error may need different evidence with the same art direction.
      if (!recovery || factCheck || !repeatedDirection(direction, recovery.failures, job.renderers)) {
        task.direction = direction;
      }
    } catch {
      signal.throwIfAborted();
    }
    if (!task.direction) {
      task.direction = recovery ? alternative(options) : fallbackDirection(options);
      task.profileFallback = true;
      log('Dùng phương án dự phòng cho #' + task.id + '.');
    } else delete task.profileFallback;
    task.profile = task.direction.profile;
  }
  signal.throwIfAborted();
  if (recovery) {
    // Only factual rejections may request more evidence. All other tool
    // permissions and the original audio, visual and format constraints hold.
    const { narration, motion, format, referenceSummary, assets = [], cast } = recovery.constraints;
    task.direction = { ...task.direction, narration, motion, format, referenceSummary,
      cast: cast?.length ? [...cast] : task.direction.cast ?? [],
      assets, specialists: [], research: factCheck ? task.direction.research : '' };
    task.sources ??= task.previousSources ?? '';
    job.recovery = recovery;
  }
  const direction = task.direction;
  Object.assign(job, { direction, profile: task.profile, storyText: task.storyText, editId: task.editId,
    previousBrief: task.previousBrief, referenceSummary: direction.referenceSummary });
  stage('chuẩn bị tư liệu');
  await gatherEvidence(job, task, agent, stage);
  signal.throwIfAborted();
  job.sources = task.sources;
  job.evidence = task.evidence ?? [];
  const {minSources,requirePrimary} = strategy.snapshot.groups.evidence;
  if ((minSources > 1 && job.evidence.length < minSources) ||
      (requirePrimary && !job.evidence.some(r => r.reliability === 'primary'))) {
    job.sources = ['Chưa đạt chuẩn nguồn của chiến lược. Bỏ khẳng định thiếu căn cứ hoặc nêu giả thuyết có điều kiện.',
      job.sources].filter(Boolean).join('\n');
  }
  const wantsArt = video && runtime.imageGeneration && direction.assets.length;
  const wantsAdvice = runtime.specialists && direction.specialists.length;
  if (wantsArt || wantsAdvice) stage(wantsArt ? 'chuẩn bị hình ảnh' : 'tham khảo chuyên gia');
  [job.advice, job.assets] = await Promise.all([
    consult(job, agent),
    wantsArt ? prepareAssets(job, agent, task) : '',
  ]);
  signal.throwIfAborted();
  return binding;
}
