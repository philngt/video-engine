import { configFromEnv } from './config.mjs';
import { createTelegram } from './telegram.mjs';

export function commands(video) {
  return [
    { command: 'story', description: 'Viết kịch bản từ đề bài' },
    { command: 'video', description: video ? 'Dựng MP4 từ đề bài hoặc ảnh' : 'Dựng phim MP4 (đang tắt)' },
    { command: 'model', description: 'Xem và chọn model cho yêu cầu tiếp theo' },
    { command: 'status', description: 'Xem việc đang chạy và hàng chờ' },
    { command: 'cancel', description: 'Dừng việc và bỏ hàng chờ' },
    { command: 'new', description: 'Dừng việc và mở hội thoại mới' },
    { command: 'help', description: 'Xem cách dùng bot' },
    { command: 'start', description: 'Đồng bộ lại menu và xem hướng dẫn' },
  ];
}

export function helpText(video) {
  return [
    'Nhắn trực tiếp để trò chuyện với Codex.',
    ...commands(video).map(({ command, description }) => '/' + command + ' — ' + description),
    'Chọn lệnh rồi trả lời câu hỏi của bot, hoặc gửi ngay /story Một chú cá đi câu.',
    ...(video ? ['Gửi ảnh có chú thích /video kèm đề bài, hoặc trả lời một ảnh của bạn bằng /video.',
      'Bot duyệt hình bản nháp và bản cuối. Dùng /video --still nếu chủ ý giữ hình tĩnh.',
      'Lời đọc theo ngôn ngữ bạn đang chat. Có thể ghi “đọc bằng tiếng Anh” hoặc dùng /video --silent để bỏ lời.'] : []),
  ].join('\n');
}

export async function menuMatches(api, { owner, video }, signal) {
  const actual = await api.getMyCommands(owner, signal);
  const expected = commands(video);
  return actual.length === expected.length && expected.every(({ command, description }, i) =>
    actual[i]?.command === command && actual[i].description === description) &&
    (await api.getChatMenuButton(owner, signal)).type === 'commands';
}

// Only modify the private owner's scope. Other chats keep their original settings.
export async function syncMenu(api, config, signal) {
  await api.setMyCommands(config.owner, commands(config.video), signal);
  await api.setChatMenuButton(config.owner, signal);
  if (!await menuMatches(api, config, signal)) throw new Error('Menu mismatch');
}

// The menu can be repaired without starting another poller or signing in to Codex.
if (import.meta.main) {
  try {
    const config = configFromEnv();
    const api = createTelegram(config.token);
    await syncMenu(api, config, AbortSignal.timeout(30000));
    console.log('Telegram đã xác nhận nút Menu và các lệnh ' +
      commands(config.video).map(c => '/' + c.command).join(', '));
  } catch {
    console.error('Chưa xác nhận được menu. Kiểm tra token và TELEGRAM_OWNER_ID, nhắn /start cho bot rồi thử lại.');
    process.exitCode = 1;
  }
}
