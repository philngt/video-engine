import { channelProfile } from '../documentary/channel.mjs';
import { loadJSON } from '../documentary/media.mjs';
import { applyChannel, brief, loadStrategy, prepareStrategy, resumeStrategy, sceneBriefs } from './index.mjs';

export function scopeBrief(input) {
  let text = input;
  const scope = {};
  for (;;) {
    const match = /^--(series|video-id)(?=\s|$)/iu.exec(text);
    if (!match) return {scope,text};
    text = text.slice(match[0].length).trimStart();
    const id = /^([\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,159})(?=\s|$)/u.exec(text)?.[1];
    const key = match[1].toLowerCase() === 'series' ? 'series' : 'strategyVideo';
    if (!id || scope[key] || Object.hasOwn(Object.prototype,id) || id === 'prototype') {
      return {hint:'Dùng --series <mã> và --video-id <mã> trước đề bài. Mỗi mã dùng một lần, viết liền.'};
    }
    scope[key] = id.normalize('NFC');
    text = text.slice(id.length).trimStart();
  }
}

// Host-only inputs. Never resolve a path from Telegram, or forward the
// channel history and the retry snapshot to a renderer or a shared member.
export async function bindStrategy(task, {owner=false,channelFile,configFile,historyFile,series} = {}) {
  const path = owner && (channelFile === undefined ? process.env.VIDEO_CHANNEL_PROFILE : channelFile);
  const pin = task.strategyPin;
  let strategy, channel;
  if (pin && pin.owner === owner) {
    strategy = resumeStrategy(pin.policy);
    channel = channelProfile(pin.channel);
  } else {
    const raw = path ? await loadJSON(path) : {};
    channel = channelProfile(raw);
    const requested = task.requestedProfile ?? task.profile;
    const overrides = {};
    if (requested && requested !== 'auto') overrides.visual = {profile:requested};
    const request = {channel:channel.name,channelVoice:raw.voice,series:task.series ?? (owner ? series : undefined),
      video:task.strategyVideo ?? String(task.id), overrides};
    strategy = owner ? await loadStrategy({...request,configFile,historyFile}) : prepareStrategy(request);
    task.strategyPin = {owner,policy:strategy.pin,channel};
  }
  const {snapshot} = strategy;
  const choice = snapshot.groups.visual.profile;
  const prior = task.editId && task.requestedProfile === 'auto' ? task.previousDirection?.profile : undefined;
  const profile = choice === 'auto' ? prior ?? (task.documentary ? 'cinematic' : 'auto') : choice;
  if (strategy.sceneIds.length > (task.documentary ? 512 : 64)) {
    throw Object.assign(Error('Too many bot scene strategies'),{code:'VIDEO_STRATEGY'});
  }
  return {strategy,profile,channel:applyChannel(channel,snapshot)};
}

export function jobBrief(strategy) {
  return {strategy:brief(strategy.snapshot),sceneStrategies:sceneBriefs(strategy)};
}
