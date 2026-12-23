# Giữ nét riêng khi quay đầu

[character_face.py](../scripts/character_face.py) tính các điểm để vẽ mặt 2D từ chính diện đến góc ba phần tư. Chỉ dùng thư viện chuẩn Python. Đặt một bộ tỷ lệ cố định cho mỗi vai trong `cast.py`. Đưa góc đầu và diễn xuất vào mã cảnh. Có thể xuất kết quả bằng `json.dumps` rồi dùng Canvas hoặc SVG. Nếu dùng công cụ khác, giữ cùng nguyên tắc tách tỷ lệ khỏi cử động.

```python
import sys
sys.path.insert(0, "make-video/scripts")
from character_face import Face

# Hai cấu trúc để thử độ khác biệt khi bỏ tóc và màu áo.
long_face = Face(width=.69, jaw=.64, eye_line=.48, spacing=.39, eye_width=.195,
                 tilt=-.08, nose_width=.16, mouth_width=.34, aperture=.245, nose_length=.402)
broad_face = Face(width=.855, jaw=.86, eye_line=.54, spacing=.44, eye_width=.165,
                  tilt=.12, nose_width=.236, mouth_width=.386, aperture=.34, nose_length=.315)

pose = long_face.pose((380, 260), 220, yaw=.52, roll=.08, gaze=(.65, .3),
                      brows=(.25, .1), blink=0, smile=.3, opening=.08, marks=[(.52, .64)])
```

Chọn số đo theo từng nhân vật. `width` và `eye_line` tính theo chiều cao đầu, đo từ đỉnh xuống. `jaw` là bề ngang hàm theo bề ngang đầu. `spacing` là khoảng cách tâm hai mắt. Khoảng này cùng bề rộng mắt, mũi và miệng tính theo bề ngang đầu. `tilt` và `aperture` là độ nâng đuôi mắt và độ mở mí theo bề rộng mắt. `nose_length` tính từ đường mắt đến chân mũi theo khoảng từ mắt đến cằm.

## Dùng điểm vẽ

- `pose(center, height, ...)` nhận tâm đầu, chiều cao đầu khi nghỉ và góc tính bằng radian. Trục y đi xuống. `yaw` dương quay về bên phải khung hình, hợp lệ trong khoảng ±π/4. `roll` xoay quanh tâm, đã tính vào mọi điểm. Với góc nghiêng sâu hơn, vẽ riêng đường trán, sống mũi và cằm, khuất mắt xa hoặc dùng mô hình 3D.
- `contour` đi từ đỉnh đầu quanh hàm về phía còn lại. Nối thành đường kín và làm mềm theo dáng sọ. Thêm tai, tóc, nếp da, gò má và ánh sáng theo tạo hình. Dùng nét nhỏ hơn viền ngoài cho nếp mí và khóe miệng. Đừng vẽ mọi đường điều khiển lên hình.
- `eyes` giữ thứ tự từ trái qua phải của **hình chính diện**. Mỗi mắt có `lids` gồm khóe trong, điểm điều khiển mí trên, khóe ngoài và điểm điều khiển mí dưới. Dùng hai đường Bézier bậc hai như ví dụ dưới. Cắt tròng mắt và ánh phản chiếu trong vùng mí. Khi `blink=1`, chỉ vẽ một đường mí khép. `brow` là ba điểm của một đường bậc hai riêng.
- `nose` gồm gốc mũi, cánh trái, chóp và cánh phải. Đổi nét theo góc và nguồn sáng. `mouth` cũng là hai đường bậc hai, bắt đầu từ khóe trái. Độ mở miệng kéo cằm xuống. Giữ môi khép khi nhân vật im lặng nếu đúng diễn xuất.
- Với `marks=[(u,v), ...]`, lấy u từ −1 đến 1 theo nửa bề ngang tại vị trí đó khi nhìn thẳng và v từ 0 đến 1 từ đỉnh xuống cằm lúc nghỉ. Bỏ điểm có giá trị `None` khi nó khuất. Không lật nốt ruồi, vết sẹo hay lông mày bất đối xứng sang bên kia.

```js
// Canvas 2D. Gọi sau khi đã đặt màu và độ dày nét phù hợp với cảnh.
function eyeShape(ctx, {lids: [inside, top, outside, bottom], iris, radius}) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(...inside);
  ctx.quadraticCurveTo(...top, ...outside);
  if (iris) {
    ctx.quadraticCurveTo(...bottom, ...inside);
    ctx.fillStyle = '#fff5dd';
    ctx.fill();
    ctx.stroke();
    ctx.clip();
    ctx.beginPath();
    ctx.arc(...iris, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#35221c';
    ctx.fill();
  } else ctx.stroke();
  ctx.restore();
}
```

## Diễn theo mục tiêu

`gaze=(x,y)` điều khiển cả hai mắt trong hệ của đầu. Hai thành phần, hai giá trị nâng đầu mày trong `brows` và độ cong khóe miệng `smile` nhận từ −1 đến 1. `blink` và `opening` nhận từ 0 đến 1. Chọn nhịp theo hành động, tránh để mọi bộ phận đổi cùng lúc.

Khi một người nhận bát nóng, thử cho mắt tìm tay người trao, hạ xuống vành bát rồi mới cúi đầu. Giữ bát dưới miệng đủ lâu để thấy phản ứng. Khi nâng bát, đặt các ngón phía xa sau bát, ngón cái ở phía gần và gắn điểm tiếp xúc theo bát. Hạ tay người trao sau lúc bên nhận đã đỡ. Kiểm tra cả lúc bát che một phần mặt. Khi chỉ có giọng kể ngoài hình, không cho miệng các vai chạy theo lời kể.
