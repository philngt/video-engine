import defaults from '../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };

// Language needs context. Let the agent distinguish the owner's directions
// from a pasted story. A waiver of the audio check is narrower and per job.
export function videoProfile(text = '') {
  const brief = text.trim().normalize('NFC');
  const silent = /^--silent(?:\s|$)/iu.test(brief) ||
    /^(?:không lời|không cần giọng đọc|no narration)\s*:/iu.test(brief) ||
    /,\s*(?:không lời|không cần giọng đọc|no narration)[.!]?$/iu.test(brief);
  return { ...defaults, requireNarration: defaults.requireNarration && !silent };
}
