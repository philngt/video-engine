import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkLogin } from './agent.mjs';
import { createBot } from './bot.mjs';
import { configFromEnv } from './config.mjs';
import { menuMatches } from './commands.mjs';
import { openState } from './state.mjs';
import { createTelegram } from './telegram.mjs';

class StartupError extends Error {}

function checkVideoTools() {
  for (const [cmd, arg, match] of [
    ['ffmpeg', '-encoders', /\blibx264\b/], ['ffmpeg', '-protocols', /^\s*fd\s*$/m],
    ['ffprobe', '-protocols', /^\s*fd\s*$/m],
    ['python3', '--version', /^Python 3\./],
  ]) {
    const { status, stdout } = spawnSync(cmd, [arg], {
      encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH },
    });
    if (status !== 0 || !match.test(stdout)) throw new StartupError('Kiểm tra ' + cmd + ' ' + arg + '.');
  }
}

export async function preflight(config, api, signal) {
  if (config.video) checkVideoTools();
  try {
    await checkLogin(config.bin, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
  } catch {
    throw new StartupError('Không xác nhận được Codex. Kiểm tra CODEX_BIN và đăng nhập bằng đúng CLI. Nếu CLI thiếu gói thực thi, chạy npm run setup:codex.');
  }
  let me, info;
  try {
    me = await api.getMe(signal);
    info = await api.getWebhookInfo(signal);
  } catch {
    throw new StartupError('Không kết nối được Telegram. Kiểm tra token và mạng.');
  }
  if (!me?.is_bot || !me.username || String(me.id) !== config.token.split(':')[0] ||
      typeof info?.url !== 'string') throw new StartupError('Thông tin bot không hợp lệ.');
  if (info.url) throw new StartupError('Bot đang dùng webhook. Hãy chọn bot riêng hoặc tắt webhook trước.');
  return me.username;
}

// Leave polling responsive to /cancel while a separate, serial worker calls Codex.
export async function listen({ config, api, username, signal, agent, log = console.warn }) {
  const shutdown = new AbortController();
  const stop = AbortSignal.any([signal, shutdown.signal]);
  const state = openState(config.dataDir);
  const bot = createBot({ config, api, username, state, signal: stop, agent, log,
    fatal: () => shutdown.abort(new Error('Worker stopped')) });
  let delay = 1;
  try {
    await bot.start();
    while (!stop.aborted) {
      let updates;
      try {
        const age = Date.now() - state.data.updatedAt;
        const offset = age > 6 * 86400_000 ? 0 : state.data.offset;
        updates = await api.getUpdates(offset, stop);
        if (updates.length && !offset) state.data.offset = 0;
        delay = 1;
      } catch (error) {
        if (stop.aborted) break;
        if ([401, 403, 404, 409].includes(error.status)) {
          throw new StartupError('Telegram từ chối polling. Kiểm tra token, webhook và tiến trình bot khác.');
        }
        log('Tạm mất kết nối Telegram. Sẽ thử lại.');
        await sleep(1000 * (error.retryAfter || delay), undefined, { signal: stop });
        delay = Math.min(30, 2 * delay);
        continue;
      }
      for (const update of updates) {
        if (stop.aborted) break;
        await bot.accept(update);
      }
    }
    if (shutdown.signal.aborted) throw shutdown.signal.reason;
  } finally {
    shutdown.abort();
    await bot.idle();
  }
}

async function main() {
  process.umask(0o077);
  let config;
  try { config = configFromEnv(); }
  catch (error) { throw new StartupError('Cấu hình thiếu hoặc sai ở biến ' + error.message + '.'); }
  delete process.env.TELEGRAM_BOT_TOKEN;
  const api = createTelegram(config.token);
  const controller = new AbortController();
  for (const name of ['SIGTERM', 'SIGINT']) process.once(name, () => controller.abort());
  try {
    const username = await preflight(config, api, controller.signal);
    if (process.argv.includes('--check')) {
      console.log('Đã kiểm tra đăng nhập Codex, Telegram @' + username + ' và cấu hình polling.');
      const ready = await menuMatches(api, config, controller.signal).catch(() => false);
      console.log(ready ? 'Menu lệnh đã đồng bộ.' : 'Chưa xác nhận được menu. Chạy npm run commands hoặc khởi động bot.');
      return;
    }
    console.log('Đang chạy @' + username + '. Dựng phim ' + (config.video ? 'đã bật.' : 'đang tắt.'));
    await listen({ config, api, username, signal: controller.signal });
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error instanceof StartupError ? error.message : 'Server dừng vì lỗi. Kiểm tra thư mục dữ liệu và cấu hình.');
    process.exitCode = 1;
  });
}
