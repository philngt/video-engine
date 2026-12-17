import { randomBytes } from 'node:crypto';
import { tokenFromEnv } from './config.mjs';
import { createTelegram } from './telegram.mjs';

// Bootstrap a fresh bot before starting the server. No automatic enrollment.
export async function identify(api, print = console.log) {
  const signal = AbortSignal.timeout(120000);
  const me = await api.getMe(signal);
  if ((await api.getWebhookInfo(signal)).url) throw new Error('Webhook');
  const phrase = '/start ' + randomBytes(12).toString('hex');
  print('Trong 2 phút, nhắn riêng cho @' + me.username + ' đúng dòng sau');
  print(phrase);
  let offset = 0;
  while (!signal.aborted) {
    for (const { update_id, message } of await api.getUpdates(offset, signal)) {
      offset = update_id + 1;
      if (message?.text === phrase && !message.forward_origin && !message.via_bot &&
          message.chat?.type === 'private' && message.from?.is_bot === false &&
          message.from.id === message.chat.id) return message.from.id;
    }
  }
  throw new Error('Timeout');
}

if (import.meta.main) {
  try {
    const id = await identify(createTelegram(tokenFromEnv()));
    console.log('TELEGRAM_OWNER_ID=' + id);
  } catch {
    console.error('Không lấy được ID. Kiểm tra token, webhook và dừng bot trước khi thử lại.');
    process.exitCode = 1;
  }
}
