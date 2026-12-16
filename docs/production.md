# Dựng một câu chuyện mới

Tạo dự án bằng `python video.py new chiec-khoa`. Thư mục `projects/chiec-khoa/` có sẵn một phim ba cảnh về máy bay giấy để thử ngay. Khi nhận đề bài khác, hãy thay câu chuyện, nhân vật, đạo cụ, chuyển động và âm thanh phù hợp. `--brief` dùng để lưu đề bài. Codex hoặc Claude Code đọc đề bài và viết phần sáng tạo.

## Viết trước khi vẽ

Trong `brief.md`, ghi điều người xem cần hiểu, nguồn đã đọc, chi tiết giả định và kết quả có thể nhìn thấy ở cuối phim. Ví dụ, để giải thích vì sao phải chọn đúng tài liệu cho AI, có thể cho một người thợ đứng trước chùm chìa khóa, đọc ký hiệu trên ổ rồi chọn đúng chìa. Xác định rõ ký hiệu tượng trưng cho điều gì trong sản phẩm.

Ở mỗi nhịp, thử tắt lời kể và xem người xem có hiểu hành động vừa thay đổi điều gì không. Dùng cảnh cận để chỉ ra nguyên nhân, rồi trở lại cảnh rộng để thấy hệ quả. Giữ hướng nhìn, vị trí tay và đạo cụ liên tục qua điểm nối.

## Khớp lời với hành động

`storyboard.json` là nguồn duy nhất của lời kể. Dưới đây là một cảnh ví dụ. Nếu dùng cảnh này, cần đăng ký hàm vẽ `unlock` trong `scenes.py`.

```json
{
  "title": "Chiếc chìa khóa",
  "lead": 0.35,
  "shots": [
    {
      "scene": "unlock",
      "line": "Lần này, chiếc khóa bật mở ngay.",
      "visual": "Cận cảnh răng chìa khớp vào ổ. Chốt bật lên, cánh cửa hé sáng.",
      "seconds": 2.6,
      "pause": 0.8,
      "sound": "tap",
      "at": 0.65
    }
  ]
}
```

| Trường | Cách dùng |
| --- | --- |
| `title` | Tên trong metadata MP4. Không tự hiện lên hình. |
| `lead` | Số giây trước câu đầu, mặc định 0,35. |
| `shots` | Mỗi mục ứng với một đoạn giọng Adam. Có thể thêm, bớt hoặc sắp xếp lại. |
| `scene` | Khóa trong `SCENES`. Dùng tên riêng cho từng hành động khác nhau. |
| `line` | Một dòng thoại. Viết cách đọc của tên riêng và từ viết tắt nếu cần. |
| `visual` | Chỉ dẫn để agent viết hoạt hình. Nội dung này không hiện lên hình. |
| `seconds` | Độ dài dự kiến cho phần có lời khi xem thử, từ 0,1 đến 300 giây. Bản cuối dùng độ dài WAV thực tế. |
| `pause` | Khoảng nghỉ sau câu, từ 0,05 đến 60 giây, kể cả câu cuối. Mặc định 0,28 giây và 0,85 giây ở cuối phim. |
| `sound` | `tap` cho va chạm, `chime` cho điểm nhấn, `swoosh` cho chuyển động nhanh, mặc định `none`. |
| `at` | Vị trí của hiệu ứng trong câu, từ 0 đến 1. Ví dụ 0,65 là lúc đã đọc 65% câu. |

## Viết hoạt hình

Giữ bộ nối `__init__.py`. Thay các hàm vẽ trong [scenes.py](../templates/short/scenes.py) rồi đăng ký chúng trong `SCENES`. Hàm `draw(canvas, seconds, scene, progress)` được gọi cho từng khung hình.

- Dùng hệ tọa độ 1600 × 900. Có thể tận dụng các hàm vẽ như `person`, `robot`, `line`, `poly`, `g` và `cam` của [movie.py](../examples/railway/movie.py). Đặt `m.C = canvas` trước khi gọi chúng.
- `progress` đi từ 0 đến 1 trong câu. Trước câu đầu giá trị là 0. Trong khoảng nghỉ, cảnh trước giữ ở 1. Dùng `seconds` cho chuyển động liên tục như gió, chớp mắt và nhịp thở. Đồng bộ điểm chạm với `at`.
- Khung hình có thể được vẽ song song hoặc nhảy thẳng tới một thời điểm. Vẽ lại toàn cảnh từ tham số đầu vào, không dựa vào khung trước. Khôi phục canvas sau từng phép biến đổi.
- Muốn thay phần âm thanh, sao chép [soundtrack.py](../engine/soundtrack.py) vào thư mục dự án. Engine ưu tiên bản riêng. Script chạy trong `build/<id>/`, đọc `times.json` và ghi `music.wav`, `foley.wav` stereo 48 kHz với đúng `round(duration * 48000)` mẫu mỗi kênh.

## Kiểm tra và sửa

Ví dụ dưới đây dùng Python của môi trường đã cài qua `bootstrap.py`.

```bash
python video.py --project chiec-khoa preview
python video.py --project chiec-khoa demo
python video.py --project chiec-khoa speech
python video.py --project chiec-khoa build
python video.py --project chiec-khoa verify
```

`preview` mặc định xuất một PNG ở giữa mỗi câu. Truyền thêm các mốc giây tham chiếu để kiểm tra chi tiết. `demo` dựng tối đa sáu giây đầu không tiếng theo thời lượng dự kiến. `speech` tạo các WAV và ghi thời lượng đo được vào `build/chiec-khoa/times.json` khi đủ câu. Nếu phim dài quá, rút gọn lời rồi chạy `build` để cập nhật. Thay `seconds` chỉ đổi thời gian tham chiếu của hoạt hình.

`build` dùng lại những bản thu có cùng chỉ số và lời kể. Dùng `speech 0 2` để chủ động đọc lại câu đầu và câu thứ ba. `build --reuse-voice` sẽ báo lỗi nếu có câu thiếu hoặc đã sửa. Có thể thêm `--models` và `--offline` như với phim mẫu. Khi cần đối chiếu lời đọc, cài `requirements-asr.txt` và chạy `python video.py --project chiec-khoa asr`.

Mở `build/chiec-khoa/chiec-khoa.mp4` và `build/chiec-khoa/contact-sheet.jpg`. Kiểm tra tên riêng, âm đầu và cuối câu, động tác khớp tiếng, chữ ngoài ý muốn, vị trí qua điểm cắt và độ dài đoạn kết. Mỗi lần dựng lại sẽ thay bản xuất cùng mã. Giữ mã nguồn phim trong `projects/`. Thư mục `build/` chỉ chứa kết quả có thể tạo lại.
