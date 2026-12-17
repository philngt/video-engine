# Telegram cho Video Engine

Bot cá nhân cho **một chủ tài khoản**. Máy chạy server nhận tin nhắn riêng qua [Telegram Bot API](https://core.telegram.org/bots/api#getupdates), gọi [Codex CLI](https://developers.openai.com/codex/noninteractive/) bằng đầu vào chuẩn và chuyển câu trả lời cuối về Telegram. Với `/video`, bot còn kiểm tra và gửi phim. Máy chủ chủ động kết nối ra ngoài bằng long polling. Bạn không cần tên miền, webhook hay cổng HTTP công khai.

Server dùng [phiên đăng nhập Codex](https://developers.openai.com/codex/auth/) của tài khoản hệ điều hành đang chạy bot. Chọn **Sign in with ChatGPT** để sử dụng quyền Codex của tài khoản. Lịch sử Telegram được quản lý riêng trên máy này. Bot không mở hoặc đồng bộ các cuộc trò chuyện trên chatgpt.com. Không dán cookie, mật khẩu hoặc token ChatGPT vào Telegram.

## Chạy lần đầu

Dùng Linux, Node.js 24.2 trở lên và Codex CLI hiện hành. Thử nghiệm trên Node 24.24 với Codex CLI 0.172.0-alpha.2. Server chỉ dùng thư viện tích hợp của Node. Nếu đã cài Codex thì bỏ qua lệnh cài CLI.

```bash
npm install -g @openai/codex
codex login
codex login status
cd video-engine/server
cp -n .env.example .env
chmod 600 .env
```

Trên máy không có trình duyệt, thử `codex login --device-auth` nếu tài khoản hỗ trợ. Đăng nhập bằng đúng người dùng sẽ chạy dịch vụ.

1. Tạo bot riêng bằng `/newbot` với [@BotFather](https://t.me/BotFather). Ghi token vào `TELEGRAM_BOT_TOKEN` trong `.env`. Đừng đưa tệp này lên Git hoặc gửi token cho agent.
2. Điền ID người dùng dạng số vào `TELEGRAM_OWNER_ID`. Nếu chưa biết ID, dừng mọi tiến trình khác đang dùng bot mới rồi chạy `npm run identify`. Trong hai phút, nhắn riêng cho bot dòng `/start` chứa mã mà terminal vừa in. Chép dòng `TELEGRAM_OWNER_ID=...` từ terminal vào `.env`. Công cụ này đọc hàng chờ cập nhật của bot, không cấp quyền tự động. Chỉ dùng khi thiết lập bot riêng.
3. Kiểm tra và chạy ngay trong thư mục `server`.

```bash
npm run check
npm start
```

`check` kiểm tra đăng nhập CLI, danh tính bot và webhook. Lệnh này không gọi model hoặc gửi tin. Nếu đã có webhook, server dừng để bạn xử lý bot cũ. Chỉ chạy một tiến trình cho mỗi token. Để thử kết nối thật, nhắn riêng “Gợi ý một câu mở đầu về AI đi câu cá”, sau đó nhắn “Viết lại câu đó hài hơn”.

## Nạp menu lệnh

Mỗi lần khởi động, server đăng ký tám lệnh và nút **Menu** cho chat riêng của `TELEGRAM_OWNER_ID` rồi đọc lại kết quả qua Telegram. Các nhóm, người dùng khác và menu mặc định trên BotFather giữ nguyên cấu hình. Nếu bot chưa từng được nhắn tin, hãy mở chat riêng và gửi `/start`. Lệnh này cũng nạp lại menu. Bot vẫn nhận lệnh gõ tay nếu Telegram tạm thời từ chối cập nhật.

Có thể đồng bộ riêng trong thư mục `server` khi chưa đăng nhập Codex hoặc đang chạy một tiến trình bot khác dùng cùng cấu hình.

```bash
npm run commands
```

Lệnh trên chỉ gọi API menu, không lấy tin nhắn và không khởi chạy Codex. `npm run check` chỉ đọc trạng thái. Nếu vừa cập nhật mã, khởi động lại tiến trình để bot xử lý được các lệnh mới. Với dịch vụ mẫu, dùng `systemctl --user restart video-engine-bot`. Trong Telegram, mở lại chat, nhấn **Menu** hoặc gõ `/`. Khi chọn `/story` hay `/video` mà chưa có đề bài, hãy trả lời trực tiếp câu hỏi của bot. Tin nhắn bình thường vẫn là hội thoại. `/cancel` hủy cả câu hỏi đang chờ.

## Điều khiển

| Tin nhắn | Kết quả |
| --- | --- |
| Văn bản thông thường | Hỏi đáp, phát triển ý tưởng, sửa lời kể |
| `/story Viết chuyện 45 giây về một robot đi câu` | Dùng các contract ngữ cảnh và kịch bản của Video Engine |
| `/video Dựng theo kịch bản trên, người que, giọng Adam` | Khi đã bật, tạo dự án riêng, chạy mã và gửi MP4 |
| `/model` | Xem và chọn model bằng các nút Telegram |
| `/model <mã>` hoặc `/model default` | Chọn bằng mã hoặc khôi phục mặc định |
| `/status` | Xem việc hiện tại, model đang chạy, model cho yêu cầu mới, số việc chờ và chế độ dựng |
| `/cancel` | Dừng việc đang chạy và bỏ hàng chờ, giữ hội thoại |
| `/new` | Dừng việc, bỏ hàng chờ, xóa lịch sử cục bộ đang dùng |
| `/start` hoặc `/help` | Xem cách dùng. Riêng `/start` còn đồng bộ lại menu |

Chỉ tin nhắn văn bản trực tiếp từ người có đúng ID và cuộc trò chuyện riêng trùng ID đó mới được xử lý. Bot bỏ qua nhóm, bài chuyển tiếp và bot khác. Hãy dán phần nội dung cần làm phim vào tin nhắn. Bot chưa nhận tài liệu hay ảnh đính kèm. Lệnh điều khiển được nhận cả khi đang chờ Codex.

## Chọn model

Gửi `/model` rồi chạm vào nút chứa mã model. Bot dùng [model/list của Codex](https://developers.openai.com/codex/app-server/) qua tiến trình cục bộ để lấy danh sách cho bộ chọn và lưu tạm danh sách trong một phút. Bước này không tạo cuộc hội thoại với model. Quyền sử dụng model thực tế tùy tài khoản và hạn mức. Nếu không lấy được danh sách, bạn vẫn có thể dùng model mặc định.

- Chọn model áp dụng cho các tin nhắn, kịch bản và phim gửi **sau** khi chọn. Mỗi việc giữ model tại lúc vào hàng chờ. Lựa chọn được lưu cùng trạng thái của chủ bot, kể cả sau `/new` hoặc khởi động lại.
- Nếu muốn giới hạn lựa chọn hoặc CLI không hỗ trợ lấy danh sách, đặt `CODEX_MODELS` trong `.env` bằng các mã model hợp lệ của tài khoản, phân cách bằng dấu phẩy, rồi khởi động lại. Khi có danh sách này bot chỉ dùng các mã đã cấu hình và không truy vấn danh sách tự động.
- `/model default` khôi phục `CODEX_MODEL`. Nếu để trống, bot dùng mục đầu tiên trong `CODEX_MODELS` hoặc mặc định của Codex khi cả hai biến trống. Nếu đặt cả hai, `CODEX_MODEL` phải nằm trong danh sách.

## Bật dựng phim

Mặc định `VIDEO_ENABLED=false`. Khi trò chuyện và viết kịch bản, Codex dùng chế độ chỉ đọc, tắt shell và tìm kiếm web. Chỉ bật dựng phim trên tài khoản hệ điều hành riêng, ở máy có đủ CPU, RAM và ổ đĩa cho mã do agent tạo. Quyền này cho phép người điều khiển tài khoản Telegram yêu cầu chạy mã. Chỉ dùng nội dung tin cậy.

1. Cài Python 3, FFmpeg có libx264 và FFprobe có giao thức `fd`. Kiểm tra bằng `ffmpeg -encoders` và `ffprobe -protocols`. Đã kiểm thử phần kiểm tra MP4 với FFmpeg 7.1.6. Máy phải hỗ trợ sandbox của Codex và [permission profiles](https://developers.openai.com/codex/permissions/).
2. Chuẩn bị trước công cụ vẽ và giọng đọc nếu cần. Ví dụ với Python 3.12, chuẩn bị hai thư mục trống `/opt/video-engine/venv` và `/opt/video-engine/models` có quyền ghi cho người cài. Từ thư mục `server`, chạy các lệnh sau khi máy còn có mạng.

```bash
python3.12 -m venv /opt/video-engine/venv
PY=/opt/video-engine/venv/bin/python
SCRIPTS="$(cd ../plugins/video-engine/skills/make-video/scripts && pwd)"
"$PY" -m pip install pillow numpy scipy cairocffi -r "$SCRIPTS/requirements-voice.txt"
"$PY" -m pip install --no-deps vieneu==3.8.7
(
  cd "$(mktemp -d)" || exit 1
  printf '%s\n' 'Xin chào, tôi là Adam.' > lines.txt
  "$PY" "$SCRIPTS/vieneu_tts.py" --voice Adam --models /opt/video-engine/models
  "$PY" "$SCRIPTS/vieneu_tts.py" --offline --voice Adam --models /opt/video-engine/models
)
```

3. Đặt `VIDEO_ENABLED=true` trong `.env`, chạy lại `npm run check` rồi khởi động lại server. Gửi thử `/video Làm phim 5 giây, một chiếc lá rơi, không cần giọng đọc` trước khi giao phim dài.

Mỗi lượt dựng là một thư mục `film-*` mới. Server chép [hướng dẫn chung](../plugins/video-engine/skills/make-video/SKILL.md) vào đó. Agent đọc contract, tạo `film.md`, viết mã riêng cho phim và xuất `final.mp4`. Lệnh dựng chỉ được ghi trong thư mục việc hiện tại. Cấu hình dành quyền đọc tối thiểu của hệ thống, môi trường Python và mô hình cài trước. Lệnh do agent chạy bị tắt mạng. Đừng đặt tệp bí mật trong hai thư mục công cụ. Nếu thiếu sandbox, model, thư viện, phông chữ hay tài nguyên mạng, việc dựng có thể thất bại. Kiểm tra trước khi triển khai dài hạn.

Bot chỉ gửi tệp thường `final.mp4` có video H.264, tối đa 50.000.000 byte. Server kiểm tra cấu trúc MP4, các gói hình bằng FFprobe và chụp lại chính các byte được xác minh trước khi gửi. Kiểm tra này không đánh giá nội dung, độ khớp lời hay chất lượng hình ảnh. Phim quá lớn, thiếu hoặc sai định dạng sẽ được giữ trên máy để xem lại.

## Dữ liệu và vận hành

- `CODEX_BIN` có thể là đường dẫn tuyệt đối đến CLI, mặc định tìm `codex` qua PATH. Để tạo câu trả lời, server chạy `codex exec --ephemeral --ignore-user-config`, tắt việc tự đọc AGENTS.md trong thư mục tạm, không bật MCP từ cấu hình cá nhân, chỉ nhận câu trả lời cuối qua `-o`. Token bot không được truyền trong môi trường con.
- `BOT_DATA_DIR` mặc định là `~/.local/state/video-engine`. Mỗi cặp bot và chủ có thư mục riêng. `session.json` lưu dạng văn bản sáu lượt hoàn tất gần nhất, việc chờ, trạng thái và mốc cập nhật. Dữ liệu phim được giữ tới khi chủ máy dọn thủ công. `/new` không xóa phim hay tin đã gửi trên Telegram.
- Mỗi lúc chạy một việc, tối đa bốn việc chờ. Hết hạn sau 3 phút cho văn bản hoặc 40 phút cho video. Sau khi khởi động lại, bot tiếp tục việc đang chờ, báo việc đã chạy bị gián đoạn và tránh tự chạy lại việc đó. Nếu mất mạng đúng lúc gửi, bot có thể không xác nhận được kết quả. Giới hạn câu trả lời là 12.000 ký tự, chia nhỏ khi cần.
- Để chạy nền bằng systemd của người dùng, đặt repo ở `~/video-engine` hoặc sửa `WorkingDirectory` trong [video-engine-bot.service](video-engine-bot.service). Kiểm tra PATH của Node và Codex, dừng bản đang chạy ở terminal rồi thực hiện các lệnh sau từ thư mục `server`.

```bash
mkdir -p ~/.config/systemd/user
cp video-engine-bot.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now video-engine-bot
journalctl --user -u video-engine-bot -f
```

Dùng `systemctl --user restart video-engine-bot` sau khi đổi cấu hình. Để chạy sau khi đăng xuất, quản trị viên có thể bật linger cho tài khoản dịch vụ.

## Kiểm thử

Chạy `npm test`. Bộ kiểm thử không cần token, mạng hoặc model thật. Nó mô phỏng API Telegram và tiến trình CLI, kiểm tra quyền, khôi phục, hủy, bảo mật đầu vào và luồng từ đề bài tới câu trả lời. Các bài kiểm tra video sinh clip H.264 thật và tự bỏ qua nếu thiếu FFmpeg phù hợp. Chạy `npm run check` rồi nhắn thử vào bot để kiểm tra kết nối thật.
