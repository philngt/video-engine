# Tạo lời đọc bằng VieNeu-TTS

[Hồ sơ mặc định](../assets/default-profile.json) chọn VieNeu-TTS Adam. Bản ghim trong dự án dùng cho tiếng Việt và tiếng Anh. Thử tên riêng và câu có từ mượn trước khi thu hết. Tạo được WAV cho một ngôn ngữ khác chưa đủ để xác nhận phát âm đúng. Có thể bỏ qua nếu dùng bản thu của người dùng hoặc phương án khác. Công cụ này chỉ tạo WAV. Agent tự viết phần ghép tiếng, hoạt hình và xuất phim.

Đặt `SKILL_DIR` là đường dẫn tuyệt đối tới thư mục chứa `SKILL.md` của bản plugin thực tế. Trong dự án, dùng môi trường ảo Python 3.12. Nếu cần khả năng dựng độc lập với plugin, sao chép hai tệp trong `scripts/` vào dự án và ghi lại đường dẫn tương đối tương ứng.

```bash
python -m pip install -r "$SKILL_DIR/scripts/requirements-voice.txt"
python -m pip install --no-deps vieneu==3.8.7
```

Tạo `lines.txt` bằng UTF-8 trong thư mục làm việc của phần thu, mỗi dòng là một đoạn cần đọc. Không thêm dòng trống. Giữ số và đơn vị gốc để đối chiếu nguồn và làm phụ đề. Trước khi thu, xem thử bản đọc bằng Python chuẩn, không cần tải mô hình.

```bash
python "$SKILL_DIR/scripts/vieneu_tts.py" --normalize-only --language vi < lines.txt
```

Chọn `--language vi` cho bài tiếng Việt. Công cụ đổi `180 GW` thành “một trăm tám mươi ghi ga oát”, `17%` thành “mười bảy phần trăm”, `30.000 ₫` thành “ba mươi nghìn đồng” và `AI` đứng riêng thành “ây ai”. Công cụ cũng đọc ngày, giờ, khoảng giá trị và số âm. Dùng dấu chấm tách hàng nghìn và dấu phẩy thập phân như `1.234,50`. Viết đúng chữ hoa và thường của ký hiệu đơn vị. Kiểm tra các số còn sót, đơn vị lạ, mã sản phẩm và tên riêng trước khi thu. Với ký hiệu nhiều nghĩa, viết rõ cách đọc.

Có thể tách nhóm ba chữ số bằng khoảng trắng thường, khoảng trắng mảnh hoặc khoảng trắng không ngắt. Ví dụ, `1 500–2 000 kWh` được đọc là “một nghìn năm trăm đến hai nghìn ki lô oát giờ”. Phân biệt `12 mW` với `12 MW` và `2 mV` với `2 MV`. Các dạng `100 mWh` và `230 kHz` cũng được chuyển thành chữ.

Viết `ngày 3/4` cho mốc lịch, `phân số 3/4` hoặc `3/4 kg` cho tỷ lệ. Bản xem trước giữ nguyên `3/4` đứng riêng để người viết nhận ra chỗ còn mơ hồ. Lúc thu bằng chế độ tiếng Việt, công cụ dừng trước khi nạp mô hình nếu gặp dạng này, ngày không hợp lệ hoặc giờ sai. Hãy làm rõ trong câu gốc và xem lại bản đọc.

Chọn `--language en` để giữ nguyên tiếng Anh hoặc `--verbatim` cho lời đã phiên âm. Mặc định `--language auto` tìm dấu hiệu tiếng Việt trên từng dòng. Dòng chỉ có số và đơn vị được xử lý theo ngữ cảnh cả bài, kể cả khi chỉ thu lại một đoạn. Với bài rất ngắn hoặc không dấu, nên chỉ định ngôn ngữ.

Chạy từ thư mục chứa `lines.txt`. Nghe thử đoạn có số liệu trước khi thu hết.

```bash
python "$SKILL_DIR/scripts/vieneu_tts.py" --voice Adam --language vi 0
python "$SKILL_DIR/scripts/vieneu_tts.py" --voice Adam --language vi
```

Tệp `voice/00.wav`, `voice/01.wav`… là PCM mono 48 kHz. Mỗi đoạn có lời gốc (`00.txt`), lời thực sự gửi vào mô hình (`00.spoken.txt`) và tên giọng (`00.voice`). Đọc lại riêng các đoạn bằng cách thêm chỉ số từ 0 vào cuối lệnh. Cờ `--offline` dùng khi bộ nhớ đệm đã đủ. Có thể dùng `--models` hoặc biến môi trường `VIDEO_ENGINE_MODELS` để chỉ thư mục đó.

Lần đầu dùng cần khoảng 211 MB trọng số công khai. Script ghim phiên bản và kiểm tra SHA-256 trước khi suy luận trên CPU. Nếu chưa có trọng số hoặc thiết bị không thể chạy bộ đọc, báo rõ phần thiếu trước khi dựng phim có lời. Chỉ đổi giọng khi người dùng chọn. Với Telegram, chạy ngoại tuyến theo [hợp đồng dựng](contracts/telegram-render.md).
