import defaults from '../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };
import profiles from '../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };
import quality from '../plugins/video-engine/skills/make-video/assets/quality.json' with { type: 'json' };

const { style, characterStyle: defaultMode, fallbackStyle: fallback } = defaults.visual;
const known = id => typeof id === 'string' && Object.hasOwn(profiles, id);
if (!known(fallback) || !(defaultMode === 'auto' || known(defaultMode))) throw new Error('Unknown default visual profile');

// Keep a pending selection distinct from the concrete style used for rendering.
export const profileMode = id => id === 'auto' || known(id) ? id : defaultMode;
export const profileId = id => known(id) ? id : fallback;

export const selectionSchema = {
  type: 'object', additionalProperties: false, required: ['profile'],
  properties: { profile: { type: 'string', enum: Object.keys(profiles) } },
};

const choices = Object.fromEntries(Object.entries(profiles).map(([id, { description, acting, artDirection }]) =>
  [id, { description, acting, artDirection }]));

export function selectionInput({ targetMode, text, history, storyProfile, hasImage }) {
  return { targetMode, request: text, history, hasImage, storyProfile, choices, fallbackStyle: fallback };
}

export function parseSelection(answer) {
  const value = JSON.parse(answer);
  if (!known(value?.profile) || Object.keys(value).length !== 1) throw new Error('Invalid visual profile');
  return value.profile;
}

export function visualSummary(selected) {
  const id = profileMode(selected);
  if (id === 'auto') return 'Phong cách auto · Agent chọn theo nội dung từng đề bài. Dự phòng ' + fallback + '.';
  const { name, characterDesign } = profiles[id];
  return 'Phong cách ' + name + ' (' + id + ') · ' + style + ', ' + characterDesign + '.';
}

export function chooseProfile(data, value) {
  const id = value.toLowerCase();
  if (known(id) || id === 'auto' || id === 'default') {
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
    'Đang dùng ' + profileMode(data.selectedProfile) + '. Chạm một nút hoặc gửi lệnh bên dưới.',
    '/profile auto — Agent chọn theo nội dung của từng kịch bản hoặc phim.',
    ...ids.map(key => '/profile ' + key + ' — ' + profiles[key].description),
    '/profile default — Về mặc định (' + defaultMode + ').',
  ];
  const keyboard = ['auto', ...ids].map(key => [{ text: '/profile ' + key }]);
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
  if ((!known(id) && id !== 'default' && id !== 'auto') || option.test(rest)) {
    return { hint: 'Chọn một phong cách bằng --profile <mã> ở đầu đề bài. Xem danh sách qua /profile.' };
  }
  return { text: rest, profile: profileMode(id) };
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
  const visual = { style, characterStyle, ...profiles[characterStyle] };
  const brief = text.trim().normalize('NFC');
  const silent = /^(?:--still\s+)?--silent(?:\s|$)/iu.test(brief) ||
    /^(?:không lời|không cần giọng đọc|no narration)\s*:/iu.test(brief) ||
    /,\s*(?:không lời|không cần giọng đọc|no narration)[.!]?$/iu.test(brief);
  return { ...defaults, visual, requireNarration: defaults.requireNarration && !silent };
}
