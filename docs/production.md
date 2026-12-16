# Từ đề bài đến phim

Một yêu cầu như “giải thích contextd cho người mới” chưa xác định hoạt hình phải vẽ gì. Trước tiên hãy tìm câu trả lời cho ba câu hỏi. Người xem đang gặp vấn đề nào? Họ cần hiểu điều gì sau phim? Hành động nào trên hình sẽ giúp họ nhận ra điều đó?

Mỗi dự án có bốn tài liệu JSON, mỗi tài liệu mang `"version": 1`. [JSON Schema](../contracts/v1/) định nghĩa cấu trúc. [Bộ kiểm tra](../engine/contracts.py) kiểm tra thêm quan hệ giữa các tài liệu. Xem [một bộ dữ liệu hoàn chỉnh](../examples/sorting/) hoặc bắt đầu với `python video.py new ten-phim --template explainer`. Thay `ten-phim` trong các lệnh bên dưới bằng mã dự án.

## 1. Chốt ngữ cảnh và tiêu chí duyệt

Chọn [explainer](../templates/explainer/) khi cần làm rõ một ý, hoặc [walkthrough](../templates/walkthrough/) khi cần minh họa một thao tác. Để thêm một mẫu, tạo một thư mục riêng trong `templates/` với cùng bốn tên tệp. Chỉ đặt mặc định có thể dùng lại. Lệnh `new --template` đọc dữ liệu và bỏ qua mã Python. Bản nháp chưa đủ thông tin sẽ bị chặn khi kiểm tra.

Trong **context.json**, ghi lại đề bài ở `request`, người xem ở `audience`, một ý cần nhớ ở `takeaway` và thời lượng mục tiêu ở `target_seconds`. Tách điều người dùng yêu cầu trong `constraints` khỏi điều tự giả định trong `assumptions`. Dùng `acceptance` cho các dấu hiệu có thể quan sát khi xem phim, ví dụ “người xem thấy tài liệu được chọn thay đổi khi nhiệm vụ đổi”.

Mỗi mục trong `sources` có mã `id`, đường dẫn hoặc vị trí `ref` và nội dung đã kiểm tra `summary`. Với repo, ghi rõ tệp và phiên bản nếu có. Không đưa mật khẩu, token hoặc liên kết có chữ ký vào dự án. Với câu chuyện hư cấu thuần túy, để mảng rỗng và nêu giả định. Ví dụ một nguồn do người dùng cung cấp có thể viết như sau.

```json
{"id": "policy", "ref": "notes.md#doi-tra", "summary": "Đơn hàng cần mã biên nhận để đổi trả."}
```

Trong **production.json**, ghi chỉ dẫn nghệ thuật vào `style`. Agent chuyển chỉ dẫn đó thành bố cục và hành động trong storyboard. Các tham số vận hành gồm có

- `voice` chọn tên preset VieNeu như `Adam` hoặc `Thiện Minh`. Tên chính xác được đối chiếu lúc tải mô hình.
- `width` là chiều rộng xuất phim, ít nhất 160 và chia hết cho 32. Bản dựng hiện hỗ trợ khung ngang 16:9, 30 fps, âm thanh stereo 48 kHz.
- `backdrop` chọn `flat` hoặc `landscape`. `background` là màu nền dạng `#RRGGBB`. Từng cảnh có thể thay hai giá trị này.
- `soundtrack` chọn `generated` cho nhạc và hiệu ứng dựng sẵn, `voice-only` chỉ dùng lời đọc hoặc `custom` để viết bộ tạo âm thanh riêng.

Chạy `python video.py --project ten-phim validate --through production`. Nếu chỉ đang chốt mục tiêu, có thể dừng ở `--through context`. Bước này chưa đọc kịch bản hay mã dự án.

## 2. Viết lời và liên kết căn cứ

Trong **story.json**, đặt tên phim ở `title`. Thứ tự `beats` chính là thứ tự kể. Mỗi nhịp có một mã duy nhất, một mục đích, một đoạn lời đọc trên một dòng và danh sách mã nguồn đã khai báo. Ví dụ sau dựa trên nguồn `policy` ở bước 1.

```json
{
  "id": "receipt",
  "intent": "Giải thích vì sao nhân vật giữ biên nhận.",
  "line": "Muốn đổi hàng, Mai cần mã trên tờ biên nhận.",
  "evidence": ["policy"]
}
```

Đặt `evidence` thành `[]` với các đoạn hư cấu. Không gán nguồn giả. Khi kể bằng ví dụ, ghi lại chi tiết nào là phép so sánh trong `assumptions`. Kiểm tra liên kết bằng `python video.py --project ten-phim validate --through story`. Engine phát hiện mã trùng hoặc mã nguồn không tồn tại. Agent vẫn phải đọc nguồn và kiểm tra ý nghĩa từng khẳng định.

## 3. Thiết kế hoạt hình

Trong **storyboard.json**, `lead` là số giây trước câu đầu. Mỗi phần tử của `shots` tham chiếu một `beat`, theo thứ tự kể. Không chép lại lời thoại. `visual` giúp người dựng hiểu hành động muốn thể hiện và không hiện thành chữ trên hình.

```json
{
  "version": 1,
  "lead": 0.35,
  "shots": [
    {
      "beat": "receipt",
      "visual": "Mai nhấc biên nhận lên. Máy quay tiến lại gần dấu đỏ trên giấy.",
      "seconds": 2.8,
      "pause": 0.55,
      "sound": "chime",
      "at": 0.72,
      "camera": [
        {"at": 0, "x": 800, "y": 450},
        {"at": 1, "x": 818, "y": 446, "scale": 1.42}
      ],
      "layers": [
        {
          "kind": "person",
          "params": {"pose": "reach", "color": "#EC7157"},
          "keys": [{"at": 0, "x": 595, "y": 500, "scale": 1.65}]
        },
        {
          "kind": "paper",
          "params": {"color": "#EA5648"},
          "keys": [
            {"at": 0, "x": 900, "y": 550, "angle": 19, "scale": 1.35},
            {"at": 0.72, "x": 885, "y": 454, "angle": 3, "scale": 1.35}
          ]
        }
      ]
    }
  ]
}
```

- Tọa độ thiết kế là 1600 × 900, gốc ở góc trên trái. Vẽ `layers` theo thứ tự từ sau ra trước. Có thể dùng `person`, `robot`, `paper`, `box`, `bulb`, `circle`, `star` và `arrow`. Các hình nhận `color` và `flip`. Riêng người nhận `pose` gồm `idle`, `walk`, `think`, `reach`, `cheer`.
- Mỗi mốc trong `keys` có `at` từ 0 đến 1 tính theo câu thoại, `x` và `y` đặt tâm đối tượng. Tùy chọn `scale`, `angle` theo độ và `opacity` mặc định lần lượt là 1, 0 và 1 cho **từng mốc**. Một mốc cố định vị trí. Nhiều mốc cần tăng dần theo `at`. Máy nội suy chuyển động giữa hai mốc, giữ nguyên tư thế ngoài khoảng đó.
- `camera` dùng các mốc tương tự, với `x`, `y` là điểm thế giới chiếu lên tâm khung hình. Camera tác động đến các lớp phía trước nền, không nhận `opacity`.
- `sound` chọn `tap`, `swoosh`, `chime` hoặc `none`. `at` ở cấp cảnh đồng bộ âm thanh theo tỉ lệ trong câu, mặc định 0,5.
- `seconds` là độ dài dự kiến trên bản xem thử. `pause` là khoảng nghỉ sau câu. Bản cuối dùng thời lượng WAV, giữ nguyên khoảng nghỉ và ánh xạ chuyển động sang thời gian thực.

## 4. Xác định phần cần viết mã

Chạy `python video.py --project ten-phim plan`. Đọc kết quả `build/ten-phim/plan.json` trước khi viết mã. Kế hoạch giữ ngữ cảnh, cấu hình và `reference.clips` đã ghép lời, nguồn, hình và thời gian. `estimated_delta_seconds` là chênh lệch so với mục tiêu, tính theo nhịp dự kiến. `reuse` liệt kê các thành phần dùng lại. `extensions` liệt kê đúng phần việc phải viết riêng. Mỗi lệnh dựng đọc lại dữ liệu và lập lại kế hoạch. Không sửa tệp trong `build/` để đổi phim.

Nếu `extensions` rỗng, chuyển sang bước 5. Nếu cần hình chưa có, chẳng hạn một chiếc cân có hai đĩa, hãy thực hiện lần lượt các việc sau.

1. Thêm `"extensions": {"balance": "Vẽ cân hai đĩa nghiêng theo trọng lượng"}` ở cấp gốc storyboard. Dùng `"kind": "custom:balance"` cho lớp tương ứng và mô tả tham số riêng trong `params`. Tên phần mở rộng dùng chữ thường ASCII, chữ số và dấu gạch dưới, bắt đầu bằng chữ cái.
2. Chạy lại `plan`. Khi thấy `missing`, chạy `python video.py --project ten-phim scaffold`. Lệnh kiểm tra lại toàn bộ dữ liệu rồi tạo đúng tệp còn thiếu. Nó không ghi đè hàm có sẵn.
3. Triển khai `projects/ten-phim/extensions/balance.py` với hàm `draw(canvas, seconds, progress, params)`. Vẽ quanh gốc cục bộ. Engine lo vị trí, co giãn, góc quay và độ trong suốt. `seconds` là thời gian tham chiếu của phim, `progress` là tiến độ câu. Mỗi khung phải vẽ độc lập vì các tiến trình có thể dựng khác thứ tự.
4. Với nhạc `custom`, triển khai `extensions/soundtrack.py` bằng hàm `write(folder, timeline)`. Ghi `music.wav` và `foley.wav` vào thư mục tạm được truyền vào. Cả hai cần stereo 48 kHz và đúng `round(timeline["duration"] * 48000)` mẫu mỗi kênh. Xem [bản tham khảo](../engine/soundtrack.py).
5. Lập lại kế hoạch. `stub` cho biết khung hàm còn trống. `present` cho biết đã tìm thấy hàm phù hợp theo kiểm tra tĩnh. Vẫn cần xem bản dựng để đánh giá chất lượng. Các bước kiểm tra và lập kế hoạch không chạy Python của dự án. Chỉ dựng phần mở rộng có mã nguồn đã kiểm tra.

## 5. Dựng và duyệt

```bash
python video.py --project ten-phim preview
python video.py --project ten-phim demo
python video.py --project ten-phim speech
python video.py --project ten-phim build
```

`preview` xuất một PNG ở giữa mỗi câu, có thể truyền thêm mốc giây cụ thể. `demo` dựng tối đa sáu giây đầu không có tiếng. `speech` dùng khi cần đo lời trước. Với phim mới, có thể gọi thẳng `build` sau khi kiểm tra hình. Lệnh này thu những câu chưa có bản khớp theo vị trí, lời và giọng. `build --reuse-voice` yêu cầu đã có đủ bản khớp.

Đọc `times.json` để biết độ dài sau thu. Nếu chưa đạt mục tiêu, chỉnh lời và nhịp nghỉ. Xem `contact-sheet.jpg` và phim để kiểm tra kết quả, điểm nối, độ rõ của hành động và phát âm tên riêng. Đối chiếu từng mục trong `context.acceptance`. Kiểm tra tự động về số khung, âm thanh và dấu thời gian không đánh giá được người xem có hiểu đúng thông điệp hay không.

Tệp giao là `build/ten-phim/ten-phim.mp4`. Dựng lại cùng mã sẽ thay đầu ra trước đó. Muốn giữ nhiều phiên bản, hãy dùng các mã dự án khác nhau.
