# Cánh tay, bàn tay và đạo cụ

[character_hand.py](../scripts/character_hand.py) và [character_rig.py](../scripts/character_rig.py) chỉ dùng thư viện chuẩn Python. Vẽ trong hệ tọa độ cảnh với y hướng xuống. Dùng radian cho mọi góc. Áp dụng cùng cách đặt khớp khi dựng bằng công cụ khác. Với mô hình 3D, [đo các mốc thật của tay và vật](grip-checks.md) trước khi chiếu lên hình.

## Chốt dáng và kích thước

- Trong `cast.py`, tạo riêng một `Hand("left", length)` và một `Hand("right", length)` cho mỗi vai có bàn tay người. Trái và phải theo **cơ thể nhân vật**, kể cả khi quay lưng hoặc bắt chéo tay. Đo `length` từ nếp cổ tay đến đầu ngón giữa lúc duỗi. Chọn theo tỷ lệ của vai khi thử dáng nghỉ. Giữ cùng đơn vị cho tay, áo và vật. Nắm tay trông ngắn đi do ngón cuộn lại. Không thu nhỏ cả bàn tay để nhét vào tay áo.
- Với bàn tay tự do, đặt khuỷu và cổ tay trước. Tính hướng cẳng tay từ khuỷu đến cổ tay. Cho bàn tay tiếp nối hướng này với độ lệch vừa phải. Thả nhẹ các ngón vào dáng nghỉ, để ngón út co trước. Khi đưa tay lên ngực, khuỷu thường còn ở dưới cổ tay. Giữ đường từ vai tới khuỷu đọc được qua nếp vải.
- Khi cầm, đặt tay theo đạo cụ trước rồi giải cánh tay đến **cổ tay** của dáng nắm. Tâm cán nằm giữa lòng bàn tay và ngón cuộn. Tránh đặt khớp cổ tay trùng tâm cán. Khi nhấc hoặc đổi góc, di chuyển cùng điểm nắm và dựng lại khuỷu từng khung. Khi buông, tách tiếp xúc rồi mới đổi sang dáng tự do.
- So từ hai góc ở cỡ phát. Ở xa, giữ đường bao ngón cái, hướng khối ngón còn lại và đoạn cổ tay lộ ra. Giảm nét phụ khi chúng dính thành chấm đen. Khi quay quanh vật hoặc bàn tay xoay qua cạnh, dùng dáng chuyển tiếp hay rig 3D. Mẫu dưới đây là các hình chiếu phẳng có chủ đích.

## Ví dụ nâng trượng

Thêm thư mục `make-video/scripts` vào đường dẫn Python. Đặt hàm vẽ trong mã cảnh. `draw` có hai phương thức `polygon` và `line` tương thích Pillow. Có thể lấy trực tiếp các đa giác để vẽ bằng Cairo hoặc SVG.

```python
from math import cos, pi, sin
from character_hand import Hand
from character_rig import Anchor, arm_pose, tailored_sleeve

left = Hand("left", 106)  # đặt trong mô hình chung

def raise_staff(draw, t, previous=None):
    # t tăng từ 0 đến 1. Gốc trượng cùng di chuyển khi nhấc.
    w = .5 - .5*cos(pi*t)
    center = (714 - 11*w, 446 - 91*w)
    tilt = .06*sin(pi*t)
    grip = left.grip(center, 8, tilt=tilt, rise=.25+.57*w)
    arm = arm_pose((523, 350), grip.wrist, 150, 140,
                   pole=(560, 530), previous=previous)
    if arm.miss > .01 or grip.wrist_turn(arm.joint) > pi/6:
        raise ValueError("Đổi vị trí trượng, tư thế vai hoặc góc tiếp cận")
    shaft = Anchor((0, 0), center, tilt)
    def staff():
        draw.line([shaft((0, -210)), shaft((0, 390))], fill="#81432a", width=16)
    grip.paint(draw, "#eea072", ink="#612e25", width=2, prop=staff)
    cloth = tailored_sleeve(arm, (37, 31, 24), cuff=.16, inset=.05)
    cloth.fill(draw, "#ad3126", trim="#e99d35", ink="#492822", width=3)
    return arm
```

`grip` dành cho cán hướng lên, tay vươn về phía ngoài cơ thể, ngón cái phía trên và các đầu ngón ở phía người xem. `tilt` quay cán theo chiều kim đồng hồ từ hướng thẳng đứng. `rise` là góc bàn tay đi lên so với phương ngang của cán, trong khoảng 0–1,23 radian. Mẫu hỗ trợ bán kính cán từ 2% đến 16% chiều dài tay. Khi cán quá to, đổi dáng hoặc dùng hai tay. Khi chống trượng, khóa đầu dưới trên mặt đất rồi suy ra tâm nắm từ cán. Nếu cán ở trước tay áo, vẽ riêng các lớp để giữ đúng che khuất.

`paint` vẽ lần lượt `behind`, gọi `prop()` đúng một lần rồi vẽ `ahead` và `creases`. Mỗi nhóm trong hai lớp là tập đa giác dùng chung đường viền. Với hai tay giữ cùng vật, vẽ cả hai lớp sau, vẽ vật một lần, sau đó vẽ các lớp trước theo độ sâu. Không vẽ đè toàn bộ đạo cụ lên các ngón.

## Tay thả, ra hiệu và cầm điện thoại

```python
from math import atan2
from character_rig import limited_angle

def gesture(hand, arm, desired, progress):
    dx = arm.tip[0] - arm.joint[0]
    dy = arm.tip[1] - arm.joint[1]
    angle = limited_angle(atan2(dy, dx), desired, .38)
    return hand.pose(arm.tip, angle, palm=False, curl=.25,
                     spread=.32, point=progress)
```

- `pose` nhận cổ tay và hướng từ cổ tay tới ngón giữa. `palm=True` khi thấy lòng bàn tay, mặc định thấy mu tay. `curl`, `spread` và `point` chạy từ 0 đến 1, lần lượt cho độ co, xòe và mức chỉ ngón trỏ. `point` tăng dần sẽ duỗi ngón trỏ và co ba ngón còn lại. Tránh đổi `palm` đột ngột giữa hai khung.
- `phone(edge, tilt=0)` dành cho điện thoại dọc, lưng máy hướng về người xem, màn hình hướng về nhân vật đối diện camera. `edge` là điểm trên cạnh bên nơi bốn ngón vòng qua, ở giữa vùng nắm. Ở chính diện chưa lật, tay phải ôm từ cạnh trái khung hình, tay trái từ cạnh phải. Vẽ thân máy qua `prop` để che ngón cái phía màn hình và giữ bốn ngón phía lưng. Đổi hình chiếu khi quay sang góc nhìn của nhân vật.
- Các ngưỡng góc và kích thước trong ví dụ chỉ dùng cho mẫu này. Chọn theo thiết kế và thao tác thực. Ghi góc lớn nhất, sai số tiếp xúc, khung gập sâu nhất và điểm đổi bên nếu có. Xem lại ở cỡ điện thoại và kiểm tra cả tay còn lại.
