# Ghép phim dài

`masterEpisode` trong [mix.mjs](mix.mjs) nhận từng đoạn đã dựng theo thứ tự. CLI chuẩn bị đường dẫn tuyệt đối tới các tệp cục bộ. Không dùng URL làm đường dẫn đa phương tiện hoặc truyền mã FFmpeg hay tên tệp do người lạ gửi thẳng vào lớp ghép. FFmpeg và FFprobe phải có trong PATH. Dùng bản hỗ trợ libx264, AAC, drawtext và phụ đề mov_text.

## Đầu vào

- `inputs[].path` là MP4. Khi có `voice` (WAV đã căn từ đầu đoạn), bộ ghép dùng bản thu này thay cho toàn bộ âm thanh MP4. Khi thiếu `voice`, bộ ghép giữ luồng tiếng đầu tiên. Chỉ chấp nhận video không có tiếng nếu đoạn không khai báo lời. Phim đó vẫn có luồng AAC im lặng để giữ đồng bộ khi ghép.
- `cues` gồm các phần tử `{start, end, text}`, tính bằng giây từ đầu đoạn. `shots` dùng cùng quy ước với `{id, start, end}`. Trong mỗi danh sách, thời gian phải tăng dần và không chồng lấn. Nếu chỉ có `lines`, thời lượng mỗi dòng phụ đề được ước lượng theo độ dài chữ.
- `music` là một tệp âm thanh nền có quyền sử dụng. Nền được lặp, hạ âm lượng khi luồng chính phát tiếng và nhỏ dần ở cuối phim. `effects` gồm các phần tử `{path, start, gain}` tính từ đầu **toàn tập**. `gain` là hệ số âm lượng từ 0 đến 4, mặc định 0.35. Âm thanh có thể dùng WAV, MP3, M4A, OGG, FLAC hoặc AAC.
- `dir` là thư mục riêng của bản xuất. Dùng một thư mục khác cho mỗi công việc đang chạy. Có thể truyền `signal` để hủy. `width`, `height` và `fps` mặc định là 1920, 1080 và 30.

## Nhãn trên hình

Mỗi đoạn phim tài liệu có một `claim`. Mặc định `disclosureStyle` là `credit`. Cả bản gốc và bản xem thử đều chèn nhãn vào hình, độc lập với âm thanh và phụ đề.

| `claim` | Ví dụ | Thời gian hiển thị |
|---|---|---|
| `fact` | example.org [1] | 3,5 giây đầu, làm tròn theo khung hình. Nếu nhóm cảnh ngắn hơn, nhãn dừng khi hết nhóm. |
| `hypothesis` | Giả thuyết | Suốt đoạn diễn giải hoặc dự báo, kể cả khi có dữ kiện làm căn cứ. |
| `fiction` | Hư cấu | Suốt đoạn có nhân vật hoặc diễn biến được sáng tác. |

Các cảnh dữ kiện liền nhau trong cùng `chapter` và có cùng bộ nguồn dùng chung thời gian hiển thị. Đổi chương hoặc đổi bộ nguồn thì hiện lại. Trong `mix-qa.json`, mỗi mục `chapters` có nhãn ghi `label`, `labelPosition` và `labelFrames`. Giá trị 0 ở `labelFrames` nghĩa là thời gian ghi nguồn đã hết ở cảnh trước.

Với `fact`, `sourceIds` phải có ít nhất một số nguyên dương. `finishEpisode` truyền chỉ mục đã duyệt vào `evidenceSources`. Khi gọi trực tiếp, có thể truyền mảng gồm `id` và `url` công khai ở dạng chuẩn. Mọi mã nguồn đều phải khớp chỉ mục nếu có. Bộ ghép chỉ lấy tên miền từ URL, không tải tài liệu và không đưa ghi chú nội bộ lên hình. Nếu thiếu chỉ mục hoặc tên miền quá dài, nhãn dùng dạng `Nguồn [1]`. Với hơn hai nguồn, nhãn hiển thị hai mã và số lượng còn lại. Tra toàn bộ bằng bảng nguồn của tập.

Với cảnh quay ngang, chừa vùng từ 4% đến 55% chiều rộng và từ 75% đến 81% chiều cao cho nhãn. Các cảnh có `point.kind` là `chart`, `infographic`, `network`, `map`, `terminal`, `news` hoặc `social` dùng vùng góc phải phía trên, từ 55% đến 96% chiều rộng và 5% đến 11% chiều cao. Chừa dải dưới cùng từ 84% chiều cao cho phụ đề. Kiểm tra bố cục khi dùng khung nhỏ hoặc phông khác.

Đặt `disclosureStyle` thành `corner` nếu cần giữ nhãn chữ hoa ở góc trên bên phải suốt đoạn theo mẫu cũ. `language` của kênh quyết định tiếng Việt (mặc định) hoặc tiếng Anh. `font` mặc định dùng DejaVu Sans Bold và có thể thay bằng đường dẫn tuyệt đối đến phông TTF hoặc OTF hỗ trợ ngôn ngữ đã chọn.

## Phụ đề có thể bật tắt

Khi có `cues` hoặc `lines`, bộ ghép tạo `captions.srt` cho cả tập và nhúng một luồng chữ `mov_text` vào mỗi MP4 có lời trong khoảng xuất. Người xem có thể bật phụ đề trong trình phát. Luồng chữ được đặt tắt mặc định. Một số trình phát có thể bật theo tùy chọn của người xem. Bản xem thử cắt mốc kết thúc theo thời lượng thực và bỏ hẳn luồng chữ nếu chưa tới câu đầu tiên.

Phụ đề giữ cách viết để đọc trên màn hình, chẳng hạn `180 GW`. Câu dài được chia ở ranh giới từ, nhắm tới 42 ký tự mỗi dòng và tối đa hai dòng mỗi lần hiện. Mốc đầu và cuối của câu theo dữ liệu đầu vào, làm tròn tới mili giây. Mốc bên trong câu ước lượng theo độ dài từng phần. Dấu điều khiển, thẻ định dạng và mũi tên phân cách mốc được xử lý như văn bản thường để tránh tạo thêm lệnh hay mốc trong phụ đề.

Trong `mix-qa.json`, trường `subtitles` của `master` và `preview` ghi mã ngôn ngữ (`vie`, `eng` hoặc `und`), số mục hiển thị và trạng thái mặc định nếu có luồng chữ. Sau khi ghép, hệ thống kiểm tra định dạng, mã ngôn ngữ, thời lượng và cờ mặc định của luồng chữ. Bộ ghép còn giải mã phụ đề từ cả hai MP4 và đối chiếu từng mục với SRT tương ứng, kể cả thời điểm rút ngắn câu cuối bản xem thử. Các nhãn biên tập vẫn hiện khi người xem tắt phụ đề.

## Kết quả

| Tệp | Mục đích |
|---|---|
| `master.mp4` | H.264 và AAC stereo 48 kHz, lưu trên đĩa, không áp giới hạn 50 MB của bot |
| `preview.mp4` | Bản xem đầu phim, tối đa 180 giây, cạnh dài ngang tối đa 1280 px, giới hạn 50 MB hoặc mức `previewMaxBytes` thấp hơn |
| `captions.srt` | Phụ đề UTF-8 cho các đoạn có lời. Rà lại các mục `estimated` trước khi đăng |
| `mix-qa.json` | Kích thước, đỉnh tín hiệu dBFS, số khung và nhãn theo đoạn, nguồn mốc phụ đề, sai số lời nếu chạy ASR |
| `transcript.json` | Các từ nhận dạng kèm mốc thời gian, chỉ có khi bật ASR và có phụ đề |
| `mix-rejection.json` | Báo cáo riêng về lần bị chặn gần nhất do sai lời hoặc phụ đề, có mốc thời gian và mã cảnh nếu có. Tự xóa khi ghép thành công |

Bộ ghép mã hóa lại từng đoạn khi in nhãn hoặc khi nguồn hình khác định dạng, thêm viền đen nếu cần để giữ tỷ lệ. Với tác vụ ghép không chèn nhãn, các tệp H.264 có cùng cấu hình bộ mã hóa, kích thước, tốc độ hình và định dạng điểm ảnh phù hợp sẽ được sao chép luồng hình. Các đoạn trung gian dùng PCM 48 kHz stereo để tránh cộng dồn độ trễ AAC. Dự trù thêm dung lượng cho video trung gian và khoảng 192 KB mỗi giây âm thanh PCM. Các bản trung gian được xóa khi hoàn tất hoặc khi xử lý ngoại lệ.

Bộ ghép kiểm tra thời lượng, số khung, đỉnh âm của đoạn có lời, giải mã thử toàn bộ hai bản xuất và kiểm tra kích thước bản xem. Mốc chương và cảnh trả về tính từ giây 0 của phim. Việc đổi bản xuất chỉ diễn ra sau khi kiểm tra. Phép đo đỉnh âm chưa đủ để đánh giá độ rõ của lời, biểu cảm, độ khớp của hình với lời hoặc chất lượng biên tập.

## Đối chiếu lời ngoại tuyến

Để dùng ASR, cài `faster-whisper` trong môi trường Python 3 được dùng khi dựng và đặt `VIDEO_ASR_MODEL_DIR` tới thư mục tuyệt đối chứa mô hình CTranslate2 đa ngôn ngữ đã tải sẵn. Không đặt tên model từ xa. Tác vụ dùng CPU int8 và chế độ ngoại tuyến. Có thể truyền đường dẫn qua tham số `asrModel` khi gọi trực tiếp. Nếu đã bật nhưng thiếu thư viện hoặc mô hình, việc xuất phim sẽ dừng kèm lỗi.

Khi có cả `lines` và `cues`, nội dung phải khớp sau khi chuẩn hóa khoảng trắng. Với tiếng Việt, bản chữ gửi TTS ở `inputs[].spoken` cũng phải khớp kết quả chuẩn hóa của lời hiển thị. Ví dụ, phụ đề ghi `17%` còn lời chuẩn là “mười bảy phần trăm”. Nếu dùng bản ghi sẵn chỉ có `lines` hoặc `cues`, báo cáo không tính nó vào số bản chữ TTS đã kiểm tra.

Bộ nhận dạng xử lý âm thanh của bản master. Mỗi từ được gán vào đoạn chứa trung điểm thời gian của từ. Khi không có mốc từng từ, hệ thống dùng mốc của cả câu. Mỗi đoạn ưu tiên đối chiếu với `inputs[].spoken`, sau đó mới dùng lời gốc. Báo cáo lưu số từ, số phép sửa và tỷ lệ lỗi từ `wer` sau khi chuẩn hóa Unicode, chữ hoa và dấu câu.

Với tiếng Việt, hệ thống chuyển chữ số trong kết quả nhận dạng về dạng đọc rồi so sánh các cụm số theo thứ tự xuất hiện, gồm dấu, bội số, đơn vị và phần thập phân. Khi thiếu, thừa hay sai cụm số, lần ghép đó dừng trước khi thay bản đã duyệt. Lỗi `VIDEO_SPEECH` và báo cáo riêng giúp định vị đoạn cần nghe lại. Cách đọc tương đương nhưng viết khác hoặc từ nằm gần ranh giới cảnh có thể gây báo nhầm. Phép thử không xác nhận ý nghĩa toàn câu hoặc các chữ đã vẽ vào hình.

Xem `speech` trong `mix-qa.json` để biết số đoạn có lời, số đoạn có số liệu, số bản chữ TTS đã khớp và phạm vi kiểm tra âm thanh.

| `speech.audio` | Phạm vi |
|---|---|
| `unmeasured` | Có lời đăng ký nhưng chưa chạy nhận dạng. Cần nghe lại các số liệu quan trọng |
| `no-captions` | Không có lời đăng ký để đối chiếu |
| `numeric-asr` | Nhận dạng bản phối tiếng Việt, đối chiếu các cụm số nhận diện được |
| `wer-only` | Ngôn ngữ khác, chỉ đo sai số từ |

Đặt `VIDEO_REQUIRE_NUMERIC_ASR=1` hoặc truyền `requireNumericAsr: true` để chặn bản có lời chứa số liệu nếu thiếu mô hình hoặc ngôn ngữ chưa hỗ trợ đối chiếu số. Các tập không có lời vẫn dựng được ngoại tuyến. Khi đã cấu hình mô hình, sai số liệu tiếng Việt sẽ chặn bản xuất kể cả khi chưa bật yêu cầu bắt buộc. Chỉ số WER chung dùng để hỗ trợ nghe lại.

Chạy `node --test test/documentary-mix.test.mjs test/documentary-subtitles.test.mjs` trong thư mục `server` để kiểm tra ghép phim với tệp thật và đối chiếu văn bản mà không cần cài mô hình ASR.
