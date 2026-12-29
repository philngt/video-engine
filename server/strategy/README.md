# Chiến lược từ kênh đến từng cảnh

Strategy Layer nằm trước bước chọn cách kể và đạo diễn. Mỗi yêu cầu dùng một bản chiến lược riêng. Người vận hành có thể kiểm tra từng lựa chọn đến từ đâu, đề xuất nào được dùng và kết quả đo lại sau phát hành.

## Xem thử

Chạy từ thư mục `server/`. Lệnh chỉ đọc cấu hình và in JSON. Không cần tài khoản YouTube, TTS hay trình dựng.

```sh
npm run --silent strategy -- --strategy strategy/example.json \
  --channel "Tương lai gần" --series gioi-han-ai --video ai-cho-dien --scene c1-p1
```

Trong [ví dụ](example.json), toàn hệ thống chọn giọng Adam, kênh chọn người xem, loạt phim yêu cầu nguồn sơ cấp, tập đặt giới hạn 120 giây. Cảnh mở đầu dùng hình bàn tay dừng trước công tắc. Bỏ `--scene` để xem chiến lược chung của tập. `origins` ghi cấp quyết định từng trường. Thêm `--history` để xem gợi ý khi có số liệu phù hợp.

## Bảy nhóm

| Nhóm | Trường cấu hình | Cách sử dụng |
| --- | --- | --- |
| Khán giả · `audience` | `viewer`, `goal`, `knowledge` | Chọn điểm nhìn, điều người xem nhận được và mức giải thích thuật ngữ. |
| Nội dung · `content` | `topic`, `angle`, `promise` | Giữ câu hỏi chính và đối chiếu điều phim hứa với điều phim cho thấy. |
| Kể chuyện · `narrative` | `hook`, `pacing`, `ending` | Lập đoạn mở, nhịp chuyển, khoảng nghỉ và kết phim. |
| Hình ảnh · `visual` | `profile`, `graphics`, `continuity` | Chọn phong cách, cách dùng chữ, đồ họa và chi tiết nối các cảnh. |
| Kiểm chứng · `evidence` | `standard`, `minSources`, `requirePrimary` | Đề cương tài liệu và Studio kiểm tra riêng từng dữ kiện. Mỗi nguồn cần đoạn trích khớp với hồ sơ được cấp. |
| Sản xuất · `production` | `voice`, `budget`, `maxSeconds`, `maxWorkers`, `maxPlans` | Chọn giọng, cách thử cảnh khó, thời lượng, số tiến trình dựng Studio và số phương án dựng lại của bot. |
| Tăng trưởng · `growth` | `objective`, `packaging`, `maxShorts`, `minViews`, `minEpisodes`, `window`, `targetCtrPercent`, `targetViewPercent`, `dropPoints` | Định hướng tiêu đề và ảnh bìa, giới hạn Shorts, chọn mẫu so sánh và mục tiêu thử nghiệm. |

[Giá trị mặc định](defaults.json) cũng là danh sách đầy đủ các trường. Trường văn bản dài tối đa 240 ký tự. Kiểu dữ liệu sai, khóa lạ, tên trùng sau chuẩn hóa hoặc ngưỡng không hợp lệ sẽ dừng việc lập kế hoạch.

## Cách kế thừa

Đi từ **toàn hệ thống → kênh → loạt phim → video → cảnh**. Mỗi cấp chỉ thay trường được khai báo, kể cả khi giá trị là `false` hoặc `0`. Không làm mất các trường còn lại cùng nhóm.

- Khai báo `global` ở gốc, dùng `strategy` bên trong từng mục của `channels`, `series`, `videos`. Mỗi mục trong `scenes` chứa trực tiếp các nhóm cần thay. Video độc lập nằm trong `channels[tên].videos`. Mã giống nhau ở hai loạt phim được xử lý riêng.
- Giọng trong hồ sơ kênh là mặc định ở cấp kênh. `production.voice` của chính kênh, loạt phim, video hoặc cảnh có thể thay nó. Tệp thu âm riêng của một cảnh Studio được giữ nguyên. Dùng preset đã cài trên máy dựng.
- Yêu cầu trực tiếp như `--profile editorial`, `--silent`, `--still` được tôn trọng. Không có cấu hình thì bot dùng cách chọn tự động và mặc định điện ảnh cho phim nhiều chương. Lệnh sửa tiếp tục dùng phong cách của bản đã giao trừ khi chọn lại.
- `minSources` từ 1 đến 12, đếm URL riêng có căn cứ. `requirePrimary` đòi ít nhất một nguồn sơ cấp. Điều kiện này bổ sung cho [quy tắc kiểm chứng](../documentary/README.md), không thể bỏ yêu cầu nguồn của dữ kiện. Số URL riêng không bảo đảm các nguồn độc lập về nội dung.
- `maxSeconds` từ 0 đến 10.800 giây. Giới hạn của tập được kiểm tra trên tổng thời lượng, giới hạn cảnh áp dụng cho đoạn riêng. `maxWorkers` từ 1 đến 8. `maxPlans` từ 0 đến 100, bot vẫn tôn trọng cấu hình máy chủ chặt hơn. Số 0 ở thời lượng hoặc số phương án nghĩa là không thêm giới hạn. Đặt `maxShorts` từ 0 đến 3 để giới hạn số đoạn cắt, 0 tắt Shorts. Nếu để mặc định, Studio giữ danh sách cắt thủ công của dự án cũ.

## Telegram và Studio

Dùng các đường dẫn riêng do chủ máy quản lý. Sao chép ví dụ và đặt `name` trong hồ sơ kênh đúng tên ở `channels`. Chỉ khai báo đường dẫn lịch sử khi đã tạo tệp. Ví dụ cấu hình máy chủ như sau.

```dotenv
VIDEO_CHANNEL_PROFILE=/srv/video/channel.json
VIDEO_STRATEGY_FILE=/srv/video/strategy.json
VIDEO_STRATEGY_SERIES=gioi-han-ai
# VIDEO_CHANNEL_HISTORY=/srv/video/build/channel-history.json
```

```text
/story --series gioi-han-ai --video-id ai-cho-dien Vì sao trung tâm dữ liệu phải chờ điện?
/video --documentary --series gioi-han-ai --video-id ai-cho-dien --story 1
```

Mã dùng trong Telegram phải viết liền, đặt ngay sau lệnh hoặc sau `--documentary`. Mặc định dùng mã tác vụ nếu thiếu mã video. `--story` và `--edit` giữ mã đã chọn khi không chỉ định lại. Bot cố định chiến lược từ lúc bắt đầu lập kế hoạch, kể cả khi tự đổi phương án hoặc `/retry`. Một lần sửa chủ động đọc cấu hình hiện tại. Thành viên dùng mặc định chung của engine, không đọc lịch sử và cấu hình riêng của chủ bot.

Cảnh phim tài liệu của bot có mã `c1-p1`, `c1-p2`, … theo chương và phần trong chương. Phim thường dùng thứ tự từ `1`. Studio dùng `shot.id` trong JSON, tên kênh lấy từ `episode.channel` và mã tập từ `episode.id`. Các cờ đường dẫn được ưu tiên hơn `episode.strategy` và `episode.history`, sau đó mới xét biến môi trường.

```sh
node documentary/studio.mjs plan documentary/examples/episode.json --strategy strategy/example.json
```

Ví dụ Studio trên dùng một kênh khác nên chỉ nhận phần toàn hệ thống. Với video thường, các quy tắc theo cảnh đi vào hướng dẫn và bước duyệt nội dung. Phim tài liệu có thêm bước kiểm tra nguồn và thời lượng từng đoạn bằng mã. Studio giữ kịch bản gốc. Với cảnh có [phương án hình ảnh](../documentary/DIRECTING.md) trong `shot.variants`, chiến lược tại cảnh chọn hình khi mọi điều kiện khớp. Nếu không có phương án phù hợp, Studio dùng hình gốc. Kiểm tra lựa chọn trong `direction.beats` của lệnh `plan`.

## Vòng phản hồi

1. Sau khi đăng, [nhập số liệu và lập lại chỉ mục](../documentary/CHANNEL.md#dùng-số-liệu-để-thiết-kế-thử-nghiệm-cho-tập-sau) bằng `analytics --overview --save` hoặc `retention --input ... --save` với lượt xem từ CSV hay JSON. CTR đến từ CSV Studio. Chạy `index` rồi dùng `channel-history.json` cho lần lập kế hoạch tiếp theo. Với dữ liệu giả lập, dùng `retention --synthetic --save` để ghi báo cáo riêng.
2. Mặc định xét tối đa 8 video gần nhất đủ điều kiện, cùng kênh và loạt phim, mỗi video từ 100 lượt xem. Bỏ qua bản thiếu dấu kiểm tra, sai bản phát hành, dữ liệu giả lập, trùng mã video hoặc trùng bản phát hành. Mỗi chỉ số cần ít nhất 2 tập không đạt và trung vị không đạt mục tiêu. Đây là tham số khởi đầu có thể thay đổi. Dữ liệu thiếu không được coi là 0. Thiếu lịch sử cho trạng thái `disabled`, thiếu mẫu cho `insufficient`.
3. Hệ thống loại các trường đã đặt trước khi xếp hạng đề xuất. Khi cảnh có ngưỡng riêng, hệ thống xét lại mẫu và mục tiêu của cảnh đó. Nếu cùng mã thử nghiệm có mốc so sánh khác nhau giữa các cảnh, báo cáo loại mã đó khỏi danh sách đề xuất. Thử nghiệm mở đầu chỉ tính cảnh đầu tiên. Ví dụ mức giảm lớn trước giây 30 có thể gợi ý đưa hành động chính lên sớm. Một cách mở đã đặt ở cảnh đầu được giữ nguyên. Không dùng hiệu suất người xem để nới chuẩn nguồn, đổi giọng hoặc cấp quyền công cụ.
4. `feedback.experiments` ghi đề xuất và lý do, `recommended` ghi những mã còn phù hợp, `applied` ghi thử nghiệm đã xác nhận. Với phim tài liệu của bot, phiên duyệt riêng đối chiếu đề cương và xác nhận qua `observedTrials`. Khi nhập số liệu, chỉ tính thử nghiệm của đề cương nếu người duyệt xác nhận lại trên bản cuối. Với Studio, chỉ thêm `--trial <mã>` vào lệnh dựng sau khi đã áp dụng. Với cả hai cách dựng, [duyệt bản phát hành](../documentary/CHANNEL.md#đưa-bản-gốc-lên-youtube) và ghi rõ từng mã còn hiện diện. Phim thường và lệnh xem trước không tự đánh dấu đã thử.
5. Bản dựng nhiều chương lưu `strategy.json` bên cạnh `youtube.json`. Giữ tệp chiến lược riêng tư. Mã đối chiếu gắn dữ liệu với bản dựng và khai báo thử nghiệm. Sau lần nhập tiếp theo, `feedback.comparisons` đối chiếu chỉ số với mốc trước thử nghiệm. Nhiều thay đổi cùng lúc được đánh dấu riêng. Thử nghiệm lặp lại không hiệu quả có thể bị tạm dừng. Chọn khoảng đo tương đương giữa các tập và xem kết quả như một quan sát, chưa đủ để kết luận nhân quả.

Để chọn đề tài và so sánh các tập cùng số ngày sau khi phát hành, xem [lịch thử năm tập](../OPERATIONS.md). Bot không tự kết nối kênh, đăng video hay sửa tệp chiến lược. Chỉ gói phim có hồ sơ phát hành và số liệu hợp lệ mới tham gia vòng đo lại qua lệnh `index`.
