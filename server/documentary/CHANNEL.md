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

Tiêu đề và cả hai ảnh bìa gắn nhãn **Giả thuyết**, **Hư cấu** hoặc cả hai khi trong tập có nội dung tương ứng. Mỗi Short dùng nhãn của phần thực sự nằm trong khoảng cắt của nó. Kênh tiếng Anh dùng nhãn **Hypothesis** và **Fiction**. Các nhãn được giữ ở đầu khi rút gọn tiêu đề dài. Khi tiêu đề hoặc chữ trên ảnh bìa có chữ số và quá dài, bước đóng gói dừng để người dựng rút gọn, tránh cắt mất đơn vị hoặc điều kiện đi kèm.

Khi có chỉ mục, `shorts[].sources` trong `youtube.json` chỉ chứa các mã và URL liên quan đến đoạn cắt. Nếu Short bắt đầu giữa một đoạn dữ kiện sau khi dòng nguồn trên bản gốc đã biến mất, hệ thống hiện lại dòng này ở lề dưới của khung dọc. Mục `openingCredit` ghi nội dung và thời lượng, tối đa 3,5 giây và dừng khi đổi nguồn, đổi chương hoặc hết đoạn cắt.

Nếu mô tả vượt ngân sách 5.000 byte UTF-8, hệ thống ưu tiên giữ đủ URL và ghi công, có thể lược phần giới thiệu, mốc chương hoặc thay bảng mốc chi tiết bằng hướng dẫn xem nhãn trong phim. Nếu chỉ riêng phần bắt buộc đã quá dài, tệp `youtube.json` ghi `descriptionOverBudget: true`. Vẫn có thể xem bản dựng trên máy. Hãy biên tập lại phần mô tả và kiểm tra đủ nguồn trước khi tải.

Khi gọi trực tiếp `packageEpisode`, trường `episode.evidence` nhận chỉ mục gồm `sources` với `id` và `url`, cùng `entries` theo thứ tự thời gian với `start`, `end`, `claim` và `sourceIds`. Mốc phải phủ kín tập. Chỉ mục tham chiếu dữ kiện cần ít nhất một nguồn hợp lệ. Bước đóng gói không đưa trích đoạn và ghi chú đánh giá nội bộ vào mô tả. Các lệnh gọi cũ không truyền chỉ mục vẫn dùng `fiction` và `credits` như trước.

## Đưa bản gốc lên YouTube

Xem hết `master.mp4`, nghe lại số và đơn vị, đọc chữ trên hình, kiểm tra nguồn, quyền dùng tư liệu, tiêu đề, mô tả, ảnh bìa và từng Short. Với gói mới có `masterHash`, CLI yêu cầu người duyệt xác nhận bản cuối tại máy trước khi tải lên. Thay `out` bằng đúng thư mục chứa bản phát hành.

```sh
npm run channel -- review --metadata out/youtube.json --confirm-reviewed
```

Khi gói có số liệu chưa được xác nhận bằng nhận dạng tiếng Việt, xem `numericSpeech.checkpoints` trong `youtube.json`. Nghe lại các khoảng giây đó trên bản phối và đối chiếu với lời gốc, phụ đề và hình. Sau khi kiểm tra từng số, thêm `--confirm-numbers` vào lệnh duyệt. Nếu số sai, sửa và dựng lại trước khi duyệt. Cờ này không ghi nhận kết quả ASR và không thể vượt chế độ bắt buộc ASR khi dựng.

Nếu bản cuối thực sự có thử nghiệm đã ghi trong `strategy.json` ở mục `applied`, thêm `--trial packaging-specific` hoặc mã tương ứng vào **cùng lệnh duyệt**. Lặp lại cờ cho từng thử nghiệm đã kiểm tra. Khi bỏ cờ, hồ sơ duyệt không xác nhận thử nghiệm nào. Lệnh kiểm tra dấu nhận diện của bản gốc, ảnh bìa, Shorts và chiến lược nếu có, rồi ghi `review.json`. Tệp này là xác nhận của người vận hành. Khi đổi bản dựng, đóng gói và duyệt lại. Gói cũ thiếu `masterHash` không có bước kiểm tra này.

Chỉ chạy lệnh tải khi đã quyết định gửi video lên kênh của tài khoản cấp quyền. Cấp OAuth access token qua biến môi trường `YOUTUBE_ACCESS_TOKEN` riêng cho tiến trình CLI với phạm vi `https://www.googleapis.com/auth/youtube.upload`. Giữ token ngoài hồ sơ, thư mục tập và lệnh Telegram.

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
node documentary/channel.mjs retention --metadata out/youtube.json --input rows.json --threshold 0.05 --synthetic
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
node documentary/channel.mjs retention --metadata out/youtube.json --input retention-thuc.json --video VIDEO_ID_11 --studio table.csv --save
```

Chọn một lệnh cho mỗi lần phân tích. Lệnh thứ hai chỉ dùng tệp cục bộ. Thêm `--save` để thay bản phân tích cũ bằng `feedback.json` bên cạnh tệp mô tả tập. Mục `suggestions` gợi ý xem lại tối đa năm khoảng giảm mạnh nhất. Mỗi gợi ý kèm chương, cảnh và mức giảm theo điểm phần trăm. Đây là giả thuyết biên tập cần đối chiếu với hình và tiếng, chưa xác định nguyên nhân. Lệnh không sửa kịch bản hoặc bản dựng.

Để so sánh các tập ở cùng tuổi, ghi ngày phát hành với `--published-on` và truyền cả `--from`, `--to`. Thêm `--thumbnail left` hoặc `--thumbnail bottom` khi biết chính xác ảnh bìa đã dùng xuyên suốt khoảng đo. Bỏ cờ này nếu thử nhiều ảnh trong cùng kỳ. Nếu theo dõi chi phí, nhập đồng thời `--editing-minutes` và `--cost-vnd` dưới dạng số nguyên không âm. Không thay dữ liệu thiếu bằng số 0. Thay đường dẫn, mã video, thời gian, ảnh bìa và chi phí trong lệnh mẫu sau bằng giá trị thực của bảy ngày đầu.

```sh
npm run channel -- retention --metadata out/youtube.json --input retention-thuc.json \
  --video VIDEO_ID_11 --studio table.csv --published-on 2026-12-01 \
  --from 2026-12-01 --to 2026-12-07 --thumbnail left \
  --editing-minutes 22 --cost-vnd 12000 --save
```

**Khi thử bằng dữ liệu mô phỏng**, luôn thêm `--synthetic` cho `retention`. Với `--save`, lệnh này ghi `feedback-synthetic.json` riêng và giữ nguyên `feedback.json`. Lệnh `index` bỏ qua dữ liệu được đánh dấu mô phỏng.

### Đo mức hiểu bằng hai câu hỏi sau khi xem

Chọn người đã xem đúng bản đăng trong cùng khoảng ngày của `retention --save`. Chia riêng khán giả phổ thông (`general`) và người có chuyên môn (`specialist`). Thống nhất trước ý nào cần nhớ, phần nào đã có bằng chứng và phần nào chỉ là giả định. Hỏi từng người trước khi giải thích thêm.

1. “Nếu kể lại cho một người bạn bằng một câu, bạn sẽ nói gì?” Đếm số người nói đúng ý chính theo nghĩa, không cần lặp đúng lời dẫn.
2. Nếu phim có giả thuyết, hỏi “Điều nào đã được kiểm chứng, điều nào mới là giả định?” Đếm số người phân biệt đúng. Bỏ hẳn `hypothesisCorrect` nếu không hỏi cả nhóm. Chỉ điền `0` khi đã hỏi và không ai trả lời đúng.

Mỗi người chỉ tính một lần trong một nhóm. `responses` là số người đã trả lời bộ câu hỏi, tối đa bằng số lượt xem của tập trong kỳ. Chỉ nhập số đếm gộp. Không đưa họ tên, mã người xem, câu trả lời thô hay nhận xét của biên tập viên vào tệp. Engine từ chối trường lạ và không suy ra mức hiểu từ lượt thích hoặc thời lượng xem.

Ví dụ sau dùng **số liệu mô phỏng**. Chép đúng `metadataHash`, `video`, `from`, `to` từ `feedback-synthetic.json` vào `survey-demo.json` trước khi chạy. Cần có số lượt xem trong báo cáo và còn đủ các tệp của bản xuất để kiểm tra.

```json
{
  "synthetic": true,
  "metadataHash": "<chép metadataHash từ báo cáo>",
  "video": "VIDEO_ID_11",
  "from": "2026-12-01",
  "to": "2026-12-07",
  "level": "general",
  "responses": 12,
  "mainIdeaCorrect": 9,
  "hypothesisCorrect": 6
}
```

```sh
npm run channel -- survey --metadata out/youtube.json --input survey-demo.json --synthetic --save
```

Với khảo sát thật, tạo tệp riêng từ các số đếm thực tế, bỏ trường `synthetic` và lấy bốn trường đối chiếu từ `feedback.json`. Bỏ `--save` để chỉ kiểm tra.

```sh
npm run channel -- survey --metadata out/youtube.json --input survey-thuc.json --save
```

Mỗi lần lưu thay toàn bộ kết quả cùng nhóm trong thư mục bản xuất. Dữ liệu thật ở `survey-general.json` hoặc `survey-specialist.json`. Lệnh `index` bỏ qua bản có đuôi `-synthetic.json`, sai bản dựng, sai video hoặc lệch kỳ đo. Không đưa khảo sát bản nháp trước phát hành vào vòng phản hồi này. Việc nhập số liệu không xác nhận duyệt phim và không cấp quyền đăng.

### Lập danh sách các tập đã dựng

```sh
node documentary/channel.mjs index --root build --channel "Phòng thí nghiệm nhỏ"
```

Lệnh quét thư mục dự án đã chỉ định và ghi lại `build/channel-history.json`. Mỗi lần chạy sẽ thay danh sách trước trong cùng thư mục. Chỉ các tệp `youtube.json` đúng tên kênh được lấy, bỏ qua thư mục ẩn, `draft`, `node_modules` và liên kết tượng trưng. Danh sách xếp theo lần ghi tệp mô tả gần nhất. Mỗi mục cho biết đường dẫn gói, thời lượng và số chương. Chỉ dùng phân tích khi `feedback.episode` khớp mã tập và `feedback.metadataHash` khớp `releaseHash` của gói. Gói mới có `mediaHash` trong `youtube.json` để nhận ra cả thay đổi hình, tiếng, ảnh bìa hay Shorts khi đóng gói lại. Khi gói có `masterHash`, hệ thống kiểm tra lại các tệp của bản phát hành trước khi đưa số liệu vào lịch sử. Nếu đã có `review.json`, hồ sơ này cũng cần khớp. Với gói cũ, kiểm tra bản phát hành bằng tay trước khi nhập số liệu. Lịch sử phản ánh gói hiện còn trên máy. Kiểm tra trạng thái phát hành trong Studio.

## Dùng số liệu để thiết kế thử nghiệm cho tập sau

**1. Nhập đúng dữ liệu của bản đã đăng.** Chạy một trong hai lệnh có `--save` ở trên. Ghi lại cùng khoảng ngày cho dữ liệu giữ chân, lượt xem và tỷ lệ nhấp. Nên so sánh các tập có cùng số ngày kể từ lúc đăng. Với tệp ngoại tuyến, CSV có thể bổ sung `Views` và `Average percentage viewed (%)`. Lượt xem phải là số nguyên viết liền. Nếu CSV thiếu lượt xem, có thể nhập riêng báo cáo tổng hợp qua `--overview-json`. Ví dụ dưới đây minh họa định dạng với số liệu giả lập trong `overview.json`.

```json
{
  "video": "VIDEO_ID_11",
  "views": 253,
  "averageViewPercentage": 43.2,
  "from": "2026-12-01",
  "to": "2026-12-28"
}
```

```sh
node documentary/channel.mjs retention --metadata build/ep01/release/youtube.json --input rows.json --video VIDEO_ID_11 --studio table.csv --overview-json overview.json --from 2026-12-01 --to 2026-12-28 --synthetic --save
```

Mã `video` phải khớp với `--video`. Nếu ghi ngày, dùng cả `from` và `to` khớp hai cờ tương ứng. Khi cung cấp cả hai tệp, lấy `ctrPercent` từ CSV và `overview.views`, `overview.averageViewPercentage` từ JSON. Lệnh trực tuyến `analytics --overview` lấy các chỉ số tổng hợp từ API. Tệp CSV do người vận hành chọn, cần tự đối chiếu khoảng ngày.

**2. Xem trước đề xuất.** Chạy lại [lệnh index](#lập-danh-sách-các-tập-đã-dựng) sau mỗi lần nhập dữ liệu thật hoặc đóng gói lại. Truyền tệp lịch sử vừa tạo khi lập kế hoạch. Ví dụ dưới đây dành cho tập tiếp theo của một loạt phim. Bỏ `--series` khi chỉ muốn xét các tập độc lập.

```sh
npm run --silent strategy -- --channel "Phòng thí nghiệm nhỏ" --series dien --video ep03 --history build/channel-history.json
node documentary/studio.mjs plan ep03/episode.json --series dien --history build/channel-history.json
```

- Không cung cấp lịch sử thì `feedback.status` là `disabled`. Sai kênh sẽ báo lỗi. Đọc đúng `series` từ `strategy.json` của gói, kể cả khi chưa có số liệu. Chỉ gắn dữ liệu cho gói có chiến lược nếu `releaseHash` và `context.channel` khớp. Gói mới dùng thêm `strategyHash` trong `youtube.json` để kiểm tra toàn bộ `strategy.json` trừ `releaseHash`. Thiếu tệp hoặc thay khai báo thử nghiệm sau khi đóng gói sẽ làm sai dấu kiểm tra, dù bản phim giữ nguyên. Gói cũ thiếu chiến lược chỉ thuộc nhóm tập độc lập.
- Mặc định xét tối đa `growth.window = 8` tập đủ điều kiện mới nhất, mỗi mã video YouTube và mỗi bản phát hành chỉ tính một lần. Bỏ qua tập đang sửa, các báo cáo cũ lệch bản phát hành, mã không hợp lệ, dữ liệu thiếu số lượt xem và tập dưới `growth.minViews = 100`. Đó là ngưỡng lượt xem chung của tập. Mẫu số của CTR là lượt hiển thị.
- `sampleSize` đếm tập, `counts` đếm riêng số quan sát của mỗi chỉ số. `metrics` dùng trung vị, mỗi tập có trọng số bằng nhau. Giá trị thiếu là `null`. `references` lưu mã rút gọn, lượt xem, giá trị từng chỉ số và khoảng ngày nếu có. Cần ít nhất `growth.minEpisodes = 2` tập có chung một chỉ số để chuyển từ `insufficient` sang `ready`.
- Các ngưỡng trong nhóm `growth` có thể điều chỉnh. Chỉ đề xuất khi trung vị chưa đạt và ít nhất `minEpisodes` tập trong nhóm so sánh chưa đạt. Mức giảm là mức giảm lớn nhất giữa hai mẫu liền kề trong từng đoạn, tính bằng điểm phần trăm. Đoạn thiếu cặp mẫu liền kề để trống. `--threshold` chỉ lọc các mốc cần xem lại trong báo cáo.

| Chỉ số trong `metrics` | Mục tiêu mặc định | Trường có thể thử |
| --- | --- | --- |
| `ctrPercent` | Từ `targetCtrPercent = 5`% | `growth.packaging` |
| `averageViewPercentage` | Từ `targetViewPercent = 50`% | `narrative.pacing` |
| `averageViewPercentage` của các tập có CTR đạt mục tiêu | Từ `targetViewPercent = 50`% | `content.angle` |
| `openingDropPoints` khi mẫu bắt đầu trước giây 30 | Dưới `dropPoints = 5` điểm | `narrative.hook` |
| `bodyDropPoints` từ giây 30 | Dưới `dropPoints = 5` điểm | `visual.graphics` |
| `mainIdeaPercent` kể lại đúng ý chính | Từ `targetComprehensionPercent = 80`% | `audience.knowledge` qua `explain-terms` |
| `hypothesisPercent` nhận ra giả thuyết | Từ `targetComprehensionPercent = 80`% | `audience.knowledge` qua `mark-hypotheses` |

Hai chỉ số cuối chỉ dùng khảo sát đúng `audience.level` có ít nhất `growth.minSurveyResponses = 10` người mỗi tập, ngoài các điều kiện chung. Không gộp hai nhóm, không tính dữ liệu thiếu là 0. `references[].survey` cho biết nhóm và số người trả lời. Nếu cả hai chỉ số đều thấp, thử từng thay đổi một rồi hỏi lại cùng câu ở tập sau. So sánh thử nghiệm cần đúng nhóm và đủ cỡ mẫu đã đặt khi đề xuất. Đặt `audience.comprehension` thành `off` để bỏ qua hai chỉ số. Mẫu tự nguyện không đại diện cho toàn bộ người xem và không chứng minh nguyên nhân.

**3. Chọn thử nghiệm và đo lại.** `feedback.experiments` xếp ưu tiên theo độ lệch tương đối nhân số quan sát, tối đa một đề xuất mỗi nhóm. Chỉ các trường còn mặc định mới nhận gợi ý. Xem `strategy.recommended` của lệnh `plan`, tự chỉnh nội dung tập và ghi nhận lựa chọn khi dựng. Ví dụ nếu đã áp dụng thử nghiệm `packaging-specific` trong danh sách đề xuất, dùng lệnh sau.

```sh
node documentary/studio.mjs render ep03/episode.json --series dien --history build/channel-history.json --trial packaging-specific --out build/ep03
```

Bản dựng lưu `strategy.json` riêng, gồm `applied` và mốc so sánh trước khi dựng. Studio chỉ ghi nhận mã được xác nhận bằng `--trial`. Giữ tệp này cùng `youtube.json`. Với ví dụ trên, sau khi xem và xác nhận thử nghiệm vẫn có trong bản xuất, chạy lệnh sau.

```sh
npm run channel -- review --metadata build/ep03/release/youtube.json --confirm-reviewed --trial packaging-specific
```

Khi có hồ sơ duyệt, chỉ các mã được xác nhận ở cả hai bước mới tham gia so sánh. Riêng thử nghiệm được bot phát hiện trong đề cương luôn cần xác nhận trên bản cuối. Sau khi có số liệu của tập mới, lặp lại hai bước đầu cho tập tiếp theo. `feedback.comparisons` đối chiếu từng thử nghiệm đã ghi nhận qua `baseline`, số tập nền `count`, giá trị mới `observed`, mục tiêu cũ `target`, chênh lệch `deltaPoints` và `metTarget`. Chênh lệch âm có lợi với mức giảm. Khi thử `content.angle`, chỉ so sánh nếu CTR của tập mới vẫn đạt `minCtrPercent` đã ghi lúc đề xuất. Khi nhiều thay đổi cùng lúc, `multipleChanges` là `true` và kết quả chỉ để tham khảo. Nếu `minEpisodes` lần thử riêng lẻ gần đây nhất đều chưa đạt và chưa cải thiện, mã đó vào `feedback.paused` trong cửa sổ đang xét.

Số liệu này giúp đặt giả thuyết cho lần dựng sau. Chủ đề, lịch đăng và nguồn người xem đều có thể ảnh hưởng đến kết quả. Không suy ra quan hệ nhân quả hoặc dùng hiệu suất kênh làm nguồn kiểm chứng nội dung phim. Giữ lịch sử kênh và các báo cáo phân tích ở nơi riêng tư.
