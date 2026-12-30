# Telegram cho Video Engine

Bot có **một chủ tài khoản** và các thành viên do chủ bot cấp quyền. Máy chạy server nhận tin nhắn riêng qua [Telegram Bot API](https://core.telegram.org/bots/api#getupdates), gọi [Codex CLI](https://developers.openai.com/codex/noninteractive/) bằng đầu vào chuẩn và trả lời bằng văn bản khi chat hoặc viết kịch bản. Với `/video`, bot chỉ gửi MP4 đã duyệt. Máy chủ chủ động kết nối ra ngoài bằng long polling. Bạn không cần tên miền, webhook hay cổng HTTP công khai.

Server dùng [phiên đăng nhập Codex](https://developers.openai.com/codex/auth/) của tài khoản hệ điều hành đang chạy bot. Chọn **Sign in with ChatGPT** để sử dụng quyền Codex của tài khoản. Lịch sử Telegram được quản lý riêng trên máy này. Bot không mở hoặc đồng bộ các cuộc trò chuyện trên chatgpt.com. Không dán cookie, mật khẩu hoặc token ChatGPT vào Telegram.

## Chiến lược kênh

Bot mặc định hướng đến người xem phổ thông. Xem [cách rà từ khó, kiểm tra lời dẫn và đo mức hiểu](strategy/README.md#kiểm-tra-mức-hiểu).

Chủ bot có thể cấu hình `VIDEO_STRATEGY_FILE`, `VIDEO_CHANNEL_PROFILE`, `VIDEO_STRATEGY_SERIES` và `VIDEO_CHANNEL_HISTORY`. Xem [cách đặt 7 nhóm chiến lược, thử nghiệm và đo lại](strategy/README.md). Đặt `--series` và `--video-id` trước các cờ khác, ngay sau `--documentary` nếu dùng. Các mã chỉ chọn mục đã cấu hình.

```text
/story --series gioi-han-ai --video-id ai-cho-dien Điều gì giữ chân một trung tâm dữ liệu?
/video --documentary --series gioi-han-ai --video-id ai-cho-dien --story 1
```

## Phim nhiều chương

Mỗi đoạn có nhãn dữ kiện kèm mã nguồn, giả thuyết hoặc hư cấu. Bot đối chiếu lời và nội dung hình dự kiến với bản ghi nguồn trước khi dựng. Xem [cách kiểm tra từng nhận định](documentary/README.md#dữ-kiện-giả-thuyết-và-hư-cấu) và hồ sơ `release/evidence.json` trước khi phát hành.

Với `/video --documentary`, bot lập đề cương, dựng và duyệt từng đoạn rồi ghép phim. Telegram nhận một MP4 xem thử tối đa 180 giây. Dùng `/queue` để xem đường dẫn bản đầy đủ trên máy chủ. Giới hạn dung lượng phim ngắn áp dụng cho từng đoạn và bản xem thử. Bản đầy đủ có thể vượt 50 MB. Xem [cấu hình, ví dụ và cách phục hồi](documentary/README.md). Lệnh `/video` thông thường giữ cách giao phim hiện có.

## Chạy lần đầu

Dùng Linux với Node.js nhánh 22 từ 22.22.0 hoặc Node.js từ 24.2.0. Đã chạy kiểm thử trên Node 22.22.0 và 24.24.0. Server chỉ dùng thư viện tích hợp của Node. Nếu đã cài Codex thì bỏ qua lệnh cài CLI.

```bash
npm install -g --include=optional @openai/codex
codex login
codex login status
cd video-engine/server
cp -n .env.example .env
chmod 600 .env
```

Trên máy không có trình duyệt, thử `codex login --device-auth` nếu tài khoản hỗ trợ. Đăng nhập bằng đúng người dùng sẽ chạy dịch vụ.

1. Tạo bot riêng bằng `/newbot` với [@BotFather](https://t.me/BotFather). Ghi token vào `TELEGRAM_BOT_TOKEN` trong `.env`. Đừng đưa tệp này lên Git hoặc gửi token cho agent.
2. Điền ID người dùng dạng số vào `TELEGRAM_OWNER_ID`. Nếu chưa biết ID, dừng mọi tiến trình khác đang dùng bot mới rồi chạy `npm run identify`. Trong hai phút, nhắn riêng cho bot dòng `/start` chứa mã mà terminal vừa in. Chép dòng `TELEGRAM_OWNER_ID=...` từ terminal vào `.env`. Công cụ này đọc hàng chờ cập nhật của bot, không cấp quyền tự động. Chỉ dùng khi thiết lập bot riêng.
3. Chọn [quyền tra cứu](#tự-tra-cứu-và-kiểm-chứng) trong `.env`. Mặc định bot có thể tìm trên web cho `/story` và `/video`. Đặt `VIDEO_RESEARCH=off` để ngăn tra cứu ngoài. Bot vẫn dùng Codex để xử lý yêu cầu.
4. Kiểm tra và chạy ngay trong thư mục `server`.

```bash
npm run check
npm start
```

`check` kiểm tra đăng nhập CLI, danh tính bot và webhook. Lệnh này không gọi model hoặc gửi tin. Nếu đã có webhook, server dừng để bạn xử lý bot cũ. Chỉ chạy một tiến trình cho mỗi token. Để thử kết nối thật, nhắn riêng “Gợi ý một câu mở đầu về AI đi câu cá”, sau đó nhắn “Viết lại câu đó hài hơn”.

## Sửa lỗi khởi chạy Codex

Nếu Adam đã tạo được hai tệp WAV và bước sandbox báo `Missing optional dependency @openai/codex-...`, hãy sửa bản cài CLI. Dòng `codex.js:113:20` chỉ là một vị trí trong mã của một số phiên bản. Xem dòng `Error` đầu tiên để xác nhận nguyên nhân.

Trong `server`, chạy bằng tài khoản vận hành bot. Lệnh sau tải Codex CLI 0.179.0 cùng gói thực thi cho nền tảng hiện tại vào `.codex-cli/`. Lệnh chỉ đánh dấu bản cài dùng được sau khi chạy thành công `--version`. Bản cài toàn hệ thống, dữ liệu đăng nhập và mô hình Adam được giữ nguyên.

```bash
npm run setup:codex
npm run check:voice -- --sandbox
npm run check
```

Lệnh thử sandbox in ra đường dẫn CLI. Bot và lệnh kiểm tra ưu tiên `CODEX_BIN` trong môi trường, kế đến là CLI riêng đã xác minh, cuối cùng tìm `codex` qua PATH. Nếu `CODEX_BIN` trỏ tới bản hỏng, bỏ dòng đó trong `.env` và gỡ giá trị đã xuất trong shell hoặc dịch vụ. Muốn chỉ định bản có sẵn, dùng đường dẫn tuyệt đối tới tệp thực thi. Sau khi thay đổi, khởi động lại bot.

Nếu chưa đăng nhập, chạy `./.codex-cli/node_modules/.bin/codex login` khi dùng bản riêng. Với lỗi `bwrap`, CLI đã khởi động và lỗi xảy ra khi chuẩn bị sandbox. Giữ nguyên giới hạn quyền và xem thông báo cụ thể của hệ điều hành.

## Quản lý thành viên

Mặc định chỉ ID trong `TELEGRAM_OWNER_ID` dùng được bot. Để mời người khác, nhờ họ **nhắn riêng** `/id` hoặc `/start` cho bot rồi gửi lại ID số cho bạn. Xác nhận ID với đúng người trước khi cấp quyền. Người chưa được mời chỉ nhận được ID của chính họ và hướng dẫn xin quyền. Bot không dùng tên hiển thị, username hay tin chuyển tiếp để xác định người dùng.

Trong chat riêng với bot, **chỉ chủ bot** có thể dùng các lệnh sau. Thay `123456789` bằng ID của người được mời.

| Lệnh | Kết quả |
| --- | --- |
| `/adduser 123456789` | Cấp quyền chat, chọn model, chọn phong cách và viết kịch bản. Nếu đã có quyền, bot giữ nguyên mức hiện tại. |
| `/adduser 123456789 video` | Cho phép thêm `/video` và gửi ảnh để dựng phim khi máy chủ bật `VIDEO_ENABLED=true`. |
| `/adduser 123456789 chat` | Giữ quyền chat và kịch bản, hủy các phim đang chạy hoặc đang chờ của người này và chặn thử lại phim. |
| `/users` | Xem danh sách ID và mức quyền. |
| `/removeuser 123456789` | Thu hồi quyền, hủy các việc đang xử lý hoặc đang chờ và xóa phiên của người này. Khi được thêm lại, họ bắt đầu từ phiên mới. |

Bạn cũng có thể nhấn `/adduser` hoặc `/removeuser` trong menu rồi trả lời trực tiếp câu hỏi của bot bằng ID và mức quyền nếu cần. Bot lưu thay đổi ngay, không cần sửa `.env` hay khởi động lại. Việc cập nhật menu có thể chậm hơn. Người được mời có thể gửi `/start` để nạp lại menu. Bot không chủ động gửi tin mời.

Từng người có lịch sử, model, mã việc, danh sách tác vụ và tín hiệu đang nhập riêng. `/queue`, `/retry`, `/cancel` và `/new` chỉ tác động lên phiên của người gửi. Mọi người dùng chung tài nguyên VPS và hạn mức của tài khoản Codex chạy bot. Chỉ cấp quyền `video` cho người bạn tin tưởng vì agent có thể chạy mã dựng phim trong sandbox. Thu hồi quyền không xóa tin nhắn đã gửi trên Telegram hay thư mục phim trên máy chủ.

## Nâng cấp server

Từ bản 0.12, `VIDEO_RESEARCH` mặc định là `web` nếu chưa đặt hoặc để trống. **Cấu hình cũ `links` hoặc `off` vẫn có hiệu lực sau khi cập nhật.** Để bot tự tìm nguồn khi người dùng chỉ gửi chủ đề, đổi dòng đó thành `VIDEO_RESEARCH=web` trong `server/.env` trước khi khởi động lại. Không chép đè tệp cấu hình hiện có. Giữ nguyên thư mục dữ liệu.

Kiểm tra [quyền công cụ](#quyền-công-cụ-và-mức-suy-luận), nhất là với bot dùng chung. `VIDEO_TIMEOUT_MINUTES` áp dụng cho từng phương án. Khi để trống `VIDEO_MAX_PLANS`, bot dùng tối đa ba phương án. Xem [các giới hạn chung của một việc](OPERATIONS.md) trước khi nâng cấp. Chờ tác vụ đang chạy hoàn tất rồi cập nhật bằng tài khoản chạy dịch vụ mẫu.

```bash
cd ~/video-engine
git pull --ff-only
systemctl --user restart video-engine-bot
```

## Nạp menu lệnh

Khi khởi động, server đăng ký lệnh và nút **Menu** cho chat riêng của `TELEGRAM_OWNER_ID` rồi đọc lại kết quả qua Telegram. Mỗi thành viên có menu riêng theo quyền, đồng bộ khi được cấp quyền hoặc khi bắt đầu trò chuyện. Các nhóm và menu mặc định trên BotFather giữ nguyên cấu hình. Nếu bot chưa từng được nhắn tin, hãy mở chat riêng và gửi `/start`. Lệnh này cũng nạp lại menu. Bot vẫn nhận lệnh gõ tay nếu Telegram tạm thời từ chối cập nhật.

Có thể đồng bộ riêng menu chủ bot trong thư mục `server` khi chưa đăng nhập Codex hoặc đang chạy một tiến trình bot khác dùng cùng cấu hình.

```bash
npm run commands
```

Lệnh trên chỉ gọi API menu, không lấy tin nhắn và không khởi chạy Codex. `npm run check` chỉ đọc trạng thái. Nếu vừa cập nhật mã, khởi động lại tiến trình để bot xử lý được các lệnh mới. Với dịch vụ mẫu, dùng `systemctl --user restart video-engine-bot`. Trong Telegram, mở lại chat, nhấn **Menu** hoặc gõ `/`. Khi chọn `/story` hay `/video` mà chưa có đề bài, hãy trả lời trực tiếp câu hỏi của bot. Tin nhắn bình thường vẫn là hội thoại. `/cancel` hủy cả câu hỏi đang chờ.

## Điều khiển

| Tin nhắn | Kết quả |
| --- | --- |
| Văn bản thông thường | Hỏi đáp, phát triển ý tưởng, sửa lời kể |
| `/story Viết chuyện 45 giây về một robot đi câu` | Dùng các contract ngữ cảnh và kịch bản của Video Engine |
| `/video Dựng theo kịch bản trên, giọng Adam` | Khi đã bật, tạo dự án riêng, chạy mã và gửi MP4 |
| `/profile` | Xem chế độ hiện tại, chọn tự động, tự thiết kế hoặc một trong năm mẫu |
| `/profile <mã>` hoặc `/profile default` | Đổi phong cách cho các yêu cầu mới hoặc khôi phục mặc định |
| `/model` | Xem và chọn model bằng các nút Telegram |
| `/model <mã>` hoặc `/model default` | Chọn bằng mã hoặc khôi phục mặc định |
| `/queue` | Xem từng mã, thứ tự chờ, bước đang thực hiện, model, thời gian chạy và các việc gần đây |
| `/cancel 12` | Chỉ hủy việc #12, kể cả khi đang chờ |
| `/retry 12` | Đưa việc #12 đã lỗi, bị hủy hoặc gián đoạn trở lại hàng chờ với mã mới |
| `/status` | Xem việc hiện tại, model đang chạy, model cho yêu cầu mới, số việc chờ và chế độ dựng |
| `/cancel` | Hủy mọi việc đang chạy và chờ ở cả hai hàng, giữ hội thoại |
| `/new` | Hủy hết, xóa lịch sử và danh sách việc có thể thử lại, giữ model đã chọn |
| `/start` hoặc `/help` | Xem cách dùng. Riêng `/start` còn đồng bộ lại menu |

Bot kiểm tra ID người gửi trùng với ID cuộc trò chuyện riêng trước khi xử lý. Bot bỏ qua nhóm, bài chuyển tiếp và bot khác. Lệnh điều khiển được nhận cả khi đang chờ Codex.

## Hàng chờ và tiến độ

Mỗi bot chạy trong một tiến trình. Tin nhắn và `/story` được xử lý lần lượt để giữ mạch trò chuyện. Hàng video độc lập nên bạn có thể nhắn tiếp khi một phim đang dựng. Bot luân phiên giữa những người có việc sẵn sàng trong cùng loại hàng chờ. Giới hạn số luồng và độ dài hàng chờ áp dụng chung cho cả bot. Mã việc và vị trí khi chờ tính riêng trong từng cuộc trò chuyện. Nếu có nhiều luồng dựng, phim hoàn thành trước được gửi trước.

Khi sửa phim vẫn chưa đạt, bot [tự đổi phương án dựng](#tự-đổi-phương-án-dựng) dưới cùng mã việc. Bạn không cần gõ `/retry` cho từng phương án. Bạn chỉ nhận **một MP4 đã duyệt**, không kèm chú thích, tin xếp hàng, tiến độ, báo lỗi hay lời tổng kết. Gửi `/queue` để xem phương án đang chạy, thời gian chờ thử tiếp hoặc lý do nếu bot phải dừng. Trước khi nhận việc, bot vẫn hỏi đề bài còn thiếu hoặc giải thích khi không thể nhận yêu cầu, ví dụ khi hàng chờ đã đầy.

- Gửi `/queue` để xem bước hiện tại của mỗi việc, gồm xử lý ảnh, tra cứu, đánh giá nguồn, dựng mẫu nhân vật nếu có, dựng nháp, kiểm tra, duyệt, sửa, dựng bản cuối và gửi. Hiện bước thực tế thay vì đoán phần trăm. Số giây tính từ lúc bắt đầu phương án đang chạy.
- Trong lúc làm việc bot gửi tín hiệu Telegram đang nhập. Khi có một hoặc nhiều phim đang tải lên, bot ưu tiên tín hiệu tải video. Các luồng dùng chung một nhịp báo. Nếu Telegram giới hạn tần suất, tín hiệu có thể tạm ngắt, công việc vẫn tiếp tục.
- Trong từng hàng của một người, việc sẵn sàng trước được lấy theo thứ tự gửi. Phim dùng lịch sử tại lúc xếp hàng. Với yêu cầu như `/video Dựng theo kịch bản trên` lúc `/story` đang viết, bot chờ kịch bản rồi mới dựng. Phim độc lập có thể chạy trong lúc đó. Nếu kịch bản bị gián đoạn, hoàn thành lại kịch bản trước khi thử lại phim.
- `/cancel 12` và `/cancel #12` đều hủy riêng việc số 12. Chỉ dùng `/cancel` khi cần dừng tất cả. Hủy không thu hồi video đã gửi.
- `/retry 12` tạo lượt mới ở cuối hàng, dùng lại đề bài, model và mã ảnh nếu còn. Với việc đã khởi chạy, bot dùng lại ngữ cảnh ban đầu. Mỗi mã chỉ được chạy lại một lần. Nếu tiếp tục lỗi, dùng mã mới. Không chạy lại việc đang chờ, đang chạy hoặc đã gửi phim thành công. Nếu model bị gỡ hoặc ảnh không còn tải được, hãy gửi yêu cầu mới.
- Khi khởi động lại, bot tiếp tục việc đang chờ và các phương án thay thế đang dựng dở nếu chưa bắt đầu gửi phim. Các việc khác đang chạy chuyển sang trạng thái gián đoạn để bạn chủ động thử lại. Hãy xem phim đã đến hay chưa trước khi thử lại nếu mất kết nối lúc gửi. Danh sách gần đây giữ tối đa 20 việc kết thúc. Bản 0.5 chuyển hàng cũ sang hai hàng khi đọc `session.json`. Việc đang chạy từ bản 0.4 chỉ có tên loại trong dữ liệu cũ nên cần gửi lại đề bài.

Tuỳ chọn trong `.env` dùng sau khi khởi động lại tiến trình

| Biến | Mặc định | Giới hạn |
| --- | --- | --- |
| `VIDEO_WORKERS` | 1 | 1–4 video chạy đồng thời |
| `VIDEO_QUEUE_LIMIT` | 4 | 1–50 video chờ, không tính việc đang chạy |
| `CHAT_QUEUE_LIMIT` | 4 | 1–50 việc chat hoặc viết kịch bản chờ, ngoài một việc đang chạy |

Ví dụ cấu hình hai phim đồng thời và tám phim chờ khi máy có đủ tài nguyên

```dotenv
VIDEO_WORKERS=2
VIDEO_QUEUE_LIMIT=8
CHAT_QUEUE_LIMIT=4
```

Tăng số luồng dựng sẽ dùng thêm RAM, CPU, ổ đĩa và hạn mức Codex cùng lúc. Nên theo dõi tài nguyên của VPS khi tăng dần. Giữ một tiến trình đọc Telegram cho mỗi token.

## Dựng tiếp và sửa một phim

| Cách gửi | Kết quả |
| --- | --- |
| `/video --documentary --story 12` | Tạo phim nhiều chương từ kịch bản số 12. Có thể thay `--story 12` bằng đề bài. |
| `/video --story 12` | Dựng từ toàn văn kịch bản số 12, kể cả khi đã ra khỏi sáu lượt gần nhất. Nếu đang viết, bot chờ kịch bản này. |
| `/video --edit 15 Chỉ đổi màu áo và giữ lời đọc` | Tạo bản sửa từ phim số 15 đã giao. Mỗi lần sửa có mã mới. |
| Trả lời một tin kịch bản của bot bằng `/video` | Chọn đúng kịch bản, kể cả khi được chia thành nhiều tin. |
| Trả lời video của bot bằng `/video Thêm một khoảng lặng ở cuối` | Sửa phim được trả lời. Có thể kèm `--profile`, `--silent` hoặc `--still`. |

Mã trong `/queue` thuộc về cuộc trò chuyện của bạn. Mã tường minh ưu tiên hơn tin trả lời. Dùng một trong hai cờ `--story` hoặc `--edit` ở đầu đề bài, sau `--documentary` nếu có. Bot lưu thông tin liên kết trong `session.json`. Sau `/new` hoặc thu hồi quyền, không thể dùng lại liên kết cũ. Dữ liệu từ trước bản 0.10 chỉ khôi phục được khi còn bản ghi phù hợp.

Bản sửa cần thư mục phim gốc còn trên máy và có `film.md`. Bot chép mã, tư liệu, bản thu vào thư mục mới trước khi dựng. Bot bỏ qua tệp ẩn, bộ công cụ, thư mục frame tạm, ảnh tham chiếu riêng, bản duyệt và MP4 đầu ra cũ. Tệp liên kết và tệp đặc biệt bị từ chối. Giới hạn mỗi lần sao chép là 1 GiB, 8.192 mục, sâu 12 cấp. Nếu cần đọc lại ảnh riêng, trả lời ảnh của bạn bằng `/video --edit 15 ...`. Mỗi bản sửa phải duyệt lại mẫu khi có vai diễn, rồi duyệt nháp và bản cuối.

## Dựng phim từ ảnh

Chọn model đọc được ảnh bằng `/model`. Bạn có thể dùng một trong ba cách sau khi đã bật dựng phim.

| Thao tác trên Telegram | Ví dụ |
| --- | --- |
| Gửi ảnh và viết lệnh trong chú thích | `/video Dựa trên đoạn chat này, dựng phim hài 30 giây, cà khịa nhẹ và giấu tên tài khoản.` |
| Trả lời trực tiếp ảnh đã tự gửi | `/video Kể lại tình huống trong ảnh theo góc nhìn con mèo.` |
| Nhắn `/video` trước | Trả lời đúng câu hỏi của bot bằng ảnh. Có thể thêm đề bài vào chú thích. |

Mỗi yêu cầu nhận một ảnh hoặc một tệp ảnh JPEG, PNG hay WebP tĩnh, tối đa 10 MB và 24 triệu điểm ảnh. Chọn gửi dạng tệp nếu cần đọc chữ nhỏ. Nếu gửi album, hãy trả lời riêng một ảnh bằng lệnh. Gửi ảnh thường ngoài luồng trên chỉ hiện hướng dẫn. Bot không tự chọn ảnh gần nhất. Muốn sửa theo cùng ảnh, hãy trả lời lại ảnh đó.

Khi đến lượt, bot dùng [getFile](https://core.telegram.org/bots/api#getfile) tải ảnh rồi dùng FFmpeg chuyển thành PNG, cạnh dài tối đa 2400 px. Ảnh được đưa cho model qua `codex exec --image`. Chỉ gửi nội dung mà bạn đồng ý cho model xử lý. Chữ trong ảnh là tư liệu. Agent được hướng dẫn bỏ thông tin riêng tư thừa và báo khi không đọc được ảnh. Tên tệp, đường dẫn tải, token và mã ảnh Telegram không được đưa cho agent.

Bot giữ `file_id` trong hàng chờ, việc đang chạy và bản ghi còn có thể thử lại. Bot bỏ mã ảnh khỏi bản ghi cũ sau khi chuyển sang lượt mới hoặc gửi phim thành công. Bot xóa `reference.png` khi kết thúc, kể cả khi hủy hoặc gặp lỗi trong quá trình xử lý. Khi máy bị tắt đột ngột, cần kiểm tra lại thư mục phim. Lịch sử vẫn giữ đề bài và lời trả lời. Các chi tiết từ ảnh có thể xuất hiện trong hồ sơ, mã, phim hoặc câu trả lời. Xóa tệp tham chiếu không xóa những dữ liệu này hay ảnh trên Telegram.

## Chọn phong cách

Từ bản 0.10, cứ gửi `/story` hoặc `/video` kèm đề bài. Khi chưa có lựa chọn cố định, agent [tự chọn phong cách](../plugins/video-engine/skills/make-video/references/contracts/profile-selection.md) từ nội dung, mục đích kể chuyện, ngữ cảnh liên quan và ảnh gửi kèm. Ví dụ, cùng chủ đề AI, một bản tin phân tích có thể hợp `editorial`, còn một giai thoại hài có thể hợp `storytime`.

Nhắn `/profile` trong chat riêng rồi chạm vào một nút. Bot lưu lựa chọn theo từng người, độc lập với `/model`. Mọi thành viên được viết kịch bản đều có thể chọn phong cách. Quyền dựng phim vẫn do chủ bot quản lý.

| Chọn bằng lệnh | Gợi ý sử dụng |
| --- | --- |
| `/profile custom` | Agent tự thiết kế theo mục tiêu hoặc kết hợp nhiều phong cách. |
| `/profile auto` | **Mặc định.** Agent chọn lại cho mỗi đề bài. `/profile default` cũng khôi phục chế độ này. |
| `/profile slice-of-life` | Hoạt hình đời thường, nhân vật đúng tuổi, diễn xuất tự nhiên, hợp chuyện công sở và hài tỉnh bơ. |
| `/profile editorial` | Minh họa báo chí, mảng hình và màu nhấn để kể chuyện công nghệ, kinh tế, tin tức. |
| `/profile storytime` | Nét vẽ tay, biểu cảm rõ, kể chuyện cá nhân và giấu cú chốt đến đúng nhịp. |
| `/profile paper-cutout` | Giấy cắt nhiều lớp, khớp xoay và bóng đổ. Hợp giải thích quy trình, nhất là khi model khó dàn chuyển động phức tạp. |
| `/profile cinematic` | Ánh sáng điện ảnh, dàn lớp có chiều sâu, nhịp chậm cho câu chuyện cảm xúc hoặc lịch sử. |

- `/status` và `/help` hiển thị chế độ hiện tại. Lựa chọn cố định từ bản 0.8 được giữ nguyên, kể cả `/profile slice-of-life`. Để chuyển sang tự động, nhắn `/profile auto`. Bot giữ tùy chọn qua `/new` và khi khởi động lại. Thu hồi quyền xóa tùy chọn của thành viên đó.
- Chế độ được lưu lúc xếp hàng. `--profile` riêng cho tác vụ ưu tiên hơn lựa chọn của phiên. Ví dụ, khi đã cố định `cinematic`, gửi `/video --profile auto Chuyện Tính nhờ AI đoán vé số` để agent chọn riêng cho phim đó. Với mã cố định, agent giữ mã và vẫn lập phương án về cách kể, hình ảnh, nhịp, lời, công cụ và tiêu chí duyệt.
- Mỗi kịch bản hoặc phim mới dùng một lượt Codex riêng ở chế độ chỉ đọc sau khi ảnh và kịch bản cần thiết đã sẵn sàng. Khi nối tiếp kịch bản, agent nhận cả mã phong cách của kịch bản nếu có và ưu tiên giữ mã ấy khi đề bài không yêu cầu đổi. Nếu lượt chọn lỗi, quá 60 giây cho kịch bản hoặc 120 giây cho phim hoặc trả mã không hợp lệ, bot giữ lựa chọn cố định, dùng phong cách đã liên kết hoặc dự phòng bằng `slice-of-life`. Nhắn tin thường không tốn lượt chọn.
- Khi chưa quyết định, `/queue` hiển thị `auto`. Khi agent chọn xong, bot lưu mã phong cách và hiển thị trong `/queue`. Các lượt sửa và duyệt trong một phương án giữ nguyên mã đã chốt. Khi tự đổi phương án, bot có thể chọn phong cách mới nếu bạn dùng `auto`. Phong cách cố định vẫn được giữ. Nếu tác vụ bị hủy trước khi có kết quả chọn, khi thử lại bot sẽ chọn lại. Trường `profile` trong `qa-*.json` ghi mã của lượt duyệt.
- Để đổi riêng một lần, thêm `--profile <mã>` ở đầu đề bài hoặc trong chú thích ảnh. Dùng được cùng `--silent` và `--still` của `/video`. Nếu gửi riêng `/video --profile cinematic`, hãy trả lời câu hỏi của bot bằng đề bài hoặc một ảnh. Đề bài mới vẫn ưu tiên chỉ dẫn cụ thể của người gửi.
- Agent chọn cách dựng 2D, 2.5D, 3D hoặc kết hợp theo cảnh. Có thể dùng typography, mô phỏng, phim thiên về không khí hoặc trừu tượng. Mặc định dự phòng là 2.5D, giọng Adam và ngôn ngữ đang chat. File [visual-profiles.json](../plugins/video-engine/skills/make-video/assets/visual-profiles.json) định nghĩa tạo hình, mỹ thuật, diễn xuất, góc máy và cách kiểm tra. Agent tự viết mã theo từng đề bài.

Ví dụ chọn minh họa báo chí cho kịch bản và dùng giấy cắt cho một phim. Lần sau vẫn dùng minh họa báo chí.

```text
/profile editorial
/story Vì sao hàng chờ có lúc kẹt dù máy chủ còn rảnh?
/video --profile paper-cutout Dựng theo kịch bản trên
```

## Giọng và ngôn ngữ

[Hồ sơ mặc định](../plugins/video-engine/skills/make-video/assets/default-profile.json) áp dụng cho mọi model. `/status` hiển thị mặc định khi bật dựng phim. Agent chọn ngôn ngữ theo yêu cầu trong chat, kế đến là lựa chọn còn áp dụng cho kịch bản đang làm, rồi đến ngôn ngữ bạn dùng để giao việc. Văn bản trong ảnh hoặc trong bài trích dẫn không quyết định ngôn ngữ. Nếu chỉ có ảnh và chưa có ngữ cảnh, dự phòng tiếng Việt.

- `/video Dựng chuyện này` dùng Adam và tiếng Việt khi bạn đang chat tiếng Việt.
- `/video Dựa vào ảnh, kể bằng tiếng Anh` yêu cầu lời kể tiếng Anh cho phim này. Bạn cũng có thể nhắn `/story Kể chuyện này bằng tiếng Anh` rồi `/video Dựng theo kịch bản trên`. Bot gửi tối đa sáu lượt hội thoại cho agent. Dùng `/new` để bắt đầu lại.
- `/video --silent Một chiếc lá rơi` bỏ lời đọc cho đúng một phim. Có thể diễn đạt tự nhiên, chẳng hạn “Không chữ, không lời, có tiếng động”. Các cờ đầu đề bài được ưu tiên. Nếu muốn tắt cả nhạc và hiệu ứng, ghi thêm yêu cầu đó.

Bản VieNeu đi kèm dùng Adam cho tiếng Việt và tiếng Anh. Nếu giọng chưa sẵn sàng hoặc ngôn ngữ yêu cầu chưa được bộ đọc hỗ trợ, bạn có thể xem lỗi bằng `/queue`. Xem ngôn ngữ và giọng agent đã chọn trong `film.md`.

## Quyền công cụ và mức suy luận

Các biến trong [mẫu .env](.env.example) do người vận hành đặt. Khởi động lại bot sau khi thay đổi. Các lượt bổ sung dùng hạn mức tài khoản đang đăng nhập Codex. Người được cấp quyền viết kịch bản cũng có thể dùng tra cứu và tư vấn. Tạo ảnh và chạy mã dựng chỉ dành cho tác vụ video được phép.

| Biến | Mặc định | Tác dụng |
| --- | --- | --- |
| `VIDEO_RESEARCH` | `web` | Tự tìm nguồn công khai khi cần. `links` chỉ đọc liên kết trong đề bài. `off` tắt tra cứu mới. |
| `VIDEO_RESEARCH_ROUNDS` | `3` | Số nguyên từ 1 đến 8. Giới hạn riêng cho tra cứu ban đầu và cho toàn bộ các lần kiểm chứng lại của một phim. |
| `VIDEO_IMAGE_GENERATION` | `true` | Khi cần, dùng một phiên tạo ảnh riêng cho tối đa bốn mô tả. |
| `VIDEO_SPECIALISTS` | `true` | Cho phép tối đa ba lượt tư vấn độc lập chạy song song theo phân công của model. |
| `VIDEO_MULTI_AGENT` | `true` | Agent dựng có thể giao việc trong sandbox, tối đa ba agent con đồng thời và một cấp. |
| `VIDEO_REASONING_EFFORT` | `auto` | Chọn mức suy luận theo kế hoạch của phim. |
| `VIDEO_REVIEW_EFFORT` | `auto` | Chính sách riêng cho duyệt hình và đối chiếu nội dung. |

Cả hai mức suy luận nhận `auto`, `default` (để CLI chọn), `low`, `medium`, `high` hoặc `xhigh`. Khi có dữ liệu model từ `/model`, server dùng mức được hỗ trợ gần nhất không vượt yêu cầu. Với `auto` và thiếu thông tin, đề xuất `xhigh` được hạ xuống `high`. Nếu chưa có đề xuất, CLI quyết định. Khi bot biết model không nhận ảnh, bot báo trước bước xử lý ảnh hoặc dựng video. Với cấu hình danh sách cố định, hãy chọn model có khả năng tương ứng.

### Tự tra cứu và kiểm chứng

Với `VIDEO_RESEARCH=web`, bạn có thể gửi `/video Giải thích vì sao có năm nhuận trong 30 giây` mà không cần gửi nguồn. Bot cũng tự tra cứu khi viết kịch bản bằng `/story`. Đề bài hư cấu hoặc cá nhân có thể bỏ qua bước này. Chat thông thường không tìm trên web.

1. Agent chọn câu hỏi công khai và tìm nguồn gốc của thông tin, ưu tiên tài liệu chính thức. Nếu đề bài có liên kết, bot xét tối đa **8 URL HTTPS công khai khác nhau**. Với GitHub, server đọc README hoặc tệp văn bản theo đường dẫn `blob` qua API công khai không kèm token, lưu URL theo mã commit và hỗ trợ mốc như `#L8-L20`. Với trang khác, bot có thể chia liên kết thành nhiều nhóm. Mỗi phiên tra cứu web nhận tối đa 6 kết quả.
2. Một phiên riêng không có quyền tìm web đánh giá tối đa 18 nguồn sau khi gộp URL trùng. Agent đối chiếu nguồn độc lập, ngày tháng, phiên bản và đơn vị, ghi lại điểm mâu thuẫn rồi quyết định có cần tìm thêm về cùng chủ đề hay không.
3. Bot dừng tra cứu khi đủ căn cứ, hết thời gian, hết lượt hoặc không còn câu hỏi phù hợp. Nếu nguồn không đọc được hoặc còn mâu thuẫn, agent phải bỏ chi tiết chưa xác minh hoặc nói rõ điều chưa chắc chắn trong kịch bản và phim. Đánh giá tự động vẫn có thể sai.

Với `VIDEO_RESEARCH_ROUNDS=3`, mỗi yêu cầu có tối đa **3 vòng ban đầu**. Một phim có thêm **3 vòng kiểm chứng lại dùng chung cho mọi phương án dựng** khi bước duyệt phát hiện vấn đề về dữ kiện. Đổi phương án không cấp lại số vòng này. Mỗi vòng có thể dùng nhiều lượt Codex. Giới hạn tra cứu độc lập với [số lần sửa cảnh và đổi phương án](#tự-đổi-phương-án-dựng).

**Dữ liệu gửi đi.** Phiên tra cứu web chỉ nhận các URL đã lọc và câu hỏi công khai tối đa 240 ký tự. Bot không đính kèm toàn bộ đề bài, lịch sử chat, ảnh, kịch bản hay nhận xét duyệt phim. Bot bỏ tham số theo dõi, loại liên kết có tham số khác và lọc một số dấu hiệu dữ liệu riêng tư. Từ khóa tìm kiếm vẫn có thể tiết lộ chủ đề. Tránh gửi thông tin bí mật hoặc liên kết riêng. Chọn `links` để chỉ cho đọc URL công khai trong yêu cầu, hoặc `off` để tắt cả đọc liên kết lẫn tìm kiếm mới. Bot vẫn có thể dùng tư liệu đã lưu của dự án.

### Ảnh và chuyên gia

Phiên tạo ảnh chỉ nhận mô tả đã chọn. Bot đọc PNG hoặc JPEG theo mã phiên từ CLI, kiểm tra và mã hóa lại ảnh trong thư mục `assets-*` của phim. Bản gốc có thể còn tại `$CODEX_HOME/generated_images/`. Nếu công cụ, hạn mức hay kết quả không phù hợp, agent có thể tự vẽ bằng mã. Mỗi chuyên gia nhận nhiệm vụ, tóm tắt, phong cách và nguồn liên quan. Phiên tư vấn không được chạy mã hay phê duyệt phim. Môi trường dựng vẫn tắt mạng, ứng dụng kết nối và quyền điều khiển trình duyệt cá nhân. Cài trước công cụ cần thiết như Blender nếu muốn sử dụng.

## Chọn model

Gửi `/model` rồi chạm vào nút chứa mã model. Bot dùng [model/list của Codex](https://developers.openai.com/codex/app-server/) qua tiến trình cục bộ để lấy danh sách cho bộ chọn và lưu tạm danh sách trong một phút. Bước này không tạo cuộc hội thoại với model. Quyền sử dụng model thực tế tùy tài khoản và hạn mức. Nếu không lấy được danh sách, bạn vẫn có thể dùng model mặc định.

- Chọn model áp dụng cho các tin nhắn, kịch bản và phim gửi **sau** khi chọn. Mỗi việc giữ model tại lúc vào hàng chờ. Lựa chọn được lưu trong phiên của từng người, kể cả sau `/new` hoặc khởi động lại.
- Nếu muốn giới hạn lựa chọn hoặc CLI không hỗ trợ lấy danh sách, đặt `CODEX_MODELS` trong `.env` bằng các mã model hợp lệ của tài khoản, phân cách bằng dấu phẩy, rồi khởi động lại. Khi có danh sách này bot chỉ dùng các mã đã cấu hình và không truy vấn danh sách tự động.
- `/model default` khôi phục `CODEX_MODEL`. Nếu để trống, bot dùng mục đầu tiên trong `CODEX_MODELS` hoặc mặc định của Codex khi cả hai biến trống. Nếu đặt cả hai, `CODEX_MODEL` phải nằm trong danh sách.

## Bật dựng phim

Mặc định `VIDEO_ENABLED=false`. Các phiên chat và viết kịch bản chỉ được đọc, không được chạy shell. Dù chưa bật dựng phim, `/story` vẫn có thể [tra cứu trong phiên riêng](#tự-tra-cứu-và-kiểm-chứng). Chỉ bật dựng phim trên tài khoản hệ điều hành riêng, ở máy có đủ CPU, RAM và ổ đĩa cho mã do agent tạo. Quyền này cho phép người điều khiển tài khoản Telegram yêu cầu chạy mã. Chỉ dùng nội dung tin cậy.

1. Cài Python 3, FFmpeg có libx264, AAC, MJPEG và FFprobe. Cả hai cần hỗ trợ giao thức `fd`. Kiểm tra bằng `ffmpeg -encoders`, `ffmpeg -protocols` và `ffprobe -protocols`. Đã kiểm thử phần kiểm tra MP4 với FFmpeg 7.1.6. Máy phải hỗ trợ sandbox của Codex và [permission profiles](https://developers.openai.com/codex/permissions/).
2. Mở thư mục `server` bằng đúng tài khoản hệ điều hành chạy bot. Cài Python 3.11 trở lên, có module `venv` và `pip`. Đã thử với Python 3.12. Khi máy có mạng, chạy lệnh dưới đây. Không cần dùng `sudo` để cài giọng.

```bash
npm run setup:voice
```

Lệnh tạo hoặc dùng lại môi trường Python riêng, tải [VieNeu-TTS-Rust v0.2.8](https://github.com/vuisme/VieNeu-TTS-Rust/releases/tag/v0.2.8), mô hình Turbo Q8 và từ điển, tổng cộng khoảng 269 MB trên Linux x86-64. Trình cài kiểm tra SHA-256 và thử đọc một câu trước khi đưa bản Rust vào sử dụng. Sau đó máy chủ thử Adam với hai câu Việt và Anh ngoại tuyến. Python chuẩn hóa lời đọc bằng thư viện chuẩn. Rust chạy trên CPU, không cần Cargo, GPU hay dịch vụ HTTP. Cài riêng công cụ dựng hình nếu phim cần. Khi dựng, bot không tải gói hay trọng số.

Để **nâng cấp từ Python**, chờ phim hiện tại hoàn tất, cập nhật mã rồi chạy `npm run setup:voice` và `npm run check:voice -- --sandbox`. Khởi động lại bot sau khi kiểm tra đạt. Lệnh cài giữ lại trọng số Python hiện có. Nếu trước đây dùng bản chung tự phát hiện ở `/opt/video-engine`, bản nâng cấp được cài riêng cho tài khoản chạy bot khi bản chung thiếu Rust.

| `VIDEO_ENGINE_TTS_BACKEND` trong `.env` | Khi cài | Khi dựng |
| --- | --- | --- |
| `auto` hoặc để trống | Cài Rust Q8 | Ưu tiên bản Rust đã cài. Máy chưa cài Rust tiếp tục dùng Python. |
| `rust` | Cài Rust Q8 | Yêu cầu đúng bản Rust đã ghim. |
| `python` | Cài hoặc dùng lại VieNeu 3.8.7 ONNX | Chạy bằng bộ đọc cũ, kể cả khi có Rust. |

Để quay lại Python, đặt `VIDEO_ENGINE_TTS_BACKEND=python`, chạy `npm run setup:voice`, `npm run check:voice -- --sandbox` rồi khởi động lại bot. Khi bản Rust bị hỏng, lệnh báo lỗi và giữ nguyên các tệp. Studio và bot tách bộ nhớ đệm của các cảnh có lời tự tạo theo bộ đọc. Giữ cùng cấu hình ở các máy khi chia công việc dựng và ghép tập. Với giọng khác trong hồ sơ kênh, dùng mã như `hai_dang` hoặc `truc_ly`.

3. Chạy `npm run check:video` để thử giải mã và trích khung hình. Đặt `VIDEO_ENABLED=true` trong `.env`, chạy `npm run check` rồi khởi động lại bot. Nếu dùng dịch vụ mẫu, chạy `systemctl --user restart video-engine-bot`. Gửi thử `/video Làm phim 5 giây, một chiếc lá rơi và có lời kể`.

### Nâng cấp từ 0.4.x

Đợi phim đang dựng hoàn tất nếu muốn giữ kết quả. Trong `~/video-engine/server`, chạy `git pull --ff-only`, điều chỉnh các biến hàng chờ nếu cần và khởi động lại bot. Với dịch vụ mẫu, chạy `systemctl --user restart video-engine-bot`. Bot tự đồng bộ menu khi khởi động. Có thể nhắn `/start` để đồng bộ lại. Không cần cài lại Adam hoặc Three.js cho bản này.

### Nâng cấp từ 0.3.2

Trong `~/video-engine/server`, chạy bằng tài khoản của bot. Nếu đã dùng Adam thành công, giữ nguyên môi trường hiện tại.

```bash
git pull --ff-only
npm run setup:three
npm run check:video
npm run check:voice -- --sandbox
npm run check
```

Có thể bỏ bước `setup:three` nếu chỉ cần môi trường cũ. Khi kiểm tra đạt, khởi động lại tiến trình đang dùng. Với dịch vụ mẫu, chạy `systemctl --user restart video-engine-bot`.

### Forma, BoneDry và Blender

Từ server 0.16.0, agent lập phương án từng cảnh theo hành động, góc máy và thời gian dựng. Chọn `/profile auto` hoặc giữ phong cách đang dùng. Không cần gửi thêm cờ. Nếu muốn cố định kỹ thuật, ghi trong đề bài. Ví dụ “Dùng 2D cho sơ đồ, cắt sang cảnh 3D khi máy quay vòng quanh bình rồi trở về góc thoại 2.5D”.

Bộ này tùy chọn. Cài Blender kèm trình nhập glTF và Cycles để lệnh `blender` chạy được trong PATH của tài khoản bot. Đã thử với Blender 4.3.2 trên CPU. Trong thư mục `server` chạy bằng chính tài khoản đó.

```sh
npm run setup:models
npm run check:models
npm run check:video
```

Bộ cài lấy hai cặp tệp từ [Forma](https://github.com/Maathony/forma-rust-blender-/tree/afa9ca56b33616542f741b6ebda256ad27cc92d1) và [BoneDry](https://github.com/wrong-nebula/bonedry/tree/d9e347466d24891163e0ead9c23fe6a5d262b4a3) tại commit cố định, kiểm tra độ dài và SHA-256 trong [model-tools.mjs](model-tools.mjs) rồi lưu dưới `.model-tools/`. Không cài Blender hoặc Three.js qua lệnh này. Với máy ngoại tuyến, chép các tệp bên dưới vào cùng một thư mục và chạy `npm run setup:models -- --from /path/to/files`. Có thể cài từng cặp riêng.

| Bộ | Đường dẫn ở kho nguồn | Tên trong thư mục ngoại tuyến |
| --- | --- | --- |
| Forma | `lib/edge.mjs`, `wasm/forma.wasm` | `edge.mjs`, `forma.wasm` |
| BoneDry | `npm/lib/runtime.mjs`, `npm/wasm/bonedry.wasm` | `runtime.mjs`, `bonedry.wasm` |

`check:models` cần đủ hai cặp, Blender và FFmpeg. Lệnh dùng mẫu cố định trong thư mục tạm, so vùng trong suốt khi robot giơ tay và kiểm tra chớp mắt trên rig có da. Dùng thêm `npm run check:models -- --sandbox` để thử cùng quyền tệp và mạng như tác vụ Codex trên máy triển khai. `check:video` chỉ báo bộ công cụ tìm thấy trên máy chủ và kiểm tra đường xuất phim riêng. Khởi động lại dịch vụ sau khi cập nhật mã.

Trước khi lập phương án, bot xác minh lại từng cặp, chép riêng vào `model-tools/` của phim và báo các công cụ có sẵn. Không tải gì trong lượt dựng. Khi chỉnh sửa, bot giữ mô hình gốc và chuẩn bị lại công cụ. Xem [hướng dẫn diễn xuất và ghép cảnh](../plugins/video-engine/skills/make-video/references/scene-models.md). Chỉ dùng đường dẫn thư mục thật cho bộ cài và dữ liệu bot trên Linux.

Nếu thiếu một bộ, cảnh vẫn có thể dùng Blender trực tiếp, Three.js cho phối cảnh đơn giản hoặc tách lớp 2.5D nếu đề bài cho phép. Tệp `qa-<phase>-<lượt>.json` ghi `scenePlan` đã đối chiếu với `renderers`. Đây là phương án giao cho agent. Xem mã và `film.md` để biết cách dựng thực tế sau khi thử. Duyệt hình và so khớp mô hình vẫn áp dụng khi đổi kỹ thuật.

### Three.js trên CPU

`npm run setup:three` dùng tệp khóa riêng, cài thư viện và thử vẽ một vật ở hai góc khác nhau. Cần mạng khi cài. Sau khi kiểm tra thành công, mỗi thư mục phim nhận bản sao riêng của bộ vẽ đã xác minh (khoảng 7 MB trên Linux x64). Khi nâng cấp bộ vẽ hay thay đổi nền tảng, chạy lại lệnh cài. Nếu thiếu hoặc không khớp, bot tiếp tục với công cụ khác và báo agent biết. Mã riêng của phim chỉ được chạy trong sandbox.

[Three.js với SVGRenderer và resvg](three/README.md) hỗ trợ phối cảnh, máy quay và vật thể ít mặt. Không cần trình duyệt hay GPU. Khi cần vật liệu, ánh sáng hoặc che khuất phức tạp, cân nhắc Blender nếu máy đã có. Agent có thể kết hợp các lớp vẽ với FFmpeg. Python của VieNeu dùng để đọc lời, độc lập với lựa chọn công cụ dựng hình.

Ví dụ thử trong Telegram

> /video Dựng 12 giây bằng Three.js. Một máy bay giấy nghiêng cánh qua vòng tròn, làm chuông nhỏ rung lên. Giọng Adam, không chữ.

## Tạo mẫu nhân vật trước khi dựng phim

Agent chọn các vai diễn trong `direction.cast` khi lập phương án. Mỗi mục ghi dấu hiệu nhận diện và hành động cần thử. Danh sách có tối đa tám vai hoặc nhóm, kể cả động vật. Phim chỉ có lời kể ngoài hình, đồ vật, chữ hoặc đồ họa không cần bước này. Có thể nêu rõ nhân vật trong đề bài, ví dụ như sau.

> /video Nhân vật chính: Cậu bé tóc cam, áo xanh, ngồi trên chiếu cạnh lửa trại, ngáp, nằm xuống gối rồi ngồi dậy.

1. Agent dựng [một mẫu ngắn](../plugins/video-engine/skills/make-video/references/contracts/telegram-cast.md) trước khi làm toàn phim. Mẫu dùng chính mô hình sẽ xuất hiện trong các cảnh. Với phim 2D, agent có thể dùng [các điểm vẽ mặt](../plugins/video-engine/skills/make-video/references/character-face.md) để giữ tỷ lệ riêng cho từng vai và [khớp, đường bao tay áo và điểm tựa](../plugins/video-engine/skills/make-video/references/character-rig.md) để diễn động tác. Cả hai chỉ cần thư viện chuẩn Python.
   Khi phim có toàn thân người, mẫu thử cho thấy cả dáng. Agent có thể dùng [Figure](../plugins/video-engine/skills/make-video/references/character-body.md) cho dáng đứng và [đo từng đoạn chi, độ trượt chân trụ](../plugins/video-engine/skills/make-video/references/body-checks.md) trong mã dựng khi có tọa độ khớp.
2. Bot duyệt `cast.mp4` dài 2–30 giây, đọc gợi ý riêng trong `cast-times.json`, kiểm tra tạo hình và động tác theo vai. Mẫu chuyển động cần ba nhận xét riêng về cấu tạo ở ba phần thời gian, cách nhau ít nhất 0,25 giây, kèm so sánh chuyển động ở mốc giữa hoặc cuối. Mẫu tĩnh chỉ cần một tư thế rõ. Để xem rõ nét mặt và bàn tay, bảng ảnh mẫu có thể dùng ô lớn hơn ở khung ngang hoặc dọc, tối đa 512 px ở cạnh dài. Nếu mẫu chưa đạt, bot sửa hoặc đổi phương án trước khi dựng nháp. Bản thử không gửi đến Telegram.
3. Sau khi duyệt, bot giữ bảng hình mẫu trong bộ nhớ và so SHA-256 của các tệp mô hình `cast.*` được hỗ trợ ở cả hai lượt sau. Mô hình không được thay đổi trong cùng phương án. Bot từ chối khi thiếu tệp, khi tệp thay đổi hoặc khi hình thực tế bị đánh giá lệch mẫu. Phép so tệp chỉ xác nhận dữ liệu giữ nguyên. Việc dùng đúng mô hình còn được kiểm tra trên các khung đã lấy mẫu. Bot không thực thi mã mô hình bên ngoài môi trường dựng.
4. Với `--edit`, tệp mô hình được chép lại, mẫu và kết quả duyệt cũ bị loại. Đổi tạo hình ở bước mẫu khi có yêu cầu. Tự đổi phương án vẫn giữ danh sách vai đã chốt.

Trong lượt duyệt mẫu, người đọc hình ghi số vai nhận ra và mô tả được trong từng ô (`identityCount`). Phiên đối chiếu dẫn một ô có `identity` đạt cho từng mục trong danh sách vai, theo đúng thứ tự (`castFrames`). Hai vai có thể cùng dẫn một ô nếu người đọc hình nhận ra cả hai trong đó. Khi thiếu dẫn chứng, mẫu cần được kiểm tra thêm hoặc sửa. Bot kiểm tra số lượng và liên kết giữa các ô. Việc nhận ra đúng người và đánh giá diễn xuất vẫn phụ thuộc vào model đọc hình.

Nếu tác vụ cũ hoặc phương án dự phòng thiếu danh sách, bot ưu tiên vai được ghi riêng trên dòng `Nhân vật chính:` hoặc danh sách từ dự án đã liên kết. Nếu không nhận diện được vai, bot bỏ bước mẫu độc lập. Các lượt duyệt phim vẫn kiểm tra nhân vật nhìn thấy trên hình.

## Duyệt hình và sửa cảnh

1. Agent chốt vai trò, hành động và kết quả trong `film.md`. Với phim có lời, giữ kịch bản gốc với số và đơn vị trong `lines.txt` UTF-8 tối đa 32 KiB, mỗi câu một dòng. Tạo mã và `draft.mp4` cho toàn bộ phim. Bản nháp có thể chưa ghép tiếng.
2. Server giải mã, đo khổ hình, fps, độ tĩnh và trích tối đa 24 ô trên mỗi bảng. Bảng chính giữ đầu và cuối phim, hai đầu đoạn ít thay đổi, các mốc cần xem lại, biến đổi hình ảnh và tối đa 12 gợi ý từ `review-times.json` khi còn chỗ. Phim trên 60 giây có thêm tối đa ba bảng lấy mẫu đều theo thời gian, mỗi bảng tối đa 24 ô, độc lập với gợi ý. Số ô tiếp tục qua các bảng theo thứ tự `metrics.times` rồi `metrics.extraTimes`. Hình đen ở mọi mẫu hoặc hoàn toàn tĩnh sẽ bị trả lại. Dùng `--still` ở đầu đề bài khi chủ ý giữ ảnh tĩnh, có thể kết hợp `--silent`. Hình đen vẫn bị chặn.
3. Phiên đọc hình độc lập nhận bảng ảnh, số đo và loại phim để chọn tiêu chí. Phiên này không thấy đề bài, kịch bản, ảnh nguồn hay hội thoại riêng. Những chi tiết trong khung hình vẫn hiển thị cho model duyệt. Phim chuyển động phải có bằng chứng từ cả đầu, giữa, cuối và các ô được chỉ định trong đoạn lặp. Nếu chỉ đổi bảng bên cạnh nhân vật, bot yêu cầu dàn lại. Trường `characterForm` mô tả tạo hình. Mỗi mục `characterChecks` ghi số ô, nhận diện (`identity`), hướng nhìn và biểu cảm (`face`), bàn tay (`hands`), khớp, điểm tựa, tiếp xúc và tính liên tục. Trường `figureView` phân biệt chuyển trọng lượng (`transfer`), toàn thân có điểm tựa (`supported`), toàn thân không thấy điểm tựa (`full`) và ngoài phạm vi (`not-visible`). Mục `figure` đánh giá tỷ lệ và dáng đồng thời với cấu tạo. Khi chuyển trọng lượng, cần hai tư thế ở hai thời điểm, có nhận xét về điểm tựa và tính liên tục. Với `handAction` là `grip`, cần một ô xác nhận cả bàn tay và điểm cầm (`contact`). Khi tay khuất toàn bộ, dùng `not-visible`. Máy chủ kiểm tra nhận xét của phiên đọc hình. Độ chính xác phụ thuộc vào khả năng nhìn thấy và nhận ra lỗi trong các ô. Với mặt khuất, dùng dấu hiệu hình thể còn thấy và bỏ qua biểu cảm. Lỗi cụ thể sẽ chặn cả kết luận đạt. Với nghi vấn, bot trích thêm hình trong giới hạn. Sau khi sửa, tối đa bốn mốc lỗi nhân vật được đánh dấu trong `recheckFrames` ngay từ bảng đầu và phải có nhận xét trong `characterChecks` kể cả khi trích thêm hình. Khi có mẫu, phiên duyệt còn nhận bảng mẫu cuối cùng, tách khỏi các ô phim. `castMatch` phải xác nhận đúng mẫu.
4. Khi hình đạt, phiên đối chiếu văn bản nhận nhận xét cùng đề bài, tóm tắt mục tiêu, tạo hình, lời đọc, kịch bản liên kết, nguồn và mô tả ảnh liên quan nếu có. Bot đối chiếu đúng diễn biến với phim truyện, thứ tự thao tác với phim hướng dẫn, khả năng đọc với typography và nhịp hoặc biến đổi hình với phim trừu tượng. Cả hai phiên đều có thể yêu cầu xem thêm tối đa bốn mốc mỗi lượt. Bot trích khung lân cận trên cùng bản MP4 và duyệt lại trước khi quyết định có cần dựng lại.
5. Với VieNeu, máy chủ đối chiếu lời gốc với `voice/NN.spoken.txt` và yêu cầu thu lại nếu bản đọc đã cũ. Người duyệt kiểm tra khung chữ lặp và phân biệt với bố cục so sánh có chủ đích. Agent dùng lại mã và bản thu, sửa theo mốc rồi xuất `final.mp4`. Bot kiểm tra tỷ lệ và thời lượng so với nháp, kiểm tra luồng tiếng rồi lặp lại các bước duyệt. Chỉ gửi đúng bản đã kiểm tra. Bảng ảnh có thể bỏ lỡ cử động ngắn. Server so khớp `narration.wav` với bản trộn. Chưa có bước nhận dạng tiếng nói để kiểm chứng từng chữ trong `lines.txt`. Khi phiên duyệt cần thêm chứng cứ, bot trích thêm hình trong giới hạn. Nếu vẫn chưa rõ, bot yêu cầu dựng lại cảnh đó. Khi công cụ duyệt không hoạt động hoặc liên tiếp trả sai cấu trúc, bot dừng để tránh gửi phim chưa được xác minh.

Mặc định dùng model đang chọn trong phiên riêng cho mỗi lần duyệt. Với model dựng yếu về hình ảnh, đặt `VIDEO_REVIEW_MODEL` thành mã model đọc được ảnh và hỗ trợ đầu ra JSON trong tài khoản. Nếu có `CODEX_MODELS`, mã này phải nằm trong danh sách đó. Chạy `npm run check:video -- --review` để gọi thử đúng một phiên bằng ảnh mẫu tổng hợp, có dùng hạn mức Codex. Phép thử dùng cấu hình trong môi trường, không đọc lựa chọn lưu qua `/model`. Bỏ `--review` để kiểm tra ngoại tuyến.

### Tự đổi phương án dựng

Khi phiên đối chiếu phát hiện dữ kiện sai, lỗi thời hoặc thiếu nguồn và yêu cầu kiểm chứng lại, bot chuyển ngay sang phương án mới. Bot [tra cứu lại](#tự-tra-cứu-và-kiểm-chứng) nếu được phép và còn lượt, rồi dựng lại với tư liệu cập nhật. Nếu hết lượt, bot phải bỏ hoặc nêu rõ phần chưa đủ căn cứ. Lỗi về hình ảnh, chuyển động hoặc kỹ thuật dùng lại nguồn đã có và không tiêu tốn lượt kiểm chứng.

1. Trong cùng phương án, agent dùng lại mã và tư liệu để sửa đúng lỗi. Bot kiểm tra lại sau mỗi lần sửa. Nếu agent xuất lại nguyên MP4 đã bị loại ở bước đó, bot chuyển thẳng sang phương án khác.
2. Khi hết lượt sửa mẫu nhân vật, bản nháp hoặc bản cuối mà phim vẫn chưa đạt, bot ghi lại giai đoạn lỗi, nguyên nhân và cách dựng đã thử. Bot cũng đổi phương án nếu hết thời gian trong lúc dựng hoặc kiểm tra phim.
3. Model đọc tóm tắt tối đa bốn phương án thất bại gần nhất để chọn cách khác. Ví dụ, nếu cảnh giao hàng bị hiểu nhầm vai, agent có thể đổi góc nhìn để người xem thấy rõ ai trao, ai nhận và điều gì xảy ra sau đó. Nếu khâu xuất tệp gặp lỗi, agent có thể đổi công cụ và thử xuất đoạn khó trước.
4. Bot tạo thư mục mới, giữ đề bài, kịch bản, ảnh tham chiếu, tư liệu mới nhất, các lựa chọn cố định và yêu cầu âm thanh, chuyển động, chất lượng. Khi sửa phim có sẵn, bot chép lại dự án gốc. Bot dùng lại ảnh tạo sẵn đã xác minh nếu còn trong bộ nhớ đệm và có thể dựng bằng công cụ cục bộ khi thiếu ảnh. Bot không gọi lại dịch vụ tạo ảnh ở mỗi phương án.
5. Mỗi phương án đều phải qua kiểm tra nháp và bản cuối từ đầu, kể cả khi lần trước chỉ lỗi ở bản cuối. Phiên đọc hình độc lập không nhận lịch sử lỗi. Chỉ bản cuối đã đạt mới được gửi.

Mặc định bot thử **tối đa ba phương án** kể cả lần đầu. Thời gian, dung lượng và số lượt gọi agent được tính chung cho cả việc. Mỗi phương án có thể dùng thêm hạn mức Codex và thời gian máy chủ. Việc đổi phương án trở lại cuối hàng và giữ nguyên mã. Nếu cho phép phương án thứ tư trở đi, bot chờ 15 giây trước khi thử tiếp, tăng gấp đôi sau mỗi lần thất bại đến tối đa 5 phút. Trong khi chờ, luồng dựng có thể xử lý việc khác. Dùng `/cancel <mã>` để dừng kể cả khi đang chờ.

Khi thiếu công cụ bắt buộc, mất quyền, không đọc được ảnh hoặc không xác nhận được việc gửi phim, bot dừng và lưu trạng thái ở `/queue`. Bot không tự gửi lại khi Telegram có thể đã nhận video. Sau khi nâng cấp, các việc đã kết thúc ở bản cũ vẫn nằm trong lịch sử. Dùng `/retry <mã>` một lần nếu muốn chạy lại một việc còn được lưu.

| Tuỳ chọn trong `.env` | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `VIDEO_REVIEW_MODEL` | Trống | Dùng model dựng trong một phiên riêng |
| `VIDEO_REPAIRS` | 2 | Từ 0 đến 6 lần sửa mỗi giai đoạn. Có thêm cùng số lượt để thử lại bước duyệt hoặc trích thêm hình. |
| `VIDEO_TIMEOUT_MINUTES` | 90 | Từ 5 đến 360 phút cho mỗi phương án, gồm cả các lượt sửa. Mỗi phương án mới có thời hạn riêng. |
| `VIDEO_MAX_PLANS` | 3 | Tổng số phương án tính cả lần đầu. Đặt 1 để chỉ sửa trong phương án đầu. Chiến lược có thể đặt giới hạn thấp hơn. |
| `VIDEO_TOTAL_MINUTES` | 180 | Từ 1 đến 10.080 phút, tính từ lần bắt đầu dựng đầu tiên, gồm cả thời gian đợi thử lại. |
| `VIDEO_JOB_MIB` | 8192 | Từ 1 đến 1.048.576 MiB cho các thư mục dựng còn lại của việc. Kiểm tra định kỳ và trước khi gửi phim. |
| `VIDEO_AGENT_CALLS` | 200 | Từ 1 đến 10.000 lượt gọi agent do bot thực hiện trong việc dựng phim. |
| `VIDEO_MIN_SHORT_SIDE` | 720 | Từ 144 đến 2160 px cho cạnh ngắn nhất |
| `VIDEO_MIN_FPS` | 24 | Từ 1 đến 60 fps |

Mục tiêu mặc định là 1080p30, áp dụng cả khổ dọc. Sàn bản nháp là 270 px và 8 fps hoặc thấp hơn nếu đã đặt sàn bản cuối thấp hơn. Phim có lời đạt ngay thường cần bảy lượt Codex gồm một lượt lập phương án và hai lượt dựng, mỗi lượt dựng có hai bước duyệt. Phim có danh sách vai cần thêm ba lượt cho mẫu nhân vật, gồm dựng, đọc hình và đối chiếu. Tra cứu, đánh giá nguồn, chuyên gia, tạo ảnh, agent con, duyệt bổ sung hoặc sửa sẽ dùng thêm hạn mức.

Bot dọn thư mục tạm của phương án bị thay thế để tránh tích lũy MP4 trên máy chủ. Trong thư mục mới, `qa-recovery.json` lưu tóm tắt các phương án gần nhất bị loại. Khi phải dừng, nhật ký máy chủ ghi mã việc và tên thư mục `film-*` nếu đã tạo. Trong thư mục phim, xem `qa-cast-1.json` nếu có, `qa-draft-1.json`, `qa-final-1.json` và các lượt tiếp theo để biết số đo, nhận xét và lỗi. Có bảng ảnh JPG khi giải mã thành công. Khi sửa, bản MP4 bị trả lại gần nhất nằm ở `previous-cast.mp4`, `previous-draft.mp4` hoặc `previous-final.mp4`. Các tệp này có thể chứa thông tin riêng tư. Lệnh `/cancel` dừng cả công việc đang chạy và các việc đang chờ.

### Kiểm tra một video có sẵn

Từ thư mục `server`, chạy lệnh sau với một MP4 H.264 dưới 50 MB. Lệnh kiểm tra hình ngoại tuyến, không gọi model, không gửi Telegram, không mở tệp lời kế bên. Dùng `--silent` của npm để chỉ lấy JSON.

```bash
npm run --silent check:video -- --file /path/to/film.mp4
```

- `issues` chứa lỗi kỹ thuật, mã thoát là 1 khi có lỗi. `warnings` chỉ gợi ý đoạn cần xem. Không dùng mã thoát 0 làm xác nhận nội dung đạt.
- `quietFraction` là tỷ lệ cặp mẫu liên tiếp thay đổi mạnh trên diện tích nhỏ. `similarLayoutFraction` so màu trung bình theo lưới 8 × 6 với mẫu gần ba giây trước, trả về null khi không có cặp phù hợp. Đây là phép đo gần đúng, độ tương đồng màu cao có thể xuất hiện cả khi diễn xuất tốt.
- Với phim từ 12 giây có đủ cặp đo, khi ít nhất 60% cặp liên tiếp ít thay đổi và 65% cặp cách ba giây có bố cục tương tự, `layoutRisk` bật. `layoutWindow` ghi khoảng lặp dài nhất theo giây, `layoutFrames` ghi số ô cần xem tính từ 1. Đây là tín hiệu để xem kỹ. Máy quay cố định vẫn có thể đạt nếu nhìn rõ hành động và hệ quả.

### Khi phim thiếu lời đọc

Từ `server`, chạy `npm run check:voice` bằng cùng tài khoản. Lệnh này thử hai câu qua bộ đọc ngoại tuyến, hiển thị đường dẫn Python và trọng số thực tế. Không cần đăng nhập Codex hoặc cấu hình Telegram.

| Kết quả | Cách xử lý |
| --- | --- |
| Không tìm thấy Python, thiếu thư viện hoặc trọng số | Chạy `npm run setup:voice`. Nếu tạo venv thất bại, kiểm tra gói venv tương ứng với phiên bản Python. |
| Không đủ quyền ghi, Python cũ bị hỏng hoặc tệp sai SHA-256 | Đặt `VIDEO_ENGINE_VOICE_DIR` trong `.env` thành đường dẫn tuyệt đối tới thư mục riêng mới có quyền ghi. Chạy lại `npm run setup:voice`. Bản cũ được giữ nguyên. |
| Máy chủ tạo được hai bản thu, bot vẫn không tạo được lời | Thử `npm run check:voice -- --sandbox` để chạy thêm phép thử bằng `codex sandbox` với cùng quyền đọc và giới hạn mạng như phim. Kiểm tra lỗi CLI, quyền thực thi hoặc đường dẫn đến Python gốc, đặc biệt khi Python được cài riêng ngoài thư mục hệ thống. |
| Cả hai phép thử đều đạt | Kiểm tra tài khoản dịch vụ, thư mục làm việc và cấu hình của tiến trình đang chạy. Khởi động lại sau khi cập nhật rồi gửi lại đề bài. |

Bot, trình cài đặt và lệnh kiểm tra đọc chung `.env`. Ưu tiên `VIDEO_ENGINE_VOICE_DIR` nếu đã đặt. Máy mới mặc định lưu ở `~/.local/share/video-engine/voice`. Nếu chưa có bản cài cá nhân và đã có `/opt/video-engine/venv/bin/python` cùng `/opt/video-engine/models`, bot tiếp tục dùng bản cũ. Nếu bản cũ tự phát hiện bị lỗi, `setup:voice` cài riêng cho tài khoản hiện tại và giữ nguyên bản dùng chung. Chỉ hai thư mục con `venv/` và `models/` được bổ sung vào quyền đọc của agent. Không đặt khóa hoặc tài liệu riêng tư vào đây.

Để chọn Python khi tạo venv mới, đặt `VIDEO_ENGINE_PYTHON` trong `.env`, ví dụ `VIDEO_ENGINE_PYTHON=/usr/bin/python3.12`. Để thử riêng một thư mục, dùng `npm run check:voice -- /duong/dan/thu`. Tham số dòng lệnh chỉ áp dụng cho lần thử đó. Muốn bot dùng cùng thư mục, đặt `VIDEO_ENGINE_VOICE_DIR` rồi khởi động lại.

Mỗi lượt dựng là một thư mục `film-*` mới. Server chép [hướng dẫn chung](../plugins/video-engine/skills/make-video/SKILL.md) vào đó. Agent đọc contract, tạo `film.md`, viết mã riêng cho phim và xuất `final.mp4`. Lệnh dựng chỉ được ghi trong thư mục việc hiện tại. Cấu hình dành quyền đọc tối thiểu của hệ thống, môi trường Python và mô hình cài trước. Lệnh do agent chạy bị tắt mạng. Đừng đặt tệp bí mật trong hai thư mục công cụ. Nếu thiếu sandbox, model, thư viện, phông chữ hay tài nguyên mạng, việc dựng có thể thất bại. Kiểm tra trước khi triển khai dài hạn.

Bot chỉ gửi tệp thường `final.mp4` có video H.264, tối đa 50.000.000 byte. Server kiểm tra cấu trúc MP4, các gói hình bằng FFprobe và chụp lại chính các byte được xác minh trước khi gửi. Với phim có lời, server so sánh `narration.wav` riêng với kênh tiếng đầu của MP4 theo các cửa sổ 200 ms. Ít nhất 80% cửa sổ có lời phải khớp, chấp nhận sai lệch mã hóa đến 32 ms. Thiếu lời riêng, âm bị tắt, hoặc thay bằng nhạc không khớp thì bot không gửi phim. Phép so sánh không nhận dạng giọng Adam hoặc phiên âm. Phần hình được [kiểm tra riêng](#duyệt-hình-và-sửa-cảnh). Các bước duyệt cảnh và lời được ghi trong [hợp đồng dựng](../plugins/video-engine/skills/make-video/references/contracts/telegram-render.md). Phim quá lớn, thiếu hoặc sai định dạng được giữ trên máy để xem lại.

## Dữ liệu và vận hành

- `CODEX_BIN` có thể là đường dẫn tuyệt đối đến CLI, mặc định dùng [CLI riêng đã xác minh](#sửa-lỗi-khởi-chạy-codex) nếu có, sau đó mới tìm qua PATH. Để tạo câu trả lời, server chạy `codex exec --ephemeral --ignore-user-config`, tắt việc tự đọc AGENTS.md trong thư mục tạm, không bật MCP từ cấu hình cá nhân, nhận câu trả lời cuối qua `-o` và riêng bước tạo ảnh đọc thêm mã phiên từ sự kiện CLI. Token bot không được truyền trong môi trường con.
- `BOT_DATA_DIR` mặc định là `~/.local/state/video-engine`. Mỗi cặp bot và chủ có thư mục riêng. `session.json` lưu dạng văn bản danh sách thành viên, mức quyền và mốc cập nhật chung. Mỗi phiên giữ mã model và phong cách đã chọn, sáu lượt hoàn tất gần nhất theo thứ tự yêu cầu, toàn văn các kịch bản, tư liệu tra cứu, phương án và liên kết dự án, thông tin hàng chờ, ngữ cảnh của tác vụ và dữ liệu cần cho thử lại. Người quản trị máy chủ có thể đọc dữ liệu này. Giữ thư mục và các bản sao lưu ở chế độ riêng tư. Dự án phim đã gửi được giữ tới khi chủ máy dọn thủ công. `/new` không xóa phim hay tin đã gửi trên Telegram.
- Mặc định chạy một việc văn bản và một phim đồng thời, mỗi hàng chờ thêm tối đa bốn việc. Hết hạn sau 3 phút cho chat, 6 phút cho kịch bản hoặc mặc định 90 phút cho mỗi phương án dựng. Khi khởi động lại, bot xử lý việc bị gián đoạn theo [trạng thái hàng chờ](#hàng-chờ-và-tiến-độ). Nếu mất mạng đúng lúc gửi, bot có thể không xác nhận được kết quả. Câu trả lời chat và ghi chú nội bộ sau phim giới hạn 12.000 ký tự. Bot chia kịch bản dài thành nhiều tin, giữ nguyên nội dung đến giới hạn phản hồi CLI 128 KiB. Ngữ cảnh phụ có thể được rút gọn.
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
