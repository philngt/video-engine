import { loadJSON } from '../documentary/media.mjs';
import { deriveFeedback } from './feedback.mjs';
import { resolveStrategy, validateStrategy } from './policy.mjs';

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

// Keep only the branch used by this job. A queued retry must never consult
// another series, a newly edited config or a newer measurement window.
function select(config, {channel,series,video}) {
  const channels = {};
  const root = config.channels[channel];
  if (channel && root) {
    const entry = channels[channel] = {strategy:root.strategy};
    const branch = series ? root.series?.[series] : root;
    if (branch) {
      let parent = entry;
      if (series) {
        parent = {strategy:branch.strategy};
        entry.series = {[series]:parent};
      }
      if (video && branch.videos?.[video]) parent.videos = {[video]:branch.videos[video]};
    }
  }
  return {version:1,global:config.global,channels};
}

export function prepareStrategy({config,channel,series,video,channelVoice,overrides={},history} = {}) {
  let validated = validateStrategy(config);
  // A legacy channel preset is a channel default. A series or a shot can
  // override it, just like a voice specified in the strategy document.
  if (channelVoice !== undefined && channel != null) {
    const name = resolveStrategy(validated,{channel}).context.channel;
    const root = validated.channels[name] ?? {};
    const preset = root.strategy ?? {};
    const production = {voice:channelVoice,...preset.production};
    const entry = {...root,strategy:{...preset,production}};
    validated = validateStrategy({...validated,channels:{...validated.channels,[name]:entry}});
  }
  const {context,groups} = resolveStrategy(validated,{channel,series,video,overrides});
  const feedback = deriveFeedback(history,{...context,goals:groups.growth});
  return resumeStrategy({config:select(validated,context),context,overrides:structuredClone(overrides),feedback});
}

export function resumeStrategy(pin) {
  const {context,overrides,feedback} = freeze(pin);
  const config = validateStrategy(pin.config);
  const resolve = scene => resolveStrategy(config,{...context,scene,overrides,feedback});
  const snapshot = freeze({...resolve(null),feedback});
  const {channel,series,video} = snapshot.context;
  const root = channel && config.channels[channel];
  const branch = series ? root?.series?.[series] : root;
  const sceneIds = Object.freeze(Object.keys((video && branch?.videos?.[video]?.scenes) || {}));
  return Object.freeze({snapshot,pin,sceneIds,forScene:resolve});
}

export async function loadStrategy({
  configFile = process.env.VIDEO_STRATEGY_FILE || null,
  historyFile = process.env.VIDEO_CHANNEL_HISTORY || null,
  series = process.env.VIDEO_STRATEGY_SERIES || null, ...input
} = {}) {
  const [config,history] = await Promise.all([configFile,historyFile].map(path =>
    path == null ? undefined : loadJSON(path)));
  return prepareStrategy({...input,series,config,history});
}

function sceneChanges(scene) {
  const changes = {};
  for (const [field,origin] of Object.entries(scene.origins)) {
    if (origin !== 'scene') continue;
    const [group,key] = field.split('.');
    (changes[group] ??= {})[key] = scene.groups[group][key];
  }
  return changes;
}

// Only effective editorial instructions enter prompts. References, historical
// performance and thresholds are internal and cannot become evidence in a film.
export function brief(snapshot) {
  const {growth,...groups} = snapshot.groups;
  const {objective,packaging,maxShorts} = growth;
  return {groups:{...groups,growth:{objective,packaging,maxShorts}}};
}

export function sceneBriefs(strategy, ids = strategy.sceneIds) {
  const scenes = {};
  for (const id of ids) {
    const scene = strategy.forScene(id);
    const patch = sceneChanges(scene);
    if (patch.growth) {
      for (const key of Object.keys(patch.growth)) {
        if (!Object.hasOwn(brief(scene).groups.growth,key)) delete patch.growth[key];
      }
      if (!Object.keys(patch.growth).length) delete patch.growth;
    }
    if (Object.keys(patch).length) scenes[scene.context.scene] = patch;
  }
  return scenes;
}

export function strategyReport(strategy,sceneIds = [],{trials=[],trialMode='operator-confirmed'} = {}) {
  const {snapshot} = strategy;
  const scenes = {}, effective = new Set();
  for (const id of sceneIds) {
    const scene = strategy.forScene(id);
    const patch = sceneChanges(scene);
    if (Object.keys(patch).length) scenes[scene.context.scene] = patch;
    for (const trial of scene.applied) {
      if (trial !== 'hook-earlier' || id === sceneIds[0]) effective.add(trial);
    }
  }
  const recommended = snapshot.applied.filter(id => !sceneIds.length || effective.has(id));
  const applied = trials;
  if (!Array.isArray(applied) || new Set(applied).size !== applied.length ||
      applied.some(id => !recommended.includes(id))) throw Error('Invalid strategy trial');
  return freeze({...snapshot,scenes,recommended,applied:[...applied],
    trialMode});
}

export function applyChannel(channel,snapshot) {
  const voice = snapshot.origins['production.voice'] === 'default' ? channel.voice : snapshot.groups.production.voice;
  return {...channel,voice};
}
function reject(message) {
  throw Object.assign(new Error(message),{code:'VIDEO_PLAN'});
}
export function assertDuration(seconds,snapshot) {
  const {maxSeconds} = snapshot.groups.production;
  if (!Number.isFinite(seconds) || seconds < 0 || (maxSeconds && seconds > maxSeconds + 1e-6)) {
    reject('Strategy duration exceeds production.maxSeconds (' + maxSeconds + 's)');
  }
}
export function assertFactPolicy(shot,table,snapshot) {
  if (shot.claim !== 'fact') return;
  const {minSources,requirePrimary} = snapshot.groups.evidence;
  const records = [...new Set(shot.sources)].map(url => table.get(url));
  if (records.length < minSources || records.some(r => !['primary','independent'].includes(r?.reliability))) reject('Strategy evidence.minSources (' + minSources + ')');
  if (requirePrimary && !records.some(r => r.reliability === 'primary')) reject('Strategy evidence.requirePrimary');
}
