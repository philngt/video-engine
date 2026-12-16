# Video Engine v1

Đây là bản lưu để dựng lại các dự án cũ. Chạy lệnh trong thư mục `legacy/`. Phim mới dùng [quy trình ở thư mục gốc](../README.md).

Mở repo trong Codex hoặc Claude Code và mô tả phim bạn muốn làm.

> Làm video khoảng 60 giây giải thích concept của https://github.com/philngt/contextd cho người mới dùng AI. Kể bằng một tình huống đời thường và xuất MP4.

[Codex](docs/agents-v1.md) và [Claude Code](docs/claude-v1.md) cùng dùng [quy trình sản xuất](docs/production.md). Agent đọc nguồn, xác định điều cần giải thích, soạn lời và mô tả hoạt hình. Engine kiểm tra các tệp dữ liệu, tính thời gian, dựng hình và phối âm. Chỉ viết Python riêng khi một yêu cầu vượt quá khả năng dựng sẵn.

## Một phim bắt đầu bằng bốn tệp

| Tệp trong `projects/<id>/` | Nội dung | Contract |
| --- | --- | --- |
| `context.json` | Đề bài, người xem, điều cần nhớ, nguồn, giả định, mục tiêu và tiêu chí duyệt | [Context v1](contracts/v1/context.schema.json) |
| `production.json` | Phong cách, giọng, khổ hình, nền và cách phối âm | [Production v1](contracts/v1/production.schema.json) |
| `story.json` | Tiêu đề, thứ tự kể, mục đích, lời thoại và nguồn của từng nhịp | [Story v1](contracts/v1/story.schema.json) |
| `storyboard.json` | Cảnh tương ứng, đạo cụ, diễn xuất, camera, thời gian và hiệu ứng | [Storyboard v1](contracts/v1/storyboard.schema.json) |

Hai mẫu [explainer](templates/explainer/) và [walkthrough](templates/walkthrough/) đặt sẵn quy ước cho phim giải thích và phim hướng dẫn. Cả hai để trống câu chuyện. Các phim đã dựng nằm riêng trong [examples/](examples/).

Khi chỉnh phim, có thể yêu cầu trực tiếp trong phiên làm việc.

> Giữ lời kể và giọng Adam. Đổi cảnh kết sang cận cảnh để thấy vì sao nhân vật chọn đúng tài liệu. Dựng lại phim.

## Chạy thử

Đã thử trên Linux x86-64, Python 3.12. Cần FFmpeg và ffprobe trên PATH với libx264, AAC và bộ lọc ebur128. Agent có thể chạy phần thiết lập lần đầu. Trên Windows dùng `py -3.12 bootstrap.py` và `.\.venv\Scripts\Activate.ps1` trong PowerShell.

```bash
git clone https://github.com/philngt/video-engine.git
cd video-engine/legacy
python3.12 bootstrap.py
source .venv/bin/activate
python video.py new thu-phim --from-example sorting
python video.py --project thu-phim plan
python video.py --project thu-phim preview
python video.py --project thu-phim build
```

Ví dụ [Hai tờ phiếu bay](examples/sorting/) chỉ có bốn tệp JSON. Mở `build/thu-phim/thu-phim.mp4` để xem phim và `build/thu-phim/contact-sheet.jpg` để kiểm tra nhanh. Lần đầu thu giọng cần tải khoảng 211 MB mô hình có kiểm tra SHA-256. Bộ nhớ đệm mặc định ở `~/.cache/video-engine`. Dùng `--models` hoặc biến `VIDEO_ENGINE_MODELS` để đổi thư mục. Có thể thêm `--offline` khi đã đủ mô hình.

## Khi tạo phim mới

```bash
python video.py new phim-moi --template explainer --brief "Giải thích cách chọn tài liệu cho AI"
```

`new` lưu đề bài và tạo bản nháp. Agent hoàn thiện dữ liệu theo [hướng dẫn](docs/production.md). Lệnh `validate` báo các trường thiếu. Lệnh `plan` kiểm tra liên kết và tạo `build/phim-moi/plan.json` với danh sách thành phần dùng lại, phần cần triển khai và thời lượng dự kiến. Thay đổi đề bài trong JSON không tự viết lại nội dung hay tạo cảnh. Hãy giao yêu cầu sáng tạo cho agent.

| Nhu cầu | Lệnh sau `python video.py --project phim-moi` |
| --- | --- |
| Kiểm tra ngữ cảnh và cấu hình | `validate --through production` |
| Kiểm tra cả kịch bản | `validate --through story` |
| Kiểm tra toàn bộ dữ liệu | `validate` |
| Lập kế hoạch mà không chạy mã dự án | `plan` |
| Tạo khung hàm cho phần mở rộng còn thiếu | `scaffold` |
| Xem thử hình và chuyển động | `preview` hoặc `demo --seconds 3` |
| Thu lại câu thứ nhất và thứ ba | `speech 0 2` |
| Xuất phim 720p với hai tiến trình | `build --width 1280 --jobs 2` |
| Kiểm tra MP4 gần nhất | `verify` |

## Dự án cũ và tài nguyên

Chọn phim bằng `--project <id>` hoặc `--example <id>`. Lệnh không chọn phim sẽ báo thiếu đối số. Trước đây, bỏ `--project` sẽ tự chọn phim đường sắt. Các dự án Python cũ trong `projects/` vẫn có thể dựng bằng mã dự án cũ.

- `python video.py --example railway build` dựng [Chiếc va li của AI](examples/railway/) về [contextd](https://github.com/philngt/contextd). Kết quả nằm tại `build/_examples/railway/railway.mp4`.
- `python video.py --example paper_plane build` dựng [Đôi cánh của Nam](examples/paper_plane/). Phim này từng nằm trong mẫu `short`.
- Font trong [assets/fonts/](assets/fonts/) đi kèm giấy phép SIL Open Font License. Trọng số [VieNeu-TTS V3 Turbo](https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo) và [MOSS Audio Tokenizer Nano](https://huggingface.co/OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX) dùng phiên bản cố định trong [speech.py](engine/speech.py). Xem điều khoản của từng nguồn khi phân phối lại.

## Kiểm thử

```bash
python -m unittest discover -s tests -v
```

Bộ kiểm thử chạy ngoại tuyến sau khi cài `requirements.txt` và FFmpeg. Để đối chiếu lời đọc bằng Faster Whisper, cài thêm `requirements-asr.txt`, sau đó chạy `python video.py --project thu-phim asr`. Có thể dùng `--model /path/to/model` để đọc mô hình có sẵn. Tệp `qa.json` dùng để tìm chỗ cần nghe lại.
