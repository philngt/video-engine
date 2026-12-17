import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export function tokenFromEnv(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!/^[1-9]\d*:[\w-]{20,}$/.test(token ?? '')) throw new Error('TELEGRAM_BOT_TOKEN');
  return token;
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
  if (model && !/^[a-zA-Z0-9][\w.-]{0,99}$/.test(model)) throw new Error('CODEX_MODEL');
  const video = env.VIDEO_ENABLED || 'false';
  if (!['true', 'false'].includes(video)) throw new Error('VIDEO_ENABLED');
  const dir = resolve(env.BOT_DATA_DIR || join(homedir(), '.local', 'state', 'video-engine'));
  const dataDir = join(dir, token.split(':')[0] + '-' + owner);
  return { token, owner, bin, model, dataDir, video: video === 'true' };
}
