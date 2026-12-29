# Ghép phim dài

`masterEpisode` trong [mix.mjs](mix.mjs) nhận từng đoạn đã dựng theo thứ tự. CLI chuẩn bị đường dẫn tuyệt đối tới các tệp cục bộ. Không truyền URL, mã FFmpeg hay tên tệp do người lạ gửi thẳng vào lớp ghép. FFmpeg và FFprobe phải có trong PATH. Dùng bản hỗ trợ libx264, AAC và drawtext.

## Đầu vào

- `inputs[].path` là MP4. Khi có `voice` (WAV đã căn từ đầu đoạn), bộ ghép dùng bản thu này thay cho toàn bộ âm thanh MP4. Khi thiếu `voice`, bộ ghép giữ luồng tiếng đầu tiên. Chỉ chấp nhận video không có tiếng nếu đoạn không khai báo lời. Phim đó vẫn có luồng AAC im lặng để giữ đồng bộ khi ghép.
- `cues` gồm các phần tử `{start, end, text}`, tính bằng giây từ đầu đoạn. `shots` dùng cùng quy ước với `{id, start, end}`. Trong mỗi danh sách, thời gian phải tăng dần và không chồng lấn. Nếu chỉ có `lines`, thời lượng mỗi dòng phụ đề được ước lượng theo độ dài chữ.
- `music` là một tệp âm thanh nền có quyền sử dụng. Nền được lặp, hạ âm lượng khi luồng chính phát tiếng và nhỏ dần ở cuối phim. `effects` gồm các phần tử `{path, start, gain}` tính từ đầu **toàn tập**. `gain` là hệ số âm lượng từ 0 đến 4, mặc định 0.35. Âm thanh có thể dùng WAV, MP3, M4A, OGG, FLAC hoặc AAC.
- `dir` là thư mục riêng của bản xuất. Dùng một thư mục khác cho mỗi công việc đang chạy. Có thể truyền `signal` để hủy. `width`, `height` và `fps` mặc định là 1920, 1080 và 30.

## Nhãn trên hình

Khi dựng phim tài liệu, mỗi đoạn truyền vào bộ ghép có `claim`. Bộ ghép in nhãn ở góc trên bên phải trong suốt đoạn, kể cả khi tắt tiếng. Cả bản xem thử và cảnh trích từ bản đầy đủ đều giữ nhãn. Khi bố trí chữ ở video ngang, chừa khoảng 30% chiều rộng bên phải trong 12% chiều cao trên cùng. Kiểm tra lại nếu số nguồn có nhiều chữ số.

| `claim` | Nhãn tiếng Việt | Ý nghĩa |
|---|---|---|
| `fact` | NGUỒN [1] | Đối chiếu theo số nguồn. Nhãn chỉ dẫn người xem tới căn cứ. |
| `hypothesis` | GIẢ THUYẾT | Diễn giải hoặc dự báo cần kiểm chứng thêm, kể cả khi dựa trên một số dữ kiện. |
| `fiction` | HƯ CẤU | Nhân vật hoặc diễn biến được sáng tác. |

Với `fact`, `sourceIds` phải có ít nhất một số nguyên dương. Nếu có hơn hai nguồn, nhãn hiển thị hai mã đầu và số lượng còn lại. Với `hypothesis` và `fiction`, nhãn luôn nêu tính chất của đoạn. `language` của kênh quyết định tiếng Việt (mặc định) hoặc tiếng Anh. `font` mặc định dùng DejaVu Sans Bold và có thể thay bằng đường dẫn tuyệt đối đến phông TTF hoặc OTF hỗ trợ ngôn ngữ đã chọn.

## Kết quả

| Tệp | Mục đích |
|---|---|
| `master.mp4` | H.264 và AAC stereo 48 kHz, lưu trên đĩa, không áp giới hạn 50 MB của bot |
| `preview.mp4` | Bản xem đầu phim, tối đa 180 giây, cạnh dài ngang tối đa 1280 px, giới hạn 50 MB hoặc mức `previewMaxBytes` thấp hơn |
| `captions.srt` | Phụ đề UTF-8 cho các đoạn có lời. Rà lại các mục `estimated` trước khi đăng |
| `mix-qa.json` | Kích thước, đỉnh tín hiệu dBFS, số khung và nhãn theo đoạn, nguồn mốc phụ đề, sai số lời nếu chạy ASR |
| `transcript.json` | Các đoạn lời nhận dạng kèm mốc thời gian, chỉ có khi bật ASR và có phụ đề |

Bộ ghép mã hóa lại từng đoạn khi in nhãn hoặc khi nguồn hình khác định dạng, thêm viền đen nếu cần để giữ tỷ lệ. Với tác vụ ghép không chèn nhãn, các tệp H.264 có cùng cấu hình bộ mã hóa, kích thước, tốc độ hình và định dạng điểm ảnh phù hợp sẽ được sao chép luồng hình. Các đoạn trung gian dùng PCM 48 kHz stereo để tránh cộng dồn độ trễ AAC. Dự trù thêm dung lượng cho video trung gian và khoảng 192 KB mỗi giây âm thanh PCM. Các bản trung gian được xóa khi hoàn tất hoặc khi xử lý ngoại lệ.

Bộ ghép kiểm tra thời lượng, số khung, đỉnh âm của đoạn có lời, giải mã thử toàn bộ hai bản xuất và kiểm tra kích thước bản xem. Mốc chương và cảnh trả về tính từ giây 0 của phim. Việc đổi bản xuất chỉ diễn ra sau khi kiểm tra. Phép đo đỉnh âm chưa đủ để đánh giá độ rõ của lời, biểu cảm, độ khớp của hình với lời hoặc chất lượng biên tập.

## Đối chiếu lời ngoại tuyến

Để dùng ASR, cài `faster-whisper` trong môi trường Python 3 được dùng khi dựng và đặt `VIDEO_ASR_MODEL_DIR` tới thư mục tuyệt đối chứa mô hình CTranslate2 đa ngôn ngữ đã tải sẵn. Không đặt tên model từ xa. Tác vụ dùng CPU int8 và chế độ ngoại tuyến. Có thể truyền đường dẫn qua tham số `asrModel` khi gọi trực tiếp. Nếu đã bật nhưng thiếu thư viện hoặc mô hình, việc xuất phim sẽ dừng kèm lỗi.

Bộ nhận dạng xử lý âm thanh của bản master. Mỗi đoạn nhận dạng được gán theo trung điểm thời gian. Báo cáo lưu số từ gốc, số phép sửa và tỷ lệ lỗi từ `wer` theo từng đoạn đầu vào sau khi chuẩn hóa Unicode, chữ hoa và dấu câu. Với tiếng Việt, mỗi đơn vị cách nhau bằng khoảng trắng được tính riêng. Đoạn rất ngắn hoặc câu vắt qua ranh giới có thể tăng sai số. Dùng kết quả để tìm đoạn cần nghe lại. Không tự loại phim dựa trên một ngưỡng WER.

Chạy `node --test test/documentary-mix.test.mjs` trong thư mục `server` để kiểm tra ghép phim với tệp thật và đối chiếu văn bản mà không cần cài mô hình ASR.
