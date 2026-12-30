import { runtimeFromEnv } from './runtime.mjs';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { qualityFromEnv } from './profile.mjs';
import { voicePaths } from './voice.mjs';

export function tokenFromEnv(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!/^[1-9]\d*:[\w-]{20,}$/.test(token ?? '')) throw new Error('TELEGRAM_BOT_TOKEN');
  return token;
}

export function validModel(value) {
  return typeof value === 'string' && value !== 'default' && /^[a-zA-Z0-9][\w.-]{0,99}$/.test(value);
}

function positiveLimit(env, name, fallback, max) {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error(name);
  return Number(value);
}

const localCli = fileURLToPath(new URL('./.codex-cli/', import.meta.url));

// npm scripts and systemd need the same launcher, even with different PATHs.
// Only opt into the local install after setup:codex has run it successfully.
export function codexBin(env = process.env, dir = localCli) {
  if (env.CODEX_BIN) {
    if (env.CODEX_BIN !== 'codex' && !isAbsolute(env.CODEX_BIN)) throw new Error('CODEX_BIN');
    return env.CODEX_BIN;
  }
  return existsSync(join(dir, 'verified')) ? join(dir, 'node_modules/.bin/codex') : 'codex';
}

export function configFromEnv(env = process.env) {
  const token = tokenFromEnv(env);
  const owner = Number(env.TELEGRAM_OWNER_ID);
  if (!/^[1-9]\d*$/.test(env.TELEGRAM_OWNER_ID ?? '') || !Number.isSafeInteger(owner)) {
    throw new Error('TELEGRAM_OWNER_ID');
  }
  const bin = codexBin(env);
  const model = env.CODEX_MODEL || '';
  if (model && !validModel(model)) throw new Error('CODEX_MODEL');
  const models = env.CODEX_MODELS?.trim()
    ? [...new Set(env.CODEX_MODELS.split(',').map(name => name.trim()))] : [];
  if (models.some(id => !validModel(id)) || (models.length && model && !models.includes(model))) {
    throw new Error('CODEX_MODELS');
  }
  const reviewModel = env.VIDEO_REVIEW_MODEL || '';
  if (reviewModel && (!validModel(reviewModel) || (models.length && !models.includes(reviewModel)))) {
    throw new Error('VIDEO_REVIEW_MODEL');
  }
  const quality = qualityFromEnv(env);
  const video = env.VIDEO_ENABLED || 'false';
  if (!['true', 'false'].includes(video)) throw new Error('VIDEO_ENABLED');
  const dir = resolve(env.BOT_DATA_DIR || join(homedir(), '.local', 'state', 'video-engine'));
  const dataDir = join(dir, token.split(':')[0] + '-' + owner);
  const voice = video === 'true' ? voicePaths(undefined, env) : undefined;
  return {
    token, owner, bin, model, models, reviewModel, quality, runtime: runtimeFromEnv(env), dataDir, video: video === 'true',
    voiceDir: voice?.root, voiceBackend: voice?.backend,
    videoMaxPlans: positiveLimit(env, 'VIDEO_MAX_PLANS', 3, Number.MAX_SAFE_INTEGER),
    videoTotalMinutes: positiveLimit(env, 'VIDEO_TOTAL_MINUTES', 180, 10080),
    videoJobMiB: positiveLimit(env, 'VIDEO_JOB_MIB', 8192, 1048576),
    videoAgentCalls: positiveLimit(env, 'VIDEO_AGENT_CALLS', 200, 10000),
    videoWorkers: positiveLimit(env, 'VIDEO_WORKERS', 1, 4),
    videoQueueLimit: positiveLimit(env, 'VIDEO_QUEUE_LIMIT', 4, 50),
    chatQueueLimit: positiveLimit(env, 'CHAT_QUEUE_LIMIT', 4, 50),
  };
}
