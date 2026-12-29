import { editorialDirection } from './editorial.mjs';
import { parseScenes, scenesSchema } from './scene-plan.mjs';
import defaults from '../plugins/video-engine/skills/make-video/assets/default-profile.json' with { type: 'json' };
import profiles from '../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };
import quality from '../plugins/video-engine/skills/make-video/assets/quality.json' with { type: 'json' };

const { style, characterStyle: defaultMode, fallbackStyle: fallback } = defaults.visual;
// Custom is a real, persistable choice. Its per-film details live on the job.
const choices = {
  ...profiles,
  custom: {
    name: 'Tự thiết kế',
    description: 'Thiết kế mới hoặc kết hợp nhiều phong cách theo đề bài.',
    characterDesign: 'Chọn chủ thể phù hợp, chỉ thêm nhân vật khi cần.',
    artDirection: 'Chọn ngôn ngữ hình ảnh theo mục tiêu của phim.',
    acting: 'Chọn nhịp điệu và cách chuyển động phù hợp với chủ thể.',
    camera: 'Đặt điểm nhìn ở nơi người xem cần chú ý.',
    review: 'Kiểm tra điều người xem cần thấy và cảm nhận theo đề bài.',
  },
};
const known = id => typeof id === 'string' && Object.hasOwn(choices, id);
if (!known(fallback) || !(defaultMode === 'auto' || known(defaultMode))) throw new Error('Unknown default visual profile');

// Keep a pending selection distinct from the concrete style used for rendering.
export const profileMode = id => id === 'auto' || known(id) ? id : defaultMode;
export const profileId = id => known(id) ? id : fallback;

const visualKeys = ['style', 'artDirection', 'camera', 'acting', 'characterDesign', 'review'];
const enums = {
  profile: Object.keys(choices),
  format: ['narrative', 'explainer', 'walkthrough', 'atmosphere', 'typography', 'abstract', 'other'],
  narration: ['required', 'silent', 'auto'],
  motion: ['still', 'animated', 'auto'],
  effort: ['default', 'low', 'medium', 'high', 'xhigh'],
};
const limits = { style: 240, artDirection: 1500, camera: 1000, acting: 1000, characterDesign: 1000,
  review: 1500, brief: 3000, referenceSummary: 1000, research: 240 };
const lists = { assets: 4, specialists: 3, cast: 8 };
const roleLimit = 400;
const roleKey = role => role.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ');
const properties = {
  scenes: scenesSchema,
  ...Object.fromEntries(Object.entries(enums).map(([key, values]) => [key, { type: 'string', enum: values }])),
  ...Object.fromEntries(Object.keys(limits).map(key => [key, { type: 'string' }])),
  ...Object.fromEntries(Object.entries(lists).map(([key, maxItems]) =>
    [key, { type: 'array', items: { type: 'string' }, maxItems }])),
};
export const selectionSchema = {
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
};

export function selectionInput({ targetMode, text = '', profile, history, hasImage, storyProfile,
  storyText, previousBrief, previousDirection, capabilities, recovery, sources, quality, strategy, sceneStrategies }) {
  return { targetMode, request: text, profile: profileMode(profile), history, hasImage,
    storyProfile, storyText, previousBrief, previousDirection, capabilities, switches: switches(text),
    ...(strategy && { strategy, sceneStrategies }),
    ...(targetMode === 'video' && quality ? { quality } : {}),
    ...(targetMode === 'video' && recovery ? { recovery, sources } : {}),
    editorial: editorialDirection(previousDirection?.format, allowStill(text, previousDirection),
      videoProfile(text, profile, previousDirection).requireNarration),
    choices, fallbackStyle: fallback };
}

function check(ok) {
  if (!ok) throw new Error('Invalid creative direction');
}

function clean(value, max) {
  check(typeof value === 'string' && value.length <= max && !value.includes('\0'));
  return value.trim();
}

function visualFields(profile, overrides) {
  const base = { ...choices[profile], style: profile === 'custom' ? 'Tự chọn theo đề bài' : style };
  return Object.fromEntries(visualKeys.map(key => [key, overrides?.[key] || base[key]]));
}

// Without the planner, only use explicitly labelled role lines in the
// current brief. Never infer a character from a name in general chat.
function fallbackCast({ text = '', previousDirection }) {
  const body = text.normalize('NFC').replace(quotation, ' ').trim()
    .replace(/^(?:(?:--silent|--still)(?:\s+|$)){1,2}/iu, '');
  const roles = new Map();
  for (const line of body.split('\n')) {
    const role = /^\s*(?:nhân vật(?: chính)?|cast|(?:main )?characters?)\s*:\s*(.+)$/iu.exec(line)?.[1].trim();
    if (!role || role.length > roleLimit || role.includes('\0')) continue;
    if (/^(?:none|không(?: có)?|no characters?)[.!]?$/iu.test(role)) return [];
    if (/^(?:người (?:kể chuyện|dẫn chuyện)|narrator)(?:\s|$)/iu.test(role)) continue;
    roles.set(roleKey(role), role);
    if (roles.size === lists.cast) break;
  }
  return roles.size ? [...roles.values()] : [...(previousDirection?.cast ?? [])];
}

// Reuse creative choices on a linked edit, never old requests for external work.
export function fallbackDirection(options = {}) {
  const { profile, storyProfile, previousDirection: previous } = options;
  const id = [profile, storyProfile, previous?.profile].find(known) ?? fallback;
  const same = previous?.profile === id;
  return {
    profile: id, ...visualFields(id, same ? previous : undefined),
    brief: '', referenceSummary: '', format: previous?.format ?? 'narrative', cast: fallbackCast(options),
    scenes: same && !options.recovery ? previous.scenes ?? [] : [],
    ...resolveIntent(options), effort: 'default', research: '', assets: [], specialists: [],
  };
}

export function parseDirection(answer, options = {}) {
  const plan = JSON.parse(answer);
  check(known(plan?.profile));
  const profile = known(options.profile) ? options.profile : plan.profile;
  // Jobs produced by the original selector only had a profile ID.
  if (Object.keys(plan).length === 1) return fallbackDirection({ ...options, profile });
  // Earlier complete plans omitted the cast. An explicit [] is meaningful
  // when the user requests a new version without actors.
  if (!Object.hasOwn(plan, 'cast')) plan.cast = fallbackCast(options);
  // Pre-scene plans and queued edits are still usable. The production
  // agent plans locally when there is no scene breakdown.
  if (!Object.hasOwn(plan, 'scenes')) plan.scenes = options.previousDirection?.scenes ?? [];
  plan.scenes = parseScenes(plan.scenes);
  check(Object.keys(plan).length === selectionSchema.required.length);
  for (const [key, values] of Object.entries(enums)) check(values.includes(plan[key]));
  for (const [key, max] of Object.entries(limits)) plan[key] = clean(plan[key], max);
  for (const [key, max] of Object.entries(lists)) {
    check(Array.isArray(plan[key]) && plan[key].length <= max);
    plan[key] = plan[key].map(item => clean(item, key === 'cast' ? roleLimit : 1200));
    check(plan[key].every(Boolean));
  }
  check(new Set(plan.cast.map(roleKey)).size === plan.cast.length);
  // A different style proposed by the model cannot replace a fixed profile.
  const overrides = profile === plan.profile ? plan : undefined;
  return { ...plan, profile, ...visualFields(profile, overrides), ...resolveIntent(options, plan),
    referenceSummary: options.hasImage ? plan.referenceSummary : '' };
}

export function parseSelection(answer) {
  return parseDirection(answer).profile;
}

export function visualSummary(selected) {
  const id = profileMode(selected);
  if (id === 'auto') return 'Phong cách auto · Agent chọn theo nội dung từng đề bài. Dự phòng ' + fallback + '.';
  const { name, characterDesign } = choices[id];
  return 'Phong cách ' + name + ' (' + id + ') · ' + characterDesign + '.';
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
    '/profile auto — Agent chọn mẫu hoặc tự thiết kế theo nội dung từng phim.',
    '/profile custom — Tự thiết kế theo mô tả của bạn.',
    ...ids.map(key => '/profile ' + key + ' — ' + profiles[key].description),
    '/profile default — Về mặc định (' + defaultMode + ').',
  ];
  const keyboard = ['auto', 'custom', ...ids].map(key => [{ text: '/profile ' + key }]);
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
    repairs: integer('VIDEO_REPAIRS', quality.repairs, 0, 6),
    timeoutMinutes: integer('VIDEO_TIMEOUT_MINUTES', quality.timeoutMinutes, 5, 360),
  };
}

function switches(text) {
  const prefix = /^(?:(?:--silent|--still)(?:\s+|$)){1,2}/iu.exec(text.trim())?.[0] ?? '';
  return { silent: /--silent/i.test(prefix), still: /--still/i.test(prefix) };
}

// The planner handles arbitrary language. For older jobs or an unavailable
// planner, accept standalone directions, not fragments of songs or dialogue.
const quotation = /^\s*>[^\n]*|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60]*\x60|“[^”]*”|‘[^’]*’|«[^»]*»|「[^」]*」|"(?:\\.|[^"\\])*"|(?<!\p{L})'[^'\n]*'(?!\p{L})/gmu;
const silent = /^(?:không (?:(?:có|cần|dùng|thêm|sử dụng) )?(?:lời(?: kể| đọc)?|tiếng|âm thanh|giọng đọc|thuyết minh|voice[ -]?over)|(?:no|without) (?:a )?(?:narration|voice[ -]?over|audio|sound))$/iu;
const still = /^(?:(?:chỉ )?(?:(?:dùng|giữ|giữ nguyên) )?(?:một |1 )?(?:hình|ảnh|khung hình) tĩnh(?: suốt phim)?|không (?:cần )?chuyển động|(?:a |one |single )?still (?:image|frame)|no (?:motion|animation))$/iu;

function intent(text = '', direction = {}) {
  const flags = switches(text);
  const quoted = [];
  const body = text.normalize('NFC').replace(quotation, s => { quoted.push(s); return ' '; })
    .trim().replace(/^(?:(?:--silent|--still)(?:\s+|$)){1,2}/iu, '');
  const clauses = body.split(/[,.!?:;\n…]/u).map(part => part.trim().replace(/\s+/gu, ' '));
  const noVoice = clauses.some(part => silent.test(part) ||
    /(?:^|\s)(?:phim|video|clip) không lời(?:$| về | cho )|(?:^|\s)(?:film|video|clip) (?:without|with no) (?:a )?(?:narration|voice[ -]?over)(?:$| about )/iu.test(part));
  const noMotion = clauses.some(part => still.test(part) ||
    /(?:^|\s)(?:phim|video|clip) (?:ảnh |hình )?tĩnh(?:$| về | cho )/iu.test(part));
  // A quoted waiver by itself never turns off delivery checks.
  const quote = quoted.join(' ');
  let { narration = 'auto', motion = 'auto' } = direction;
  if (narration === 'silent' && /--silent|không lời|không cần giọng đọc|no narration/iu.test(quote) && !noVoice) narration = 'auto';
  if (motion === 'still' && /--still|ảnh tĩnh|hình tĩnh|still image/iu.test(quote) && !noMotion) motion = 'auto';
  if (flags.silent || (narration === 'auto' && noVoice)) narration = 'silent';
  if (flags.still || (motion === 'auto' && noMotion)) motion = 'still';
  if (narration === 'auto' && /(?:thêm|bật|dùng|có) (?:lại )?(?:lời kể|lời đọc|giọng đọc|giọng Adam|thuyết minh)|(?:add|with) (?:a )?(?:narration|voice[ -]?over)/iu.test(body)) narration = 'required';
  if (motion === 'auto' && /(?:thêm|tạo|có) chuyển động|animate (?:it|the|this)/iu.test(body)) motion = 'animated';
  return { narration, motion };
}

// Only a linked script or edit carries choices forward. General chat history
// must not silently change the next project's audio or motion requirements.
function resolveIntent({ text, previousBrief, previousDirection }, plan) {
  const current = intent(text, plan);
  if (!previousBrief && !previousDirection) return current;
  const prior = intent(previousBrief, previousDirection);
  if (current.narration === 'auto') current.narration = prior.narration;
  if (current.motion === 'auto') current.motion = prior.motion;
  return current;
}

export function allowStill(text, direction) {
  return intent(text, direction).motion === 'still';
}

export function videoProfile(text = '', selected, direction) {
  const characterStyle = profileId(known(selected) ? selected : direction?.profile);
  const overrides = direction?.profile === characterStyle ? direction : undefined;
  const visual = { characterStyle, ...choices[characterStyle], ...visualFields(characterStyle, overrides) };
  const { narration } = intent(text, direction);
  return { ...defaults, visual, requireNarration: narration === 'auto' ? defaults.requireNarration : narration === 'required' };
}
