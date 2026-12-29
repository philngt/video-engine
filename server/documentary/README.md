# Dựng một tập phim nhiều chương

Hai cách dựng dùng chung khâu ghép phim và đóng gói. Telegram nhận đề bài bằng tiếng Việt và gọi Codex cho từng đoạn. CLI đọc danh sách cảnh do người dựng quản lý và chạy ngoại tuyến với tư liệu đã chuẩn bị. Có thể chạy thử các ví dụ CLI bên dưới mà không cần Codex, Telegram, tài khoản YouTube hay mô hình giọng đọc.

Với [mẫu chuyển ca](examples/dispatch.json), thử [hai cách dựng cùng một câu chuyện](DIRECTING.md) để so sánh sơ đồ với cảnh chuyển tác vụ giữa hai tủ máy. Khi chuẩn bị tập mới, xem [cách đối chiếu dữ kiện đến từng đoạn cắt](EVIDENCE.md) và [kiểm tra giọng đọc, phụ đề sau ghép](MIX.md).

## Mạch hình và lời đọc

Mở từ một chi tiết cụ thể và cho thấy cơ chế dẫn tới hệ quả. Chỉ đưa biểu đồ vào lúc cần đối chiếu. Ví dụ, khi nói đến hàng chờ đấu nối điện, cho thấy tủ máy chờ cấp nguồn, trạm điện đang hoạt động, rồi mới so sánh công suất. Khi dựng qua Telegram, người duyệt đề cương xem cả các chuyển cảnh giữa hai nhóm đoạn. CLI ghi cảnh báo `layoutWarnings` khi có từ ba cảnh đồ họa cùng loại liền nhau vào kết quả `plan`, `render` và `production.json`. Người dựng tự kiểm tra xem có cần đổi cách kể.

Giọng mặc định là Adam. Với kênh tiếng Việt, giữ nguyên `1,5 GW` trong lời gốc và phụ đề. [VieNeu](../../plugins/video-engine/skills/make-video/references/vieneu.md) nhận “một phẩy năm ghi ga oát”. Xem `lines` và `spoken` trong `evidence.json` khi hệ thống tự thu. CLI ưu tiên WAV có sẵn. Cả bản chính và bản xem thử đều có phụ đề có thể bật tắt khi có lời đi kèm. Bản xuất SRT giữ nguyên số và đơn vị.

## Dữ kiện, giả thuyết và hư cấu

Chuyển cảnh ngay tại điểm lời kể chuyển từ quan sát sang suy luận. Ví dụ trong [tập thử MOXIE](examples/evidence.json) dùng [báo cáo của NASA/JPL ngày 06/09/2023](https://www.jpl.nasa.gov/news/nasas-oxygen-generating-experiment-moxie-completes-mars-mission/). Sáu giây đầu cho biết thiết bị tạo tổng cộng 122 g oxy sau 16 lần vận hành. Tám giây sau đặt câu hỏi về khả năng mở rộng quy mô. Kết quả thử nghiệm chưa cho biết một nhà máy tương lai sẽ hoạt động ra sao.

| Phân loại | Điều kiện | Khán giả thấy gì |
| --- | --- | --- |
| `fact` | Có bản ghi nguồn, đoạn căn cứ và số liệu khớp. Nêu rõ đối tượng, đơn vị, phạm vi và thời điểm. | Tên miền và mã như **jpl.nasa.gov [1]** hiện tối đa 3,5 giây đầu nhóm cảnh cùng nguồn. Liên kết đầy đủ trong mô tả |
| `hypothesis` | Nêu giả định hoặc câu hỏi từ đầu đoạn. Nếu dựa vào tiền đề có thật, dẫn nguồn cho tiền đề đó. Bỏ tin đồn, cáo buộc hoặc câu nói không kiểm chứng. | Nhãn **Giả thuyết** suốt đoạn. Nguồn ghi kèm mốc này giải thích cơ sở của giả định. |
| `fiction` | Tình tiết sáng tác có chủ ý. Đặt `fiction: true` ở cấp tập. Không dùng nguồn như bằng chứng cho tình tiết hư cấu. | Nhãn **Hư cấu** suốt đoạn |

Bot chỉ cho phép trích dẫn các nguồn được đánh giá là nguồn gốc hoặc nguồn độc lập trong lần thẩm định đạt yêu cầu. Nếu thiếu bằng chứng, bot phải bỏ nhận định, thu hẹp theo điều đã biết hoặc viết lại thành giả thuyết. Một URL xuất hiện trong đề bài hoặc ghi công cảnh quay không đủ để chứng minh nội dung.

Một phiên đọc độc lập đối chiếu từng nhóm tối đa 12 đoạn với các bản ghi đã chọn trước khi dựng. Phiên này rà cả tên tập, ảnh bìa dự kiến, mô tả và đề mục. Nếu thiếu kết quả, máy chủ yêu cầu đánh giá lại. Đề cương không đạt có tối đa ba lượt viết, tính cả bản đầu tiên. Khi không có đề cương đạt, máy chủ dừng trước khi dựng. Các lần tiếp tục và sửa phim phải đối chiếu lại. Máy chủ tự chèn [nhãn ngắn và phụ đề tùy chọn](MIX.md) sau khi duyệt hình. Dùng `disclosureStyle` bằng `corner` để giữ mẫu cũ. Xem [quy tắc đóng gói kênh](CHANNEL.md) để biết cách áp dụng cho tiêu đề, ảnh bìa, mô tả và Shorts.

Bản xuất có `evidence.json` dành riêng cho biên tập viên, chứa nội dung cần kiểm tra, mốc thời gian, căn cứ và lý do đánh giá nếu có. `timeline.json` có bảng tham chiếu rút gọn. Mô tả công khai dùng tên loại, thời gian, mã và URL. Trước khi phát hành, đọc lại nguồn gốc, kiểm tra đơn vị và mốc thời gian, nhất là với câu dẫn, nội dung gây tranh cãi hoặc thông tin có thể thay đổi. Bước rà tự động dùng bản tóm tắt hoặc đoạn trích và vẫn có thể hiểu sai.

## Kế thừa định hướng và kiểm tra trước khi dựng

Dùng [chiến lược kênh](../strategy/README.md) cho `plan` và `render` với các cờ `--strategy`, `--series` và `--history`. Có thể đặt `strategy`, `series` và `history` trong JSON của tập. Đường dẫn trong JSON phải nằm trong thư mục dự án. Chỉ thêm `--trial <mã>` khi thực sự áp dụng gợi ý. Lưu `strategy.json` riêng cùng bản dựng để đo lại sau khi phát hành.

## Dựng bằng Telegram

Cài theo [hướng dẫn bot](../README.md) và bật chế độ dựng video như với phim ngắn. Đặt `--documentary` ngay sau `/video`. Các ví dụ là những lệnh riêng biệt. Thay mã kịch bản hoặc phim bằng mã trong `/queue` của chính bạn.

```text
/video --documentary Kể chuyện giả tưởng 5 phút, 3 chương về ngày AI đầu tiên phải trả tiền điện. Giọng Adam. Phân biệt giả định với dữ kiện.
/video --documentary --story 12
/video --documentary --silent Dựng đoạn thử 45 giây về nhà máy robot vào ca đêm.
/queue
/video --edit 15 Thay biểu đồ ở chương hai và giữ nguyên lời của các đoạn khác.
/retry 16
```

Bot viết đề cương trong `outline.json`, kiểm tra URL ghi công theo danh sách nguồn đã tra cứu và giữ chỉ dẫn tạo hình xuyên suốt. Mỗi đoạn được dựng trong thư mục riêng. Đoạn có diễn viên dùng thêm bước duyệt tạo hình. Sau khi duyệt từng đoạn, máy chủ ghi bản sao và dấu kiểm tra để có thể tiếp tục công việc. Lệnh sửa phim tạo phiên bản mới. Thay đổi nguồn, hướng hình ảnh, nhân vật hay cảnh liền kề có thể khiến nhiều đoạn cần dựng lại.

- Một kế hoạch có tối đa 48 chương, 64 đoạn mỗi chương, tổng cộng 512 đoạn và 7.200 giây. Mỗi đoạn dài 1–42 giây. Đây là giới hạn đầu vào. Khả năng hoàn thành còn phụ thuộc thời gian chạy, hạn mức model, bộ nhớ và dung lượng đĩa.
- `VIDEO_TIMEOUT_MINUTES` tính theo từng phương án. Nên thử một tập ngắn để đo chi phí trước. Khi bị gián đoạn trước lúc gửi, bot có thể dùng lại những đoạn đã duyệt và còn nguyên vẹn. Xem trạng thái trong `/queue`. Nếu chưa xác nhận việc gửi, kiểm tra Telegram trước khi thử lại.
- Mỗi đoạn vẫn chịu giới hạn của quy trình phim ngắn. Máy chủ ghép bản đầy đủ tại `film-XXXXXX/release/master.mp4` trong thư mục dữ liệu của bot. Telegram chỉ nhận `preview.mp4` dài tối đa 180 giây và không quá 50 MB. Lệnh `/queue` cho biết đường dẫn tương đối đến bản đầy đủ đã giao bản xem thử.
- Đặt `VIDEO_CHANNEL_PROFILE` tới bản sao của [channel.json](examples/channel.json) để chọn kênh dùng chung, giọng mặc định, màu, phông, ảnh bìa và ngân sách bản xem thử. Cài giọng qua `npm run setup:voice`, kiểm tra với `npm run check:voice`. Mặc định dùng Adam cho phim có lời. Xem các tùy chọn trong [hồ sơ kênh](CHANNEL.md).

## Dựng theo danh sách cảnh

Chạy lệnh từ thư mục `server` với Node.js 22.22 hoặc 24.2 trở lên theo [package.json](../package.json), Python 3, Pillow, DejaVu Sans và FFmpeg có FFprobe, libx264, AAC, drawtext. Ba mẫu robot cần Blender có Cycles trong PATH. Nên đặt tệp JSON của dự án riêng ở ngoài thư mục cài đặt. Chỉ dùng CLI với dự án tin cậy.

```sh
npm run studio -- plan documentary/examples/evidence.json
npm run studio -- render documentary/examples/evidence.json --workers 2
npm run studio -- render documentary/examples/episode.json --draft --workers 2
npm run studio -- render documentary/examples/episode.json --workers 2
npm run studio -- render documentary/examples/robots.json --draft
```

[Ví dụ đồ họa](examples/episode.json) có sáu cảnh trong 30 giây. [Ví dụ Blender](examples/robots.json) dài 17 giây. Cả hai là phim giả tưởng không lời. `plan` kiểm tra cấu trúc và tổng hợp nguồn. `render` mới đọc tư liệu hình và tiếng, chạy bộ dựng rồi kiểm tra kết quả. Mặc định xuất vào `build/<id>/draft` hoặc `build/<id>/release` bên cạnh tệp JSON. Với `--out ./phim` thì kết quả nằm trong `./phim/draft` hoặc `./phim/release`. Nháp chạy ở 640×360, 15 fps. Bản đầy đủ mặc định là 1920×1080, 30 fps.

Tệp tập phim có `id`, `title`, `chapters` và tùy chọn `channel` trỏ đến JSON cấu hình kênh. Mỗi chương có `title` và `shots`. Đặt các tệp đầu vào của tập trong cùng thư mục hoặc thư mục con. Tối đa 120 chương và 3.000 cảnh. Đường dẫn được tính từ chỗ đặt tệp tập phim.

| Trường của cảnh | Cách dùng |
| --- | --- |
| `id`, `kind` | Mã duy nhất trong tập và loại cảnh. Dùng `chart`, `infographic`, `network`, `map`, `terminal`, `news`, `social`, `robot-hall`, `council`, `crowd`, `dispatch`, `oxygen` hoặc `stock`. |
| `beat`, `variants`, `focus` | Khai báo hành động, trạng thái trước và sau, hình thay thế theo chiến lược và vùng cần quan sát. Nếu một cảnh có `beat` hoặc `variants`, khai báo `beat` cho mọi cảnh. Xem [hướng dẫn đạo diễn](DIRECTING.md). |
| `title`, `data` | Dữ liệu hiển thị. Xem ví dụ hoặc chạy `python3 ../plugins/video-engine/skills/make-video/scripts/documentary_visuals.py --help`. Với bản đồ, có thể dùng `data.geojson` chứa Polygon hoặc MultiPolygon WGS84. |
| `seconds`, `say`, `voice` | Cần ít nhất một trường. `seconds` là độ dài tối thiểu. `say` là một dòng để đọc và tạo phụ đề. Nếu đã có `voice` trỏ tới bản thu WAV, hệ thống dùng bản thu đó. Cảnh dài tối đa 600 giây, bao gồm lời. |
| `claim`, `sources`, `support` | Mỗi cảnh khai báo một loại. Ghi URL HTTPS và đoạn căn cứ từ bản ghi tương ứng theo cùng thứ tự. Bỏ trống hai mảng khi không dẫn nguồn. |
| `asset`, `offset` | Với `stock`, dùng mã trong danh mục tư liệu và giây bắt đầu. Xem [cách nhập, tìm và ghi công](STOCK.md). |

### Ghi căn cứ khi dùng CLI

Ở cấp tập, `sourceRecords` là danh sách do người dựng chuẩn bị sau khi đọc tài liệu. Mỗi mục gồm URL công khai chuẩn hóa `url`, phân loại `reliability` là `primary` hoặc `independent`, bản tóm tắt `summary` và lý do chọn `reason`. Với mỗi URL trong `sources` của cảnh, lấy nguyên một phần liên tục dài 12–800 ký tự từ bản tóm tắt tương ứng cho `support`. Đoạn này có thể là lời tóm tắt của người dựng, nên tránh trình bày như phát biểu nguyên văn của tác giả.

CLI chạy ngoại tuyến, kiểm tra cấu trúc và sự khớp của đoạn dẫn, đối chiếu chữ số cùng các ký hiệu đơn vị phổ biến trong lời và dữ liệu hiển thị. Giữ cùng cách ghi đơn vị và phân tách hàng nghìn với nguồn. Người dựng chịu trách nhiệm kiểm chứng bản ghi và ý nghĩa của từng nhận định. Lệnh `plan` báo số cảnh theo loại. Cảnh thiếu `claim` được xếp vào `hypothesis`, hoặc `fiction` nếu cả tập được khai báo hư cấu. Với lời giả thuyết tiếng Việt hoặc tiếng Anh, dùng tín hiệu điều kiện trong 120 ký tự đầu như “Nếu…”, “Giả sử…” hay “What if…”. Cung cấp `say` khớp lời thu sẵn trong `voice` cho các cảnh có lời ngoài hư cấu.

### Âm thanh và trích đoạn

Ở cấp tập, `music` là tệp nhạc có quyền sử dụng. `effects` gồm các mục `{file, start, gain}` tính từ đầu tập. Dùng `shortChapters` với chỉ số từ 0 để lấy tối đa 45 giây đầu của chương, hoặc `shorts` với các khoảng `{start, end, title}` do biên tập viên chọn. `thumbnailTimes` là các mốc tính bằng giây. Tất cả dựa trên độ dài sau khi ghép lời.

### Tiếp tục và chia việc

Chạy lại cùng lệnh để dùng lại cảnh đã kiểm tra trong `.cache`. Chọn 1–8 tiến trình bằng `--workers`. Dùng `--device gpu` khi Blender có thiết bị Cycles phù hợp. Mỗi máy cần cùng mã nguồn, dữ liệu, giọng và phiên bản công cụ. Ví dụ dưới đây chia hai nhóm cảnh trên ổ dùng chung. Chờ cả hai nhóm hoàn tất trước khi ghép. Dùng thư mục xuất riêng cho mỗi phiên bản phim.

```sh
npm run studio -- render documentary/examples/episode.json --out /shared/gao --shard 1/2
npm run studio -- render documentary/examples/episode.json --out /shared/gao --shard 2/2
npm run studio -- render documentary/examples/episode.json --out /shared/gao --assemble
```

Có thể [chia việc tự động bằng lệnh farm](../OPERATIONS.md) khi các tiến trình có chung thư mục. `--assemble` dừng nếu thiếu cảnh hoặc dữ liệu lưu bị thay đổi. Khi thay mô hình giọng hay phiên bản thư viện ngoài, chọn thư mục xuất mới để tránh dùng bản dựng cũ.

## Phân tích và vận hành kênh

```sh
npm run studio -- inspect ./reference.mp4 --captions ./reference.srt --out ./reference.json
npm run channel -- index --root ./documentary/examples/build --channel "Ngày mai thử nghiệm"
```

Lệnh `inspect` nhận MP4 cục bộ tối đa ba giờ. Có thể bỏ `--captions` nếu không có SRT. Lấy mẫu hai khung mỗi giây để ước lượng điểm cắt, màu, độ sáng và chuyển động. Đo khoảng lặng khi có âm thanh. Một liên kết YouTube chỉ hỗ trợ tra cứu theo cấu hình của bot. Cần bản video cục bộ để đo hình và tiếng.

Đặt `VIDEO_REFERENCE_REPORT` tới báo cáo trên và `VIDEO_CHANNEL_HISTORY` tới `channel-history.json` do lệnh `index` tạo. Báo cáo tham chiếu dành cho đề cương của chủ bot. [Strategy Layer](../strategy/README.md) đọc lịch sử để đề xuất thử nghiệm cho chủ bot hoặc người dựng qua CLI. Tên kênh trong lịch sử phải khớp hồ sơ. Chạy lại `index` sau khi thêm tập hoặc lưu kết quả phân tích.

1. Xem `master.mp4`, `timeline.json`, `mix-qa.json` và phụ đề khi có lời. Có thể đặt `VIDEO_ASR_MODEL_DIR` để đối chiếu lời với mô hình ngoại tuyến. Xem [ghép phim và kiểm tra âm thanh](MIX.md).
2. Kiểm tra nguồn, nhãn giả tưởng, `description.txt`, `youtube.json`, ảnh bìa và Shorts. Chọn đoạn cắt phù hợp sau khi xem lại trên màn hình dọc.
3. [Thao tác kênh](CHANNEL.md) là lệnh riêng của người vận hành. Việc dựng không tự đăng phim. Với gói mới, xác nhận bản đã xem qua `npm run channel -- review` trước khi tải. Lệnh tải lên cần xác nhận riêng và mặc định đặt video ở chế độ riêng tư. Chỉ đặt lịch khi đã duyệt bản đăng. Chỉ cấp khóa Pexels hoặc token YouTube cho tiến trình CLI cần dùng.
4. Sau khi có dữ liệu kênh, xem vị trí giảm tỷ lệ giữ chân theo chương và cảnh. Đối chiếu với nội dung trước khi thay đổi cách kể trong tập sau.

Chạy `npm test` tại `server` và `python3 -B -m unittest discover -s evals` tại gốc repo để kiểm tra hồi quy. Kiểm thử dùng dịch vụ giả lập cho tài khoản ngoài.
