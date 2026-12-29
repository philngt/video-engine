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
| Khán giả · `audience` | `viewer`, `goal`, `knowledge`, `level`, `comprehension`, `maxSentenceWords`, `maxFigures` | Chọn điểm nhìn, điều người xem nhận được và mức giải thích thuật ngữ. |
| Nội dung · `content` | `topic`, `angle`, `promise` | Giữ câu hỏi chính và đối chiếu điều phim hứa với điều phim cho thấy. |
| Kể chuyện · `narrative` | `hook`, `pacing`, `ending` | Lập đoạn mở, nhịp chuyển, khoảng nghỉ và kết phim. |
| Hình ảnh · `visual` | `profile`, `graphics`, `continuity` | Chọn phong cách, cách dùng chữ, đồ họa và chi tiết nối các cảnh. |
| Kiểm chứng · `evidence` | `standard`, `minSources`, `requirePrimary` | Đề cương tài liệu và Studio kiểm tra riêng từng dữ kiện. Mỗi nguồn cần đoạn trích khớp với hồ sơ được cấp. |
| Sản xuất · `production` | `voice`, `budget`, `maxSeconds`, `maxWorkers`, `maxPlans` | Chọn giọng, cách thử cảnh khó, thời lượng, số tiến trình dựng Studio và số phương án dựng lại của bot. |
| Tăng trưởng · `growth` | `objective`, `packaging`, `maxShorts`, `minViews`, `minEpisodes`, `window`, `targetCtrPercent`, `targetViewPercent`, `dropPoints`, `minSurveyResponses`, `targetComprehensionPercent` | Định hướng tiêu đề và ảnh bìa, giới hạn Shorts, chọn mẫu so sánh và mục tiêu thử nghiệm. |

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

## Kiểm tra mức hiểu

Mặc định `audience.level=general` hướng đến người mới khoảng 13–15 tuổi trở lên. Đây là mục tiêu biên tập. Chọn `specialist` cho người xem quen chuyên ngành. Cấu hình kế thừa đến từng cảnh giống các trường còn lại. Mức mặc định là `review`. Mỗi cảnh có thể thay số tiếng mỗi câu và số liệu mỗi ý.

```json
{
  "version": 1,
  "global": {
    "audience": {"level":"general","comprehension":"review","maxSentenceWords":22,"maxFigures":2}
  }
}
```

- `review` gửi cảnh báo cho người duyệt, cho phép bỏ qua khi ngữ cảnh đã rõ. `strict` buộc xử lý câu quá dài, dồn nhiều số, tỷ lệ mơ hồ và thuật ngữ hay chữ viết tắt chưa giải thích trong danh sách. Gợi ý về cách diễn đạt và ý nghĩa công suất chỉ có tính tham khảo. `specialist` bỏ các gợi ý dành riêng cho người mới. `off` tắt kiểm tra mức hiểu. Mọi lựa chọn đều giữ quy tắc bằng chứng.
- Độ dài đếm gần đúng theo cụm chữ hoặc số, tiếng Việt thường tính từng tiếng tách bằng khoảng trắng. Số thập phân và ngày viết với dấu gạch chéo tính một cụm. Kiểm tra từ chuyên môn và cách nói tập trung vào tiếng Việt. Số cảnh báo không đo khả năng hiểu hay xác nhận lứa tuổi phù hợp.
- Studio kiểm tra đề cương trước khi tổng hợp giọng, tính lại với thời điểm thật khi xuất và lưu `comprehension.json` riêng cạnh `strategy.json`. Khi lỗi bắt buộc, sửa kịch bản nguồn và chạy lại. Không tự ghi đè bản thu. Bot tài liệu có tối đa ba lần lập đề cương mới. Khi chỉ sửa lời, bot kiểm tra các số, đơn vị, nhãn và đoạn trích, sau đó gửi hai bản cho phiên duyệt độc lập.
- Sau khi hình đạt, bot thêm một lượt mô phỏng người xem với mỗi bản cuối có lời, kể cả từng đoạn tài liệu. Phiên này nhận chữ đưa vào máy đọc và mô tả hình từ phiên duyệt trước. Phiên duyệt nội dung đối chiếu ý được kể lại, chỗ chưa rõ, dữ kiện và giả định với đề bài. Khi cần, bot sửa lời hoặc hình trong giới hạn thử lại. Với tài liệu, lỗi lời đưa về đúng mã đoạn. Quy tắc tự động bắt buộc chạy trên toàn tập để tránh đòi giải thích lại ở từng đoạn. Phim thường dùng ngưỡng tự động cấp video vì dòng lời không ánh xạ trực tiếp sang cảnh. Phiên duyệt vẫn nhận định hướng theo cảnh.
- Khâu này không nhận dạng âm thanh. Dùng kiểm tra tiếng nói để đối chiếu bản thu và [khảo sát người xem](../documentary/CHANNEL.md#đo-mức-hiểu-bằng-hai-câu-hỏi-sau-khi-xem) để đo hiệu quả. Mặc định cần ít nhất 10 phản hồi mỗi tập cùng nhóm, 100 lượt xem mỗi tập và 2 tập đủ điều kiện. Mốc 80% giúp chọn thử nghiệm giải thích từ hoặc làm rõ giả định. Không dùng nhận xét của mô hình hay lượt xem thay cho câu trả lời.

### Rà lời có sẵn

Từ thư mục `server/`, tạo tệp JSON như bên dưới. `start` và `end` tính theo giây, có thể bỏ cả cặp. `id` dùng để ghép với cấu hình cảnh, mặc định theo thứ tự `speech-1`, `speech-2`. Hoặc đưa `release/evidence.json` của Studio có `entries[].lines` vào cùng lệnh.

```json
{"speech":[{"id":"c1-p1","start":0,"end":4,"text":"Con số ấy là 50%."}]}
```

```sh
npm run --silent comprehension -- --input timeline.json
npm run --silent comprehension -- --input release/evidence.json --strategy strategy/example.json \
  --channel "Tương lai gần" --series gioi-han-ai --video ai-cho-dien --language vi
```

Lệnh riêng chỉ đọc lời gốc, bỏ bản phiên âm TTS và thông tin khác. Mã thoát 0 khi được tiếp tục, 1 khi có lỗi bắt buộc, 2 khi đầu vào không hợp lệ. Báo cáo giữ tối đa 120 cảnh báo chi tiết, kèm số đếm đầy đủ. Giữ báo cáo nội bộ.

## Vòng phản hồi

1. Sau khi đăng, [nhập số liệu và lập lại chỉ mục](../documentary/CHANNEL.md#dùng-số-liệu-để-thiết-kế-thử-nghiệm-cho-tập-sau) bằng `analytics --overview --save` hoặc `retention --input ... --save` với lượt xem từ CSV hay JSON. CTR đến từ CSV Studio. Chạy `index` rồi dùng `channel-history.json` cho lần lập kế hoạch tiếp theo. Với dữ liệu giả lập, dùng `retention --synthetic --save` để ghi báo cáo riêng.
2. Mặc định xét tối đa 8 video gần nhất đủ điều kiện, cùng kênh và loạt phim, mỗi video từ 100 lượt xem. Bỏ qua bản thiếu dấu kiểm tra, sai bản phát hành, dữ liệu giả lập, trùng mã video hoặc trùng bản phát hành. Mỗi chỉ số cần ít nhất 2 tập không đạt và trung vị không đạt mục tiêu. Đây là tham số khởi đầu có thể thay đổi. Dữ liệu thiếu không được coi là 0. Thiếu lịch sử cho trạng thái `disabled`, thiếu mẫu cho `insufficient`.
3. Hệ thống loại các trường đã đặt trước khi xếp hạng đề xuất. Khi cảnh có ngưỡng riêng, hệ thống xét lại mẫu và mục tiêu của cảnh đó. Nếu cùng mã thử nghiệm có mốc so sánh khác nhau giữa các cảnh, báo cáo loại mã đó khỏi danh sách đề xuất. Thử nghiệm mở đầu chỉ tính cảnh đầu tiên. Ví dụ mức giảm lớn trước giây 30 có thể gợi ý đưa hành động chính lên sớm. Một cách mở đã đặt ở cảnh đầu được giữ nguyên. Không dùng hiệu suất người xem để nới chuẩn nguồn, đổi giọng hoặc cấp quyền công cụ.
4. `feedback.experiments` ghi đề xuất và lý do, `recommended` ghi những mã còn phù hợp, `applied` ghi thử nghiệm đã xác nhận. Với phim tài liệu của bot, phiên duyệt riêng đối chiếu đề cương và xác nhận qua `observedTrials`. Khi nhập số liệu, chỉ tính thử nghiệm của đề cương nếu người duyệt xác nhận lại trên bản cuối. Với Studio, chỉ thêm `--trial <mã>` vào lệnh dựng sau khi đã áp dụng. Với cả hai cách dựng, [duyệt bản phát hành](../documentary/CHANNEL.md#đưa-bản-gốc-lên-youtube) và ghi rõ từng mã còn hiện diện. Phim thường và lệnh xem trước không tự đánh dấu đã thử.
5. Bản dựng nhiều chương lưu `strategy.json` bên cạnh `youtube.json`. Giữ tệp chiến lược riêng tư. Mã đối chiếu gắn dữ liệu với bản dựng và khai báo thử nghiệm. Sau lần nhập tiếp theo, `feedback.comparisons` đối chiếu chỉ số với mốc trước thử nghiệm. Nhiều thay đổi cùng lúc được đánh dấu riêng. Thử nghiệm lặp lại không hiệu quả có thể bị tạm dừng. Chọn khoảng đo tương đương giữa các tập và xem kết quả như một quan sát, chưa đủ để kết luận nhân quả.

Để chọn đề tài và so sánh các tập cùng số ngày sau khi phát hành, xem [lịch thử năm tập](../OPERATIONS.md). Bot không tự kết nối kênh, đăng video hay sửa tệp chiến lược. Chỉ gói phim có hồ sơ phát hành và số liệu hợp lệ mới tham gia vòng đo lại qua lệnh `index`.
