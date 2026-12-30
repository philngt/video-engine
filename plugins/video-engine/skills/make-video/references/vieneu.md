# Tạo lời đọc bằng VieNeu-TTS

[Hồ sơ mặc định](../assets/default-profile.json) chọn VieNeu-TTS Adam. Bản ghim trong dự án dùng cho tiếng Việt và tiếng Anh. Thử tên riêng và câu có từ mượn trước khi thu hết. Tạo được WAV cho một ngôn ngữ khác chưa đủ để xác nhận phát âm đúng. Có thể bỏ qua nếu dùng bản thu của người dùng hoặc phương án khác. Công cụ này chỉ tạo WAV. Agent tự viết phần ghép tiếng, hoạt hình và xuất phim.

## Cài bản Rust cho dự án độc lập

Đặt `SKILL_DIR` là đường dẫn tuyệt đối tới thư mục có `SKILL.md`. Dùng Python 3.11 trở lên để tải [VieNeu-TTS-Rust v0.2.8](https://github.com/vuisme/VieNeu-TTS-Rust/releases/tag/v0.2.8) đã biên dịch, mô hình Turbo Q8 và từ điển. Trình cài kiểm tra SHA-256 rồi đưa các tệp vào `~/.cache/video-engine/vieneu-rust-v0.2.8`. Tổng dung lượng tải khoảng 269 MB trên Linux x86-64. Có bản cho Linux và macOS x86-64 hoặc ARM64 cùng Windows x86-64.

```bash
python -I -B "$SKILL_DIR/scripts/setup_vieneu_rust.py"
```

Nếu cần tách khỏi plugin, sao chép cả `setup_vieneu_rust.py` và `vieneu_tts.py` vào cùng một thư mục. Khi dùng thư mục mô hình riêng, đặt `VIDEO_ENGINE_MODELS` hoặc truyền cùng một `--models` cho cả cài đặt và thu âm. Với Telegram hoặc Studio, dùng [quy trình cài trên máy chủ](../../../../../server/README.md#bật-dựng-phim) trước khi chạy tác vụ. Đừng chạy trình cài trong thư mục phim của bot.

## Chuẩn bị lời đọc

Tạo `lines.txt` bằng UTF-8 trong thư mục làm việc của phần thu, mỗi dòng là một đoạn cần đọc. Không thêm dòng trống. Giữ số và đơn vị gốc để đối chiếu nguồn và làm phụ đề. Trước khi thu, xem thử bản đọc bằng Python chuẩn, không cần tải mô hình.

```bash
python "$SKILL_DIR/scripts/vieneu_tts.py" --normalize-only --language vi < lines.txt
```

Chọn `--language vi` cho bài tiếng Việt. Công cụ đổi `180 GW` thành “một trăm tám mươi ghi ga oát”, `17%` thành “mười bảy phần trăm”, `30.000 ₫` thành “ba mươi nghìn đồng” và `AI` đứng riêng thành “ây ai”. Công cụ cũng đọc ngày, giờ, khoảng giá trị và số âm. Dùng dấu chấm tách hàng nghìn và dấu phẩy thập phân như `1.234,50`. Viết đúng chữ hoa và thường của ký hiệu đơn vị. Kiểm tra các số còn sót, đơn vị lạ, mã sản phẩm và tên riêng trước khi thu. Với ký hiệu nhiều nghĩa, viết rõ cách đọc.

Có thể tách nhóm ba chữ số bằng khoảng trắng thường, khoảng trắng mảnh hoặc khoảng trắng không ngắt. Ví dụ, `1 500–2 000 kWh` được đọc là “một nghìn năm trăm đến hai nghìn ki lô oát giờ”. Phân biệt `12 mW` với `12 MW` và `2 mV` với `2 MV`. Các dạng `100 mWh` và `230 kHz` cũng được chuyển thành chữ.

Viết `ngày 3/4` cho mốc lịch, `phân số 3/4` hoặc `3/4 kg` cho tỷ lệ. Bản xem trước giữ nguyên `3/4` đứng riêng để người viết nhận ra chỗ còn mơ hồ. Lúc thu bằng chế độ tiếng Việt, công cụ dừng trước khi nạp mô hình nếu gặp dạng này, ngày không hợp lệ hoặc giờ sai. Hãy làm rõ trong câu gốc và xem lại bản đọc.

Chọn `--language en` để giữ nguyên tiếng Anh hoặc `--verbatim` cho lời đã phiên âm. Mặc định `--language auto` tìm dấu hiệu tiếng Việt trên từng dòng. Dòng chỉ có số và đơn vị được xử lý theo ngữ cảnh cả bài, kể cả khi chỉ thu lại một đoạn. Với bài rất ngắn hoặc không dấu, nên chỉ định ngôn ngữ.

## Thu và chỉnh giọng

Chạy từ thư mục chứa `lines.txt`. Nghe thử đoạn có số liệu trước khi thu hết. Trong mỗi lần gọi, một tiến trình Rust đọc lần lượt các câu. Khi thu lại một câu, chỉ số dòng quyết định seed. Dòng vượt 600 ký tự sau chuẩn hóa được chia nhỏ và ghép lại thành một WAV.

```bash
python -I -B "$SKILL_DIR/scripts/vieneu_tts.py" --offline --backend rust --voice Adam --language vi 0
python -I -B "$SKILL_DIR/scripts/vieneu_tts.py" --offline --backend rust --voice Adam --language vi
```

Tệp `voice/00.wav`, `voice/01.wav`… là PCM mono 48 kHz. Mỗi đoạn có lời gốc (`00.txt`), lời thực sự gửi vào mô hình (`00.spoken.txt`) và tên giọng (`00.voice`). Đọc lại riêng các đoạn bằng cách thêm chỉ số từ 0 vào cuối lệnh. Cờ `--offline` dùng khi bộ nhớ đệm đã đủ. Có thể dùng `--models` hoặc biến môi trường `VIDEO_ENGINE_MODELS` để chỉ thư mục đó.

Với Rust, chọn `--speed` từ 0.5 đến 2, mặc định 1. Chọn phong cách bằng `--style auto`, `tu_nhien`, `tin_tuc` hoặc `doc_truyen`. Tùy chọn thử nghiệm `--emotion` nhận `neutral`, `vui`, `buon`, `gian`, `gap_gap`, `thi_tham`, `ke_chuyen`, `kinh_di` hoặc `trang_trong`. Giữ cùng tùy chọn cho các đoạn cần đồng nhất giọng, ghi lệnh vào hồ sơ và đo lại thời lượng sau khi đổi nhịp đọc.

```bash
python -I -B "$SKILL_DIR/scripts/vieneu_tts.py" --offline --backend rust --voice Adam --language vi --style doc_truyen --speed 0.95 --emotion ke_chuyen 0
```

## Dùng lại VieNeu Python

`--backend auto` ưu tiên bản Rust đã cài, tiếp tục dùng Python khi chưa có thư mục Rust. Có thể đặt `VIDEO_ENGINE_TTS_BACKEND` thành `auto`, `rust` hoặc `python`. Tham số dòng lệnh được ưu tiên. Nếu bản Rust đã cài thiếu tệp hoặc sai SHA-256, lệnh dừng để tránh trộn hai bộ đọc trong cùng phim. Chỉ đổi giọng khi người dùng chọn.

Trong môi trường ảo Python 3.12, cài bản ONNX cũ bằng các lệnh sau. Lần thu đầu bỏ `--offline` để tải khoảng 211 MB trọng số đã ghim. Sau đó thêm `--offline` khi thu.

```bash
python -m pip install -r "$SKILL_DIR/scripts/requirements-voice.txt"
python -m pip install --no-deps vieneu==3.8.7
python "$SKILL_DIR/scripts/vieneu_tts.py" --backend python --voice Adam --language vi
```

Khi không chạy được bộ đọc, báo rõ phần thiếu trước khi dựng phim có lời. Với Telegram, chạy ngoại tuyến theo [hợp đồng dựng](contracts/telegram-render.md).
