# Tạo lời đọc bằng VieNeu-TTS

[Hồ sơ mặc định](../assets/default-profile.json) chọn VieNeu-TTS Adam. Bản ghim trong dự án dùng cho tiếng Việt và tiếng Anh. Thử tên riêng và câu có từ mượn trước khi thu hết. Tạo được WAV cho một ngôn ngữ khác chưa đủ để xác nhận phát âm đúng. Có thể bỏ qua nếu dùng bản thu của người dùng hoặc phương án khác. Công cụ này chỉ tạo WAV. Agent tự viết phần ghép tiếng, hoạt hình và xuất phim.

Đặt `SKILL_DIR` là đường dẫn tuyệt đối tới thư mục chứa `SKILL.md` của bản plugin thực tế. Trong dự án, dùng môi trường ảo Python 3.12. Nếu cần khả năng dựng độc lập với plugin, sao chép hai tệp trong `scripts/` vào dự án và ghi lại đường dẫn tương đối tương ứng.

```bash
python -m pip install -r "$SKILL_DIR/scripts/requirements-voice.txt"
python -m pip install --no-deps vieneu==3.8.7
```

Tạo `lines.txt` bằng UTF-8 trong thư mục làm việc của phần thu, mỗi dòng là một đoạn cần đọc. Không thêm dòng trống. Chạy từ chính thư mục này.

```bash
python "$SKILL_DIR/scripts/vieneu_tts.py" --voice Adam
```

Tệp `voice/00.wav`, `voice/01.wav`… là PCM mono 48 kHz. Tệp `.txt` và `.voice` bên cạnh cho biết lời và preset. Đọc lại riêng các đoạn bằng cách thêm chỉ số từ 0 vào cuối lệnh. Cờ `--offline` dùng khi bộ nhớ đệm đã đủ. Có thể dùng `--models` hoặc biến môi trường `VIDEO_ENGINE_MODELS` để chỉ thư mục đó.

Lần đầu dùng cần khoảng 211 MB trọng số công khai. Script ghim phiên bản và kiểm tra SHA-256 trước khi suy luận trên CPU. Nếu chưa có trọng số hoặc thiết bị không thể chạy bộ đọc, báo rõ phần thiếu trước khi dựng phim có lời. Chỉ đổi giọng khi người dùng chọn. Với Telegram, chạy ngoại tuyến theo [hợp đồng dựng](contracts/telegram-render.md).
