import defaults from '../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };
import profiles from '../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };
import quality from '../plugins/video-engine/skills/make-video/assets/quality.json' with { type: 'json' };

const fallback = defaults.visual.characterStyle;
const known = id => typeof id === 'string' && Object.hasOwn(profiles, id);
if (!known(fallback)) throw new Error('Unknown default visual profile');

// Old sessions and jobs may predate the profile selector.
export const profileId = id => known(id) ? id : fallback;

export function visualSummary(selected) {
  const id = profileId(selected);
  const { name, characterDesign } = profiles[id];
  return 'Phong cách ' + name + ' (' + id + ') · ' + defaults.visual.style + ', ' + characterDesign + '.';
}

export function chooseProfile(data, value) {
  const id = value.toLowerCase();
  if (known(id) || id === 'default') {
    if (id === 'default') delete data.selectedProfile;
    else data.selectedProfile = id;
    return {
      text: visualSummary(data.selectedProfile) + '\nÁp dụng cho yêu cầu mới. Các việc đã nhận giữ nguyên phong cách.',
      markup: { remove_keyboard: true },
    };
  }
  const ids = Object.keys(profiles);
  const lines = [
    ...(id ? ['Mã phong cách không hợp lệ. Lựa chọn cũ vẫn được giữ.'] : []),
    'Đang dùng ' + profileId(data.selectedProfile) + '. Chạm một nút hoặc gửi lệnh bên dưới.',
    ...ids.map(key => '/profile ' + key + ' — ' + profiles[key].description),
    '/profile default — Về mặc định (' + fallback + ').',
  ];
  const keyboard = [...ids, 'default'].map(key => [{ text: '/profile ' + key }]);
  return { text: lines.join('\n'), markup: { keyboard, resize_keyboard: true, one_time_keyboard: true } };
}

// Only consume an explicit switch at the start of a brief. Preserve narration
// and motion switches so their original per-film checks still apply.
export function profileBrief(text) {
  const option = /^((?:(?:--still|--silent)\s+){0,2})--profile(?=\s|$)(?:\s+(\S+))?\s*/iu;
  const match = option.exec(text);
  if (!match) return { text };
  const id = match[2]?.toLowerCase();
  const rest = (match[1] + text.slice(match[0].length)).trim();
  if ((!known(id) && id !== 'default') || option.test(rest)) {
    return { hint: 'Chọn một phong cách bằng --profile <mã> ở đầu đề bài. Xem danh sách qua /profile.' };
  }
  return { text: rest, profile: profileId(id) };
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
export function videoProfile(text = '', selected) {
  const characterStyle = profileId(selected);
  const visual = { ...defaults.visual, characterStyle, ...profiles[characterStyle] };
  const brief = text.trim().normalize('NFC');
  const silent = /^(?:--still\s+)?--silent(?:\s|$)/iu.test(brief) ||
    /^(?:không lời|không cần giọng đọc|no narration)\s*:/iu.test(brief) ||
    /,\s*(?:không lời|không cần giọng đọc|no narration)[.!]?$/iu.test(brief);
  return { ...defaults, visual, requireNarration: defaults.requireNarration && !silent };
}
