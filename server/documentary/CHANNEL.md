# Đóng gói và vận hành kênh

Chạy các lệnh bên dưới từ thư mục `server`. Bước đóng gói chạy cục bộ, không cần tài khoản Google. Cài FFmpeg có `drawtext`, `libx264`, AAC và phông chữ có dấu tiếng Việt. Trên Debian hoặc Ubuntu có thể dùng gói `fonts-dejavu-core`.

## Một hồ sơ dùng cho nhiều tập

`loadChannel(path)` đọc JSON UTF-8. Bỏ qua đường dẫn hoặc dùng `{}` để nhận các giá trị mặc định. Có thể chỉ ghi các trường cần đổi. Ví dụ hồ sơ riêng cho một kênh kể chuyện khoa học:

```json
{
  "name": "Phòng thí nghiệm nhỏ",
  "language": "vi",
  "voice": "Adam",
  "style": "documentary",
  "disclosureStyle": "credit",
  "colors": { "background": "#091622", "accent": "#FFBF59", "text": "#FFFFFF" },
  "font": "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "thumbnailVariants": ["left", "bottom"],
  "preview": { "maxBytes": 49000000 }
}
```

Chọn một hoặc cả hai bố cục ảnh bìa. Màu có dạng `#RRGGBB`. Phông là đường dẫn tuyệt đối tới tệp TTF hoặc OTF cài sẵn, dùng tên ASCII không có khoảng trắng. Kiểu kể và giọng cần được chọn từ lúc làm nội dung. Đóng gói không thu lại giọng hay đổi hình trong bản gốc. `preview.maxBytes` giới hạn bản xem trước, tối đa 50.000.000 byte.

## Dữ liệu của tập

`packageEpisode({ dir, master, episode, channel, chapters, duration, signal })` nhận thư mục xuất riêng cho từng tập và đường dẫn MP4 tuyệt đối. `duration` và các mốc thời gian tính bằng giây từ đầu bản gốc. Mỗi phần tử trong `chapters` có `title`, `start`, `end` và danh sách `shots` gồm `id`, `start`, `end`. Khi dùng quy trình dựng tập, chương được lấy từ thời lượng dựng thực tế.

```json
{
  "id": "ep01",
  "title": "Điều gì xảy ra khi cả thành phố mất điện?",
  "description": "Một đêm nhìn từ trạm điều độ điện.",
  "fiction": true,
  "credits": ["Minh họa do nhóm sản xuất tự thực hiện"],
  "thumbnailText": "Đêm mất điện",
  "thumbnailTimes": [12.5, 73.25],
  "shorts": [{ "title": "Phút đầu mất điện", "start": 10, "end": 37.5 }]
}
```

- `thumbnail-left.jpg` và `thumbnail-bottom.jpg` dùng khung hình 1280 × 720 ở mốc chỉ định theo thứ tự bố cục, mặc định tại 25% và 60%. Đặt tiêu đề bìa ngắn để đọc được trên điện thoại.
- Mỗi đoạn trong `shorts` tạo một MP4 dọc 720 × 1280, giữ toàn bộ khung gốc phía trước nền mờ, kèm âm thanh nếu có. Chọn tối đa 20 đoạn, mỗi đoạn dài tối đa 180 giây và nằm trong tập. Khi bỏ qua danh sách này, bước đóng gói không tự suy đoán điểm cắt.
- `youtube.json` chứa tiêu đề, mô tả, danh sách tệp, chương và cảnh. `description.txt` ghi rõ truyện hư cấu khi bật `fiction`, kèm nguồn và ghi công từ `credits`. Danh sách mốc chương chỉ xuất hiện trong mô tả khi bắt đầu từ 00:00, có ít nhất ba chương theo thứ tự và mỗi chương dài ít nhất mười giây sau khi lấy phần nguyên. Xem [hướng dẫn về chương của YouTube](https://support.google.com/youtube/answer/9884579).
- Dùng danh sách trong `youtube.json` để biết tệp thuộc lần dựng mới nhất. Khi giảm số lượng bản cắt trong cùng thư mục, bước đóng gói xóa các ảnh bìa và Shorts dư ra thuộc gói cũ.

### Công khai nguồn và giới hạn của suy luận

Khi dựng bằng CLI hoặc bot, hệ thống lập chỉ mục nguồn theo các mốc đã ghép. Mỗi nguồn có số riêng như `[1]`. Trong mô tả, người xem có thể tra từ mốc thời gian đến số nguồn và URL gốc. Các đoạn liền nhau cùng phân loại và cùng bộ nguồn dùng chung một dòng. Ví dụ một tập có thể ghi như sau.

```text
• 00:00–00:25 Dữ kiện [1]
• 00:25–00:40 Giả thuyết [1]
• 00:40–01:00 Hư cấu
```

Dòng thứ hai cho biết tác giả dựa vào nguồn số 1 để suy luận. Giả thuyết đó vẫn cần kiểm chứng. URL dùng lại chỉ được ghi một lần trong danh sách nguồn. Ghi công tác giả và giấy phép tư liệu vẫn được giữ riêng. Xem lại từng nguồn trước khi xuất bản, nhất là ngày quan sát, phạm vi và đơn vị đo.

Hồ sơ mặc định dùng `disclosureStyle` bằng `credit`. Tên miền và mã nguồn xuất hiện khoảng 3,5 giây khi bắt đầu một nhóm dữ kiện hoặc sang chương mới. Các đoạn giả thuyết và hư cấu luôn có nhãn. Đặt `disclosureStyle` thành `corner` để giữ nhãn góc phải suốt cảnh theo mẫu cũ. Xem [vùng đặt nhãn](MIX.md#nhãn-trên-hình) trước khi dàn chữ.

Tiêu đề và cả hai ảnh bìa gắn nhãn **Giả thuyết**, **Hư cấu** hoặc cả hai khi trong tập có nội dung tương ứng. Mỗi Short dùng nhãn của phần thực sự nằm trong khoảng cắt của nó. Kênh tiếng Anh dùng nhãn **Hypothesis** và **Fiction**. Các nhãn được giữ ở đầu khi rút gọn tiêu đề dài.

Khi có chỉ mục, `shorts[].sources` trong `youtube.json` chỉ chứa các mã và URL liên quan đến đoạn cắt. Nếu Short bắt đầu giữa một đoạn dữ kiện sau khi dòng nguồn trên bản gốc đã biến mất, hệ thống hiện lại dòng này ở lề dưới của khung dọc. Mục `openingCredit` ghi nội dung và thời lượng, tối đa 3,5 giây và dừng khi đổi nguồn, đổi chương hoặc hết đoạn cắt.

Nếu mô tả vượt ngân sách 5.000 byte UTF-8, hệ thống ưu tiên giữ đủ URL và ghi công, có thể lược phần giới thiệu, mốc chương hoặc thay bảng mốc chi tiết bằng hướng dẫn xem nhãn trong phim. Nếu chỉ riêng phần bắt buộc đã quá dài, tệp `youtube.json` ghi `descriptionOverBudget: true`. Vẫn có thể xem bản dựng trên máy. Hãy biên tập lại phần mô tả và kiểm tra đủ nguồn trước khi tải.

Khi gọi trực tiếp `packageEpisode`, trường `episode.evidence` nhận chỉ mục gồm `sources` với `id` và `url`, cùng `entries` theo thứ tự thời gian với `start`, `end`, `claim` và `sourceIds`. Mốc phải phủ kín tập. Chỉ mục tham chiếu dữ kiện cần ít nhất một nguồn hợp lệ. Bước đóng gói không đưa trích đoạn và ghi chú đánh giá nội bộ vào mô tả. Các lệnh gọi cũ không truyền chỉ mục vẫn dùng `fiction` và `credits` như trước.

## Đưa bản gốc lên YouTube

Mở và duyệt bản gốc, tiêu đề, mô tả, quyền dùng tư liệu trước khi tải. Chỉ chạy lệnh dưới đây khi đã quyết định gửi video lên kênh của tài khoản cấp quyền. Cấp OAuth access token qua biến môi trường `YOUTUBE_ACCESS_TOKEN` riêng cho tiến trình CLI với phạm vi `https://www.googleapis.com/auth/youtube.upload`. Giữ token ngoài hồ sơ, thư mục tập và lệnh Telegram.

```sh
node documentary/channel.mjs upload --metadata out/youtube.json --master out/master.mp4 --confirm-private
```

Mặc định video ở trạng thái riêng tư và tắt thông báo cho người đăng ký. Lệnh chỉ gửi MP4, tiêu đề và mô tả. Dùng YouTube Studio để chọn ảnh bìa, phụ đề, đối tượng người xem và khai báo nội dung tổng hợp khi cần. Tiêu đề tối đa 100 ký tự và mô tả tối đa 5.000 byte UTF-8. Nếu gặp lỗi khi truyền, kiểm tra Studio trước khi chạy lại để tránh trùng video. CLI mở phiên tải và gửi toàn bộ tệp một lần, chưa khôi phục phiên sau gián đoạn.

Để **công khai vào một thời điểm trong tương lai**, thêm đồng thời `--confirm-schedule` và `--publish-at YYYY-MM-DDThh:mm:ssZ` ngay trong lần tải đầu. Dùng giờ UTC. Kiểm tra thời điểm trong kết quả và trong Studio vì dự án API có thể bị giới hạn ở chế độ riêng tư. Để đổi lịch video đã tải, thực hiện trong Studio.

Tài liệu Google về [tải video](https://developers.google.com/youtube/v3/docs/videos/insert), [phiên tải](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol) và [lịch phát hành](https://developers.google.com/youtube/v3/docs/videos#status.publishAt).

## Đối chiếu mức giữ chân người xem với cảnh

Có thể dùng tệp ngoại tuyến. Ví dụ `rows.json` dưới đây là dữ liệu giả lập:

```json
[
  { "elapsedVideoTimeRatio": 0.12, "audienceWatchRatio": 0.91 },
  { "elapsedVideoTimeRatio": 0.13, "audienceWatchRatio": 0.83 }
]
```

```sh
node documentary/channel.mjs retention --metadata out/youtube.json --input rows.json --threshold 0.05
```

Hoặc đọc số liệu một video thuộc kênh đã cấp quyền. Dùng OAuth với các phạm vi `youtube.readonly` và `yt-analytics.readonly` dưới tiền tố `https://www.googleapis.com/auth/`. Thay `VIDEO_ID_11` bằng mã video thật và chọn đúng khoảng ngày.

```sh
node documentary/channel.mjs analytics --metadata out/youtube.json --video VIDEO_ID_11 --from 2026-12-01 --to 2026-12-28
```

Hai lệnh trả JSON qua đầu ra chuẩn. Mỗi mẫu tương ứng khoảng 1% thời lượng, kết thúc ở `elapsedVideoTimeRatio`. Dùng điểm giữa khoảng để tra chương và cảnh. `dips` sắp xếp các lần giảm giữa hai mẫu liên tiếp, mặc định từ 5 điểm phần trăm. Bỏ qua khoảng mất dữ liệu. Tỷ lệ có thể lớn hơn 1 do xem lại. Khi nhiều cảnh nằm trong cùng khoảng, cần xem lại cả khoảng trước khi kết luận.

Tham khảo [truy vấn báo cáo](https://developers.google.com/youtube/analytics/reference/reports/query), [số liệu giữ chân người xem](https://developers.google.com/youtube/analytics/channel_reports#video-reports) và [ý nghĩa mốc thời gian](https://developers.google.com/youtube/analytics/dimensions#elapsedVideoTimeRatio).

### Thống kê tổng hợp, tỷ lệ nhấp và việc cần xem lại

Thêm `--overview` cho lệnh `analytics` để lấy [báo cáo tổng hợp theo video](https://developers.google.com/youtube/analytics/channel_reports#basic-stats) cùng khoảng ngày. Báo cáo này dùng một truy vấn riêng, gồm lượt xem, tổng phút xem ước tính, thời lượng xem trung bình tính bằng giây, tỷ lệ xem trung bình tính theo phần trăm, số đăng ký tăng và giảm, lượt thích, bình luận và chia sẻ. Khi chưa có dòng dữ liệu, `overview` là `null`.

Tỷ lệ nhấp trên lượt hiển thị đến từ tệp CSV xuất theo video trong YouTube Studio. Chọn khoảng ngày trùng với truy vấn. CSV UTF-8 dùng dấu phẩy hoặc chấm phẩy, có cột mã video `Content` hoặc `Nội dung` và cột `Impressions click-through rate (%)` hoặc `CTR`. Phải có đúng một dòng khớp mã video. Giá trị `4.2` và `4,2%` đều biểu thị 4,2% khi dùng đúng dấu phân cột. Có thể bỏ `--studio` khi chưa có CSV.

```sh
node documentary/channel.mjs analytics --metadata out/youtube.json --video VIDEO_ID_11 --from 2026-12-01 --to 2026-12-28 --overview --studio table.csv --save
node documentary/channel.mjs retention --metadata out/youtube.json --input rows.json --video VIDEO_ID_11 --studio table.csv --save
```

Chọn một lệnh cho mỗi lần phân tích. Lệnh thứ hai chỉ dùng tệp cục bộ. Thêm `--save` để thay bản phân tích cũ bằng `feedback.json` bên cạnh tệp mô tả tập. Mục `suggestions` gợi ý xem lại tối đa năm khoảng giảm mạnh nhất. Mỗi gợi ý kèm chương, cảnh và mức giảm theo điểm phần trăm. Đây là giả thuyết biên tập cần đối chiếu với hình và tiếng, chưa xác định nguyên nhân. Lệnh không sửa kịch bản hoặc bản dựng.

### Lập danh sách các tập đã dựng

```sh
node documentary/channel.mjs index --root build --channel "Phòng thí nghiệm nhỏ"
```

Lệnh quét thư mục dự án đã chỉ định và ghi lại `build/channel-history.json`. Mỗi lần chạy sẽ thay danh sách trước trong cùng thư mục. Chỉ các tệp `youtube.json` đúng tên kênh được lấy, bỏ qua thư mục ẩn, `draft`, `node_modules` và liên kết tượng trưng. Danh sách xếp theo lần ghi tệp mô tả gần nhất. Mỗi mục cho biết đường dẫn gói, thời lượng và số chương. Khi bản phân tích mang cùng dấu kiểm tra dữ liệu mô tả, mục này kèm chỉ số và gợi ý đã lưu. Nếu chỉ thay hình hoặc tiếng mà dữ liệu mô tả giữ nguyên, nên chạy lại phân tích. Lịch sử phản ánh gói hiện còn trên máy. Kiểm tra trạng thái phát hành trong Studio.
