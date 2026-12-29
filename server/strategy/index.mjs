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
  const scope = resolveStrategy(validated,{channel,series,video,overrides});
  const {context} = scope;
  const configBranch = select(validated,context);
  // Persist derived data only. Replaying a job cannot consult a newer history
  // or leak imported titles, thumbnails or notes into an agent prompt.
  const compute = s => deriveFeedback(history,{...context,goals:s.groups.growth,origins:s.origins,audience:s.groups.audience});
  const feedback = compute(scope);
  const byScene = {}, cache = new Map();
  const selected = context.channel && configBranch.channels[context.channel];
  const branch = context.series ? selected?.series?.[context.series] : selected;
  const scenes = context.video && branch?.videos?.[context.video]?.scenes;
  if (history) for (const [id,patch] of Object.entries(scenes || {})) {
    if (!patch.audience && !patch.growth && !patch.narrative && !patch.content && !patch.visual) continue;
    const scene = resolveStrategy(validated,{...context,scene:id,overrides});
    const key = JSON.stringify([scene.groups.growth,scene.groups.audience,scene.origins]);
    if (!cache.has(key)) cache.set(key,compute(scene));
    const scoped = cache.get(key);
    // A scene needs only the selected proposals, not a copy of the analytics.
    if (JSON.stringify(scoped.experiments) !== JSON.stringify(feedback.experiments) ||
        scoped.status !== feedback.status) {
      byScene[id] = {status:scoped.status,experiments:scoped.experiments};
    }
  }
  return resumeStrategy({config:configBranch,context,overrides:structuredClone(overrides),feedback,byScene});
}

export function resumeStrategy(pin) {
  const {context,overrides,feedback} = freeze(pin);
  const config = validateStrategy(pin.config);
  const resolve = scene => {
    const id = typeof scene === 'string' ? scene.normalize('NFC').trim() : null;
    const local = id && Object.hasOwn(pin.byScene ?? {},id) ? pin.byScene[id] : feedback;
    return resolveStrategy(config,{...context,scene,overrides,feedback:local});
  };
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

function sceneChanges(scene, base) {
  const changes = {};
  for (const [field,origin] of Object.entries(scene.origins)) {
    const [group,key] = field.split('.');
    // Explicitly cancel or replace inherited advice if this cut uses a
    // different threshold. Otherwise the episode brief wins in prompts.
    if (origin !== 'scene' && base.groups[group][key] === scene.groups[group][key]) continue;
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
    const patch = sceneChanges(scene,strategy.snapshot);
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
  const scenes = {}, confirmed = new Map(), ambiguous = new Set();
  for (const id of sceneIds) {
    const scene = strategy.forScene(id);
    const patch = sceneChanges(scene,snapshot);
    if (Object.keys(patch).length) scenes[scene.context.scene] = patch;
    const proposals = strategy.pin?.byScene?.[scene.context.scene]?.experiments ?? snapshot.feedback.experiments;
    for (const proposal of proposals) {
      const code = proposal.id;
      if (!scene.applied.includes(code) || (code === 'hook-earlier' && id !== sceneIds[0])) continue;
      if (confirmed.has(code) && JSON.stringify(confirmed.get(code)) !== JSON.stringify(proposal)) ambiguous.add(code);
      else confirmed.set(code,proposal);
    }
  }
  // One reported trial must have a single unambiguous pre-release baseline.
  const experiments = sceneIds.length ? [...confirmed.values()].filter(t=>!ambiguous.has(t.id)) : snapshot.feedback.experiments;
  const recommended = sceneIds.length ? experiments.map(t=>t.id) : snapshot.applied;
  const applied = trials;
  if (!Array.isArray(applied) || new Set(applied).size !== applied.length ||
      applied.some(id => !recommended.includes(id))) throw Error('Invalid strategy trial');
  return freeze({...snapshot,feedback:{...snapshot.feedback,experiments},scenes,recommended,applied:[...applied],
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
