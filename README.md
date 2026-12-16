# video-engine

Dựng phim hoạt hình 2D bằng Python, Skia và FFmpeg. Dự án mẫu **Chiếc va li của AI** minh họa cách [contextd](https://github.com/philngt/contextd/blob/main/docs/build-system-model.md) chọn tài liệu cho từng nhiệm vụ. Bản gốc có 20 đoạn thoại, 15 cảnh, 2.532 khung hình và thời lượng 84,4 giây.

Phần dựng phim dùng mã Python để vẽ nhân vật, đạo cụ và chuyển động camera theo thời gian. VieNeu-TTS đọc lời kể bằng giọng Adam trên CPU. Nhạc nền và hiệu ứng âm thanh được tổng hợp bằng NumPy và SciPy.

## Chạy thử trong một phút

Đã kiểm thử trên Linux x86-64 với Python 3.12. Cần có `ffmpeg` và `ffprobe` trên PATH. Bản FFmpeg cần hỗ trợ libx264, AAC và bộ lọc ebur128. Trên Ubuntu có thể cài bằng `sudo apt install ffmpeg python3-venv`.

```bash
git clone https://github.com/philngt/video-engine.git
cd video-engine
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python video.py demo
```

Mở `build/demo.mp4` để xem sáu giây đầu ở 640 × 360, không có tiếng. Lệnh này không tải mô hình. Dùng `python video.py preview 3.7 24 36.8 57.4 82` để xem các khung hình PNG trong `build/stills/`.

## Dựng phim có lời kể

Trong môi trường đã cài các thư viện ở trên, chạy thêm ba lệnh sau.

```bash
python -m pip install -r requirements-voice.txt
python -m pip install --no-deps vieneu==3.8.7
python video.py build
```

Lần đầu chạy, chương trình tải khoảng 211 MB mô hình từ Hugging Face. Các tệp được kiểm tra SHA-256 trước khi sử dụng. Hai lệnh cài đặt riêng cho phép chỉ cài phần suy luận bằng CPU cần cho giọng có sẵn. Không cần GPU, API key hay dịch vụ đọc văn bản bên ngoài.

Đầu ra chính là `build/contextd-Chiec-va-li-cua-AI.mp4`, video H.264 1920 × 1080, 30 fps và âm thanh AAC stereo 48 kHz. Mở `build/contact-sheet.jpg` để xem nhanh 42 khung hình. Thời lượng thực tế phụ thuộc vào bản thu.

| Nhu cầu | Lệnh |
| --- | --- |
| Dựng bản 720p với hai tiến trình | `python video.py build --width 1280 --jobs 2` |
| Tải mô hình và tạo riêng các câu thoại | `python video.py speech` |
| Đọc lại câu thứ 6 và thứ 14, đếm từ 0 | `python video.py speech 5 13` |
| Dùng lại đủ 20 tệp WAV trong `build/voice/` | `python video.py build --reuse-voice` |
| Dùng bộ mô hình đã tải, chặn tải mới | `python video.py build --offline` |
| Kiểm tra lại bản MP4 đã dựng | `python video.py verify` |

Mặc định, bộ mô hình nằm ở `~/.cache/video-engine`. Có thể đổi bằng biến môi trường `VIDEO_ENGINE_MODELS` hoặc tùy chọn `--models`. Bộ nhớ đệm này gồm `Turbo/onnx_int8/` và `codec/`. Các lệnh dựng lại ghi đè đầu ra trong `build/`. Hãy lưu riêng bản phim muốn giữ.

## Chỉnh sửa phim mẫu

1. Chỉnh [lời kể](examples/railway/lines.txt), mỗi dòng là một đoạn. Khi sửa vài câu, dùng `speech` với số thứ tự tương ứng rồi `build --reuse-voice`. Chế độ này sử dụng nguyên các WAV đang có.
2. Chỉnh [nhân vật và cảnh](examples/railway/movie.py), [thứ tự và cách chuyển cảnh](examples/railway/direction.py). Hàm vẽ nhận thời gian tuyệt đối tính bằng giây. Hệ tọa độ thiết kế là 1600 × 900.
3. Chỉnh [nhạc](examples/railway/score.py) và [hiệu ứng](examples/railway/foley.py). Hiệu ứng bám theo mốc thoại trong `build/times.json`.
4. Chạy `preview` để kiểm tra hình hoặc `demo --seconds 12` để xem chuyển động, sau đó dựng lại bản đầy đủ.

[Timeline gốc](examples/railway/reference.json) giữ nhịp của bản đã dựng. Engine đo thời lượng WAV, giữ khoảng nghỉ giữa các câu và ánh xạ thời gian mới về các mốc hình gốc. Khi đổi số đoạn thoại, cần chỉnh cả timeline tham chiếu và các chỉ số câu trong mã hiệu ứng. Câu chuyện, hình minh họa và nhạc của phim mẫu được viết riêng. Nếu đổi sang chủ đề khác, bạn cần biên soạn các cảnh tương ứng.

## Kiểm thử

```bash
python -m unittest discover -s tests -v
```

Bộ kiểm thử chạy ngoại tuyến sau khi cài phụ thuộc cơ bản. Các bài kiểm tra bao gồm dựng MP4 qua ranh giới hai đoạn render, vẽ các chuyển cảnh, kiểm tra nhịp lời và xử lý trường hợp mất tệp mô hình. Sau mỗi lần `build`, [bộ kiểm tra](engine/verify.py) giải mã video, kiểm tra số khung, dấu thời gian, định dạng, thời lượng hai luồng và mức đỉnh âm thanh.

Có thể kiểm tra thêm lời đọc bằng Faster Whisper sau khi đã tạo các tệp thoại.

```bash
python -m pip install -r requirements-asr.txt
python video.py asr
```

Lệnh trên tải riêng mô hình Whisper small khi cần. Dùng `--model /path/to/model` để đọc mô hình đã tải. Tệp `build/qa.json` chứa câu gốc, bản nhận dạng và những chỗ cần nghe lại. Nhận dạng tự động có thể nhầm tên riêng và từ tiếng Anh.

## Tệp và nguồn tài nguyên

- [engine/](engine/) chứa phần tạo giọng, đồng bộ, phối âm, render song song và kiểm tra đầu ra.
- [examples/railway/](examples/railway/) chứa kịch bản và toàn bộ phần minh họa, âm nhạc của phim mẫu.
- [assets/fonts/](assets/fonts/) gồm Space Grotesk, DM Mono và Nunito. Giấy phép SIL Open Font License của từng font nằm cạnh tệp TTF.
- Các trọng số [VieNeu-TTS V3 Turbo](https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo) và [MOSS Audio Tokenizer Nano](https://huggingface.co/OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX) được tải theo phiên bản cố định trong [speech.py](engine/speech.py). Vui lòng xem điều khoản của từng nguồn khi phân phối lại.
