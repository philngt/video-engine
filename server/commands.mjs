import { configFromEnv } from './config.mjs';
import { visualSummary } from './profile.mjs';
import { createTelegram } from './telegram.mjs';

export function commands(video, admin = true) {
  return [
    { command: 'story', description: 'Viết kịch bản từ đề bài' },
    ...(admin || video ? [{ command: 'video', description: video ? 'Dựng MP4 từ đề bài hoặc ảnh' : 'Dựng phim MP4 (đang tắt)' }] : []),
    { command: 'model', description: 'Xem và chọn model cho yêu cầu tiếp theo' },
    { command: 'profile', description: 'Để agent tự chọn phong cách hoặc chọn cố định' },
    { command: 'queue', description: 'Xem mã, thứ tự và tiến độ từng việc' },
    { command: 'status', description: 'Xem tình trạng bot và hai hàng chờ' },
    { command: 'cancel', description: 'Hủy tất cả hoặc thêm mã để hủy một việc' },
    { command: 'retry', description: 'Nhập mã để chạy lại việc lỗi, đã hủy hoặc bị gián đoạn' },
    { command: 'new', description: 'Hủy tất cả, xóa lịch sử và mở hội thoại mới' },
    { command: 'help', description: 'Xem cách dùng bot' },
    { command: 'start', description: 'Đồng bộ lại menu và xem hướng dẫn' },
    { command: 'id', description: 'Xem ID Telegram của bạn' },
    ...(admin ? [
      { command: 'adduser', description: 'Thêm hoặc đổi quyền bằng ID Telegram' },
      { command: 'users', description: 'Xem thành viên và quyền sử dụng' },
      { command: 'removeuser', description: 'Thu hồi quyền theo ID Telegram' },
    ] : []),
  ];
}

export function helpText(video, admin = true, profile) {
  return [
    'Nhắn trực tiếp để trò chuyện với Codex.',
    ...commands(video, admin).map(({ command, description }) => '/' + command + ' — ' + description),
    ...(admin ? ['Người được mời nhắn /id cho bot. Dùng /adduser <ID> để cấp quyền chat và viết kịch bản. ' +
      'Dùng /adduser <ID> video để cho phép cả dựng phim, /adduser <ID> chat để tắt quyền dựng, /removeuser <ID> để thu hồi.'] : []),
    'Chọn lệnh rồi trả lời câu hỏi của bot, hoặc gửi ngay /story Một chú cá đi câu.',
    visualSummary(profile),
    'Dùng /profile auto để tự chọn theo nội dung hoặc đặt riêng một lần, ví dụ /story --profile storytime Một chú cá đi câu.',
    'Xem mã bằng /queue. Ví dụ, /cancel 12 chỉ hủy việc số 12. Gõ /cancel không kèm mã sẽ hủy tất cả.',
    'Dùng /retry 12 để chạy lại việc số 12 nếu việc đó lỗi, đã hủy hoặc bị gián đoạn.',
    ...(video ? ['Gửi ảnh có chú thích /video kèm đề bài, hoặc trả lời một ảnh của bạn bằng /video.',
      'Bot tự đổi cách dựng nếu sửa chưa đạt và chỉ gửi phim đã duyệt. Xem tiến độ bằng /queue hoặc dừng bằng /cancel <mã>.',
      'Dùng /video --story 12 hoặc trả lời tin kịch bản của bot bằng /video để dựng từ toàn bộ kịch bản.',
      'Dùng /video --edit 15 Đổi cảnh cuối hoặc trả lời phim của bot bằng /video Đổi cảnh cuối. Bản cũ được giữ nguyên.',
      'Mã dự án chỉ dùng trong hội thoại này. /new xóa liên kết dự án, các tệp phim vẫn nằm trên máy chủ.',
      'Tin nhắn và /story dùng chung hàng chờ riêng, bạn có thể trò chuyện khi bot đang dựng phim.',
      'Dùng /video --documentary kèm chủ đề và thời lượng để dựng nhiều chương. Bot gửi bản xem thử, xem vị trí bản đầy đủ bằng /queue.',
      'Dùng /video --profile cinematic kèm đề bài để đổi phong cách cho một phim.',
      'Bot duyệt hình bản nháp và bản cuối. Dùng /video --still nếu chủ ý giữ hình tĩnh.',
      'Lời đọc theo ngôn ngữ bạn đang chat. Có thể ghi “đọc bằng tiếng Anh” hoặc dùng /video --silent để bỏ lời.'] : []),
  ].join('\n');
}

export async function menuMatches(api, { owner, video }, signal, chatId = owner) {
  const actual = await api.getMyCommands(chatId, signal);
  const expected = commands(video, chatId === owner);
  return actual.length === expected.length && expected.every(({ command, description }, i) =>
    actual[i]?.command === command && actual[i].description === description) &&
    (await api.getChatMenuButton(chatId, signal)).type === 'commands';
}

// Keep administrator commands out of individual member scopes.
export async function syncMenu(api, config, signal, chatId = config.owner) {
  await api.setMyCommands(chatId, commands(config.video, chatId === config.owner), signal);
  await api.setChatMenuButton(chatId, signal);
  if (!await menuMatches(api, config, signal, chatId)) throw new Error('Menu mismatch');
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
