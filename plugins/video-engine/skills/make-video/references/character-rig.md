# Khớp tay chân và điểm tựa trong cảnh 2D

[character_rig.py](../scripts/character_rig.py) chỉ dùng thư viện chuẩn Python. Trong tác vụ Telegram, thêm `make-video/scripts` vào đường tìm mô-đun. Nếu dùng công cụ khác, áp dụng cùng quan hệ hình học. Tính trong cảnh trước khi chiếu qua camera. Trục y hướng xuống, góc tính bằng radian.

## Từ ngồi đến nằm

Ví dụ nghiêng thân từ hông, mắt cá vẫn ở trên đệm. Khai báo các đĩa theo **đường bao thực** của hông, vai, đầu. Dùng bán kính 0 cho đỉnh đa giác. `grounded` giữ hoành độ điểm trụ và đặt đáy thấp nhất lên mặt đỡ sau khi xoay. Tính lại khớp ở từng khung, kể cả giữa hai tư thế.

```python
import sys
from math import pi
sys.path.insert(0, "make-video/scripts")
from character_rig import Anchor, blend_angle, grounded, limb, taper

hip, shoulder, head = (0, 0), (0, -46), (4, -74)
outline = [(hip, 14), (shoulder, 14), (head, 18)]

def pose(t, x=160, floor=170):  # 0 ≤ t ≤ 1
    u = t*t*(3-2*t)
    body = grounded(hip, x, floor, outline, blend_angle(0, -pi/2, u))
    leg = limb(body(hip), (x+73, floor-7), 42, 40, bend=-1)
    arm = limb(body(shoulder), body((28, -21)), 26, 23, bend=1)
    if max(arm.miss, leg.miss) > 0.01:
        raise ValueError(f"Ngoài tầm với ở {t=}")
    return body, leg, arm
```

Gắn mặt, tóc và cổ vào hệ của đầu. Đặt góc đầu theo thân rồi thêm cử động cổ có giới hạn. Chân trụ dùng tọa độ mặt đỡ, tay nghỉ trên bụng dùng tọa độ thân. Với nhiều mặt đỡ, kiểm tra riêng đáy giày, hông và gáy trên đúng mặt của chúng. Khi đổi điểm trụ, đặt điểm trụ mới tại vị trí thế giới của nó ở khung chuyển giao.

## Vẽ khối liên tục

Ví dụ với `draw` theo giao diện Pillow. Vẽ chi xa, thân và chi gần theo thứ tự che khuất. Dùng một lớp cho cả hai đoạn cùng màu để tránh đường viền cắt qua khuỷu. Bổ sung tay áo, bàn tay, ngón cái và giày theo tạo hình.

```python
def fill_limb(draw, chain, radii, color):
    points = [chain.root, chain.joint, chain.tip]
    for a, b, r0, r1 in zip(points, points[1:], radii, radii[1:]):
        shape = taper(a, b, r0, r1)
        if shape:
            draw.polygon(shape, fill=color)
    for (x, y), r in zip(points, radii):
        draw.ellipse((x-r, y-r, x+r, y+r), fill=color)

body, leg, arm = pose(0.5)
fill_limb(draw, leg, (11, 9, 7), "#203750")
# Vẽ thân theo body(hip), body(shoulder), body(head).
fill_limb(draw, arm, (8, 6, 4), "#edac77")
```

## Khi cầm vật

- Với đích cố định, đưa điểm cầm vào `limb`. Dùng `tip` để vẽ. Nếu `miss` vượt sai số cho phép, dịch vai, bước gần hoặc đổi vị trí vật. Tay có thể gập thiếu khi đích nằm quá gần vai.
- Với vật đang mang, gắn điểm cầm cục bộ vào tay, ví dụ `cup = Anchor((8, 2), arm.tip, angle)`. Dùng `cup((0, 0))` cho gốc cốc và `cup.inverse(point)` để đổi điểm từ cảnh về hệ cốc.
- Chọn `bend=1` để khuỷu gập xuống khi tay vươn ngang sang phải, `-1` để gập lên. Nếu quỹ đạo đi qua gốc khớp, truyền `previous` là kết quả `limb` liền trước để ưu tiên phía gần khuỷu cũ. Khi dựng song song, tính trước chuỗi tư thế theo thời gian. Kiểm tra [độ lệch và che khuất](spatial-checks.md) cả ở khung gập nhất và duỗi nhất.
