# Dựng dáng từ chân trụ đến bàn tay

Chọn chiều cao đầu làm đơn vị của từng vai. Ghi riêng bề ngang vai và hông, hai đoạn thân, chiều dài từng đoạn tay chân, cỡ bàn tay và độ cao mắt cá. So dáng nghỉ, dáng chịu lực và lúc vươn hết tầm ở cùng góc máy. Khi quay người, chi hướng về máy có thể ngắn lại trên hình. Giữ số đo trong không gian trước khi chiếu.

## Từ dáng đứng sang cử chỉ

1. Đặt đế giày theo mặt nền và hướng người. Chọn chân chịu lực. Dịch hông về phía chân đó, cho gối bên kia mềm đi. Lúc cúi, để hông lùi hoặc gối hạ theo tư thế. Kiểm tra lại thăng bằng từ bên cạnh.
2. Nối eo, lồng ngực và đầu với hông. Cho vai nhích theo tầm với. Tùy ý định của vai diễn, có thể để ánh mắt đi trước và bàn tay theo sau. Thả vai và giảm tốc khi về dáng nghỉ. Tránh cho mọi khớp đổi hướng cùng lúc.
3. Từ vai tính khuỷu đến cổ tay, rồi [vẽ bàn tay](character-hand.md). Với tay cầm vật, tính cổ tay theo điểm nắm đã chốt. Khi không tới, đổi vị trí vật hoặc bước lại gần. Giữ bên tay theo nhân vật kể cả khi đổi góc máy.
4. Vẽ trang phục theo đường bao của dáng đã khớp. Với tranh dân gian thanh thoát, dùng mảng phẳng, vai xuôi, tay áo thu về cổ tay và ít nếp ở phía gập. Cho tà áo rủ qua hông đến chân. Thử bỏ hoa văn và xem nhỏ để phát hiện thân hình hộp, tay áo tách khỏi vai, hở eo hoặc giày chìa ra sai phía.

## Ví dụ 2D và 2.5D

Dùng [character_body.py](../scripts/character_body.py) cho dáng đứng hai chân chạm đất. Trục X sang phải, Y xuống dưới, Z về phía người xem. Dùng radian cho góc. Đế giày ở tọa độ cảnh. Các độ dài khác ngoài `head` tính theo đầu. `weight` đi từ chân phải của nhân vật (0) sang chân trái (1), điều khiển vị trí hông. Đây là cách đặt dáng, không mô phỏng lực.

```python
from math import cos, pi
from character_body import Figure
from body_checks import measure_pose

actor = Figure(80, shoulders=1.46, hips=.76, thigh=1.83)
feet = {"right_sole": (260, 690, 12), "left_sole": (350, 690, -10)}
bones = [("pelvis", "waist"), ("waist", "collar"), ("collar", "head"),
         ("left_shoulder", "left_elbow"), ("left_elbow", "left_wrist")]
for side in ("left_", "right_"):
    bones.extend([(side+"hip", side+"knee"), (side+"knee", side+"ankle")])

rest = previous = None
for frame in range(49):
    t = (1 - cos(pi*frame/48)) / 2
    pose = actor.stand(feet["right_sole"], feet["left_sole"], weight=.41+.19*t,
                       sink=.02+.04*t, hip_yaw=.28, yaw=.35+.15*t,
                       hip_roll=.02*t, roll=-.035*t, lean=.07*t, nod=.04*t)
    wrist = pose.offset("collar", .55+.62*t, 1.86-1.05*t, 1.02)
    arm = pose.arm("left", wrist, previous=previous)
    if arm.miss > .001:
        raise ValueError("Cần dàn lại tầm với")
    previous = arm
    points = dict(pose.joints, left_elbow=arm.joint, left_wrist=arm.tip)
    if rest is None:
        rest = points
    report = measure_pose(rest, points, bones, planted=feet, up=(0, -1, 0))
    if report.missing or any(abs(x) > 1e-6 for x in report.stretch.values()):
        raise ValueError(f"Kiểm tra lại tỷ lệ ở khung {frame}")
    if any(c.slip > .001 or abs(c.lift) > .001 for c in report.contacts.values()):
        raise ValueError(f"Kiểm tra lại chân trụ ở khung {frame}")
    sleeve_guide = arm.project()
```

`offset` đặt đích theo chiều ngang và chiều sâu của thân đã quay, độ hạ theo trục Y. `pole` là hướng gập khuỷu trong cảnh. Truyền `previous` của cùng bên ở khung trước trong một động tác liên tục. Nếu hướng gập song song với đường từ vai đến cổ tay và không có khung trước để xác định vị trí khuỷu, hãy chọn hướng khác. Khi đế giày quá xa nhau hoặc hạ hông quá mức, `stand` báo lỗi để dàn lại. Dùng `arm.project()` cho đường bao tay áo khi chiếu vuông góc.

Khi cầm điện thoại, chọn cạnh theo bên tay của nhân vật và đặt ngón cái phía màn hình, các ngón còn lại ôm lưng máy. Chốt cổ tay từ điểm cầm rồi tính ngược lên vai. Với dữ liệu 3D, [kiểm tra hướng mắt và bên tay](grip-checks.md) để phát hiện ánh nhìn rơi ngoài màn hình hoặc màn hình quay lưng về phía người đọc.

Khi bước, dựng pha nhấc và đặt chân riêng, [chỉ đo chân đang tì](body-checks.md). Với ngồi hay nằm, dùng [điểm tựa phù hợp](character-rig.md). Với Blender, dùng rig thật và đo các mốc sau biến dạng trong hệ trục của cảnh. Xem lại hình ở mốc đổi lực ngay cả khi số đo đạt.
