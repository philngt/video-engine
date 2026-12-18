import defaults from '../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };
import quality from '../plugins/video-engine/skills/make-video/assets/quality.json' with { type: 'json' };

export function visualSummary() {
  const { style, characterDesign } = defaults.visual;
  return 'Hoạt hình ' + style + ', ' + characterDesign + ', ít chữ, cà khịa nhẹ khi phù hợp.';
}

export function qualityFromEnv(env = {}) {
  function integer(name, fallback, lo, hi) {
    const value = env[name];
    if (value === undefined || value === '') return fallback;
    if (!/^\d+$/.test(value) || Number(value) < lo || Number(value) > hi) throw new Error(name);
    return Number(value);
  }
  const minShortSide = integer('VIDEO_MIN_SHORT_SIDE', quality.minShortSide, 144, 2160);
  const minFps = integer('VIDEO_MIN_FPS', quality.minFps, 1, 60);
  return {
    ...quality, minShortSide, minFps,
    targetShortSide: Math.max(minShortSide, quality.targetShortSide),
    targetFps: Math.max(minFps, quality.targetFps),
    repairs: integer('VIDEO_REPAIRS', quality.repairs, 0, 3),
    timeoutMinutes: integer('VIDEO_TIMEOUT_MINUTES', quality.timeoutMinutes, 5, 360),
  };
}

// Only leading switches are options. Quoted dialogue cannot weaken the checks.
export function allowStill(text) {
  return /^(?:--silent\s+)?--still(?:\s|$)/iu.test(text.trim());
}

// Language needs context. Let the agent distinguish the sender's directions
// from a pasted story. A waiver of the audio check is narrower and per job.
export function videoProfile(text = '') {
  const brief = text.trim().normalize('NFC');
  const silent = /^(?:--still\s+)?--silent(?:\s|$)/iu.test(brief) ||
    /^(?:không lời|không cần giọng đọc|no narration)\s*:/iu.test(brief) ||
    /,\s*(?:không lời|không cần giọng đọc|no narration)[.!]?$/iu.test(brief);
  return { ...defaults, requireNarration: defaults.requireNarration && !silent };
}
