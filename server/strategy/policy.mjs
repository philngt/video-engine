// Resolve strategy before selecting a creative direction. This module is pure:
// it consumes operator data and tested proposals, never paths or credentials.
import defaults from './defaults.json' with { type: 'json' };
import profiles from '../../plugins/video-engine/skills/make-video/assets/visual-profiles.json' with { type: 'json' };

function check(ok, field) {
  if (!ok) throw Object.assign(new Error('Invalid strategy: ' + field), { code: 'VIDEO_STRATEGY' });
}

function freeze(object) {
  if (object && typeof object === 'object' && !Object.isFrozen(object)) {
    for (const value of Object.values(object)) freeze(value);
    Object.freeze(object);
  }
  return object;
}

const plain = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const reserved = name => name === 'prototype' || Object.hasOwn(Object.prototype, name);
function keys(input, allowed, path) {
  check(plain(input), path);
  const names = Reflect.ownKeys(input);
  for (const name of names) {
    const property = Object.getOwnPropertyDescriptor(input, name);
    check(typeof name === 'string' && !reserved(name) && property.enumerable && 'value' in property &&
      (!allowed || allowed.includes(name)), path + ' keys');
  }
  return names;
}

const clean = s => typeof s === 'string' && s.isWellFormed() && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s)
  ? s.normalize('NFC').trim() : '';
function nameOf(value, scope) {
  const name = clean(value);
  check(name.length > 0 && name.length <= 160 && !reserved(name), scope + ' ID');
  return name;
}

const integer = (min, max) => n => Number.isSafeInteger(n) && n >= min && n <= max;
const percentage = n => Number.isFinite(n) && n >= 0 && n <= 100;
const valid = {
  'audience.level': value => ['general','specialist'].includes(value),
  'audience.comprehension': value => ['off','review','strict'].includes(value),
  'audience.maxSentenceWords': integer(5,100),
  'audience.maxFigures': integer(1,12),
  'growth.minSurveyResponses': integer(1,1_000_000),
  'growth.targetComprehensionPercent': percentage,
  'visual.profile': value => value === 'auto' || value === 'custom' || Object.hasOwn(profiles, value),
  'evidence.minSources': integer(1, 12),
  'evidence.requirePrimary': value => typeof value === 'boolean',
  'production.voice': value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/u.test(value),
  'production.maxSeconds': integer(0, 10800),
  'production.maxWorkers': integer(1, 8),
  'production.maxPlans': integer(0, 100),
  'growth.maxShorts': integer(0, 3),
  'growth.minViews': integer(1, 1_000_000_000),
  'growth.minEpisodes': integer(1, 100),
  'growth.targetCtrPercent': percentage,
  'growth.targetViewPercent': percentage,
  'growth.dropPoints': n => percentage(n) && n > 0,
  'growth.window': integer(1, 100),
};
const guidance = value => typeof value === 'string' && value.length > 0 && value.length <= 240;

// The keys of the built-in policy are the exact schema. Only scalar field
// overrides are accepted, so a nested update cannot erase a sibling's limits.
function patch(input, path) {
  const result = {};
  for (const group of keys(input, Object.keys(defaults), path)) {
    const fields = result[group] = {};
    for (const key of keys(input[group], Object.keys(defaults[group]), path + '.' + group)) {
      const field = group + '.' + key;
      const raw = input[group][key];
      const value = typeof raw === 'string' ? clean(raw) : raw;
      check(typeof value === typeof defaults[group][key] && (valid[field] ?? guidance)(value), field);
      fields[key] = value;
    }
  }
  return result;
}

const base = freeze(patch(defaults, 'defaults'));
function growthLimits(previous, update) {
  const growth = { ...previous, ...update };
  check(growth.minEpisodes <= growth.window, 'growth.minEpisodes exceeds growth.window');
  return growth;
}

// Cache only normalized, detached and recursively frozen results, never a
// caller's mutable input. Resolving each shot then only traverses its branch.
const validated = new WeakSet();
export function validateStrategy(config = {}) {
  if (validated.has(config)) return config;
  keys(config, ['version', 'global', 'channels'], 'config');
  check(!Object.hasOwn(config, 'version') || config.version === 1, 'version');
  const global = Object.hasOwn(config, 'global') ? patch(config.global, 'global') : {};
  const growth = growthLimits(base.growth, global.growth);
  let count = 0;
  const children = { channels: ['series', 'videos'], series: ['videos'], videos: ['scenes'] };
  function branches(map, kind, parentGrowth) {
    const result = {};
    for (const raw of keys(map, null, kind)) {
      check(++count <= 10000, 'too many scopes');
      const name = nameOf(raw, kind);
      check(!Object.hasOwn(result, name), 'duplicate normalized ' + kind + ' ID');
      const node = map[raw];
      if (kind === 'scenes') {
        const scene = patch(node, kind);
        growthLimits(parentGrowth, scene.growth);
        result[name] = scene;
        continue;
      }
      keys(node, ['strategy', ...children[kind]], kind);
      const strategy = Object.hasOwn(node, 'strategy') ? patch(node.strategy, kind) : {};
      const inherited = growthLimits(parentGrowth, strategy.growth);
      const branch = result[name] = { strategy };
      for (const child of children[kind]) {
        if (Object.hasOwn(node, child)) branch[child] = branches(node[child], child, inherited);
      }
    }
    return result;
  }
  const channels = Object.hasOwn(config, 'channels') ? branches(config.channels, 'channels', growth) : {};
  const result = freeze({ version: 1, global, channels });
  validated.add(result);
  return result;
}

const experimental = new Set(['narrative.hook', 'narrative.pacing', 'visual.graphics', 'growth.packaging', 'content.angle', 'audience.knowledge']);
const experimentGroups = new Set([...experimental].map(field=>field.split('.')[0]));

// Never feed raw analytics, paths or free-form reviewer notes into a prompt.
// Proposals can fill only unconfigured creative fields, never source/compute
// controls. Record an experiment only if its advice reached this scope.
function applyFeedback(feedback, groups, origins) {
  const applied = [];
  if (feedback?.status !== 'ready' || !Array.isArray(feedback.experiments) ||
      feedback.experiments.length > experimentGroups.size) return applied;
  for (const trial of feedback.experiments) {
    if (!plain(trial)) continue;
    const { id, group, field } = trial;
    if (typeof group !== 'string' || typeof field !== 'string' || typeof id !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/u.test(id) || applied.includes(id)) continue;
    const key = group + '.' + field;
    if (group === 'audience' && groups.audience.comprehension === 'off') continue;
    if (!experimental.has(key) || origins[key] !== 'default') continue;
    const value = clean(trial.value);
    if (!guidance(value) || value === groups[group][field]) continue;
    groups[group][field] = value;
    origins[key] = 'feedback';
    applied.push(id);
  }
  return applied;
}

export function resolveStrategy(config = {}, { channel, series, video, scene, feedback, overrides = {} } = {}) {
  const policy = validateStrategy(config);
  const context = {};
  for (const [scope, id] of Object.entries({ channel, series, video, scene })) {
    context[scope] = id == null ? null : nameOf(id, scope);
  }
  check(!context.scene || context.video, 'scene requires video');
  const current = context.channel ? policy.channels[context.channel] : undefined;
  const collection = context.series ? current?.series?.[context.series] : current;
  const episode = context.video ? collection?.videos?.[context.video] : undefined;
  const shot = context.scene ? episode?.scenes?.[context.scene] : undefined;
  const groups = {}, origins = {};
  for (const [origin, update] of [
    ['default', base], ['global', policy.global], ['channel', current?.strategy],
    ['series', context.series && collection?.strategy], ['video', episode?.strategy],
    ['scene', shot], ['request', patch(overrides, 'overrides')],
  ]) {
    if (!update) continue;
    for (const [group, fields] of Object.entries(update)) {
      groups[group] ??= {};
      for (const [field, value] of Object.entries(fields)) {
        groups[group][field] = value;
        origins[group + '.' + field] = origin;
      }
    }
  }
  growthLimits(groups.growth);
  const applied = applyFeedback(feedback, groups, origins);
  return freeze({ version: 1, context, groups, origins, applied });
}
