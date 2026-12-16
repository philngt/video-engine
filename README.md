# video-engine

Mở thư mục repo trong **Codex hoặc Claude Code** rồi mô tả phim muốn làm bằng tiếng Việt. Ví dụ như sau.

> Tạo video khoảng 60 giây giải thích concept của https://github.com/philngt/contextd cho lập trình viên mới dùng AI. Kể bằng một tình huống đời thường và xuất MP4.

Khi muốn chỉnh phim, bạn có thể tiếp tục trong cùng phiên.

> Giữ nhân vật và lời kể. Đổi cảnh kết sang cận cảnh để thấy rõ vì sao nhân vật chọn đúng tài liệu. Dựng lại phim.

[AGENTS.md](AGENTS.md) và [CLAUDE.md](CLAUDE.md) dùng chung một quy trình. Agent đọc nguồn, viết kịch bản, lập storyboard và viết mã chuyển động. Engine dựng hoạt hình người que bằng Python và Skia, tạo giọng Adam tiếng Việt bằng VieNeu-TTS, phối nhạc và hiệu ứng, rồi dùng FFmpeg xuất MP4. Mặc định phim ít chữ, ngang 1920 × 1080 ở 30 fps. Không cần cài thêm plugin tạo video.

## Mở repo lần đầu

```bash
git clone https://github.com/philngt/video-engine.git
cd video-engine
```

Mở Codex hoặc Claude Code tại đây. Môi trường đã kiểm thử là Linux x86-64 với Python 3.12, FFmpeg và ffprobe trên PATH. Agent có thể chạy `python3.12 bootstrap.py` để tạo `.venv`, cài các gói Python và kiểm tra FFmpeg. Trên Windows dùng `py -3.12 bootstrap.py`. Lần đầu tạo giọng cần tải khoảng 211 MB mô hình. Máy có thể yêu cầu cấp quyền cài gói hoặc truy cập mạng.

## Dự án riêng cho mỗi phim

Mã nguồn nằm trong `projects/<id>/`. Phim nằm ở `build/<id>/<id>.mp4`. Có thể giữ nhiều dự án trong cùng một repo. Agent tự chọn mã dự án nếu bạn không chỉ định. Xem [hướng dẫn viết cảnh và đồng bộ lời](docs/production.md) nếu muốn tự chỉnh.

Để thử thủ công, sau khi chạy `bootstrap.py`, kích hoạt môi trường bằng `source .venv/bin/activate` trên Linux hoặc macOS, hoặc `.\.venv\Scripts\Activate.ps1` trong PowerShell.

```bash
python video.py new may-bay
python video.py --project may-bay preview
python video.py --project may-bay build
```

Các lệnh trên tạo và dựng **Đôi cánh của Nam** từ [mẫu ba cảnh](templates/short/). Hãy mở `build/may-bay/may-bay.mp4`. Lệnh `new` sao chép mẫu và có thể lưu đề bài qua `--brief`. Với đề bài mới, agent viết lại `brief.md`, `storyboard.json` và `scenes.py`. Khi dựng lại, engine chỉ thu các câu mới hoặc đã đổi theo vị trí.

## Phim mẫu contextd

Các lệnh bên dưới **không có cờ `--project`** và dành riêng cho phim gốc **Chiếc va li của AI**. Phim minh họa cách [contextd](https://github.com/philngt/contextd/blob/main/docs/build-system-model.md) chọn tài liệu theo nhiệm vụ. Bản gốc có 20 đoạn thoại, 15 cảnh, 2.532 khung hình và thời lượng 84,4 giây.

### Xem thử khi chưa cài giọng đọc

Nếu đã chạy `bootstrap.py`, chỉ cần chạy lệnh cuối trong môi trường đã kích hoạt. FFmpeg cần hỗ trợ libx264, AAC và bộ lọc ebur128.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python video.py demo
```

Mở `build/demo.mp4` để xem sáu giây đầu ở 640 × 360, không có tiếng. Lệnh này không tải mô hình. Dùng `python video.py preview 3.7 24 36.8 57.4 82` để xem các khung hình PNG trong `build/stills/`.

### Dựng phim có lời kể

Nếu đã chạy `bootstrap.py`, bỏ qua hai lệnh cài đặt.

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

### Chỉnh sửa phim mẫu

1. Chỉnh [lời kể](examples/railway/lines.txt), mỗi dòng là một đoạn. Khi sửa vài câu, dùng `speech` với số thứ tự tương ứng rồi `build --reuse-voice`. Chế độ này sử dụng nguyên các WAV đang có.
2. Chỉnh [nhân vật và cảnh](examples/railway/movie.py), [thứ tự và cách chuyển cảnh](examples/railway/direction.py). Hàm vẽ nhận thời gian tuyệt đối tính bằng giây. Hệ tọa độ thiết kế là 1600 × 900.
3. Chỉnh [nhạc](examples/railway/score.py) và [hiệu ứng](examples/railway/foley.py). Hiệu ứng bám theo mốc thoại trong `build/times.json`.
4. Chạy `preview` để kiểm tra hình hoặc `demo --seconds 12` để xem chuyển động, sau đó dựng lại bản đầy đủ.

[Timeline gốc](examples/railway/reference.json) giữ nhịp của bản đã dựng. Engine đo thời lượng WAV, giữ khoảng nghỉ giữa các câu và ánh xạ thời gian mới về các mốc hình gốc. Khi đổi số đoạn thoại, cần chỉnh cả timeline tham chiếu và các chỉ số câu trong mã hiệu ứng. Câu chuyện, hình minh họa và nhạc của phim mẫu được viết riêng. Khi đổi chủ đề, dùng `new` để có storyboard với số câu tùy ý.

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
