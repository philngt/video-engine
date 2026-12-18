import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { voicePaths } from './voice.mjs';

export function tokenFromEnv(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!/^[1-9]\d*:[\w-]{20,}$/.test(token ?? '')) throw new Error('TELEGRAM_BOT_TOKEN');
  return token;
}

export function validModel(value) {
  return typeof value === 'string' && value !== 'default' && /^[a-zA-Z0-9][\w.-]{0,99}$/.test(value);
}

export function configFromEnv(env = process.env) {
  const token = tokenFromEnv(env);
  const owner = Number(env.TELEGRAM_OWNER_ID);
  if (!/^[1-9]\d*$/.test(env.TELEGRAM_OWNER_ID ?? '') || !Number.isSafeInteger(owner)) {
    throw new Error('TELEGRAM_OWNER_ID');
  }
  const bin = env.CODEX_BIN || 'codex';
  if (bin !== 'codex' && !isAbsolute(bin)) throw new Error('CODEX_BIN');
  const model = env.CODEX_MODEL || '';
  if (model && !validModel(model)) throw new Error('CODEX_MODEL');
  const models = env.CODEX_MODELS?.trim()
    ? [...new Set(env.CODEX_MODELS.split(',').map(name => name.trim()))] : [];
  if (models.some(id => !validModel(id)) || (models.length && model && !models.includes(model))) {
    throw new Error('CODEX_MODELS');
  }
  const video = env.VIDEO_ENABLED || 'false';
  if (!['true', 'false'].includes(video)) throw new Error('VIDEO_ENABLED');
  const dir = resolve(env.BOT_DATA_DIR || join(homedir(), '.local', 'state', 'video-engine'));
  const dataDir = join(dir, token.split(':')[0] + '-' + owner);
  const voiceDir = video === 'true' ? voicePaths(undefined, env).root : undefined;
  return { token, owner, bin, model, models, dataDir, video: video === 'true', voiceDir };
}
