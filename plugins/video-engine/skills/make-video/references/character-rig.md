# Khớp tay chân và điểm tựa trong cảnh 2D

[character_rig.py](../scripts/character_rig.py) chỉ dùng thư viện chuẩn Python. Trong tác vụ Telegram, thêm `make-video/scripts` vào đường tìm mô-đun. Nếu dùng công cụ khác, áp dụng cùng quan hệ hình học. Tính trong cảnh trước khi chiếu qua camera. Trục y hướng xuống, góc tính bằng radian.

## Ngồi, ngả lưng và ngồi dậy

Dùng `recline` khi nhân vật nhìn sang phải, có gối và một tay chống xuống đệm. Hàm nhận tiến độ tuyến tính từ 0 đến 1, tự làm chậm ở hai đầu. Giảm tiến độ để ngồi dậy. Có thể dựng các khung theo thứ tự tùy ý. Ví dụ dưới đây tính sẵn các khớp để Python hoặc JavaScript dùng chung.

```python
import json
import sys
from math import pi, sin
sys.path.insert(0, "make-video/scripts")
from character_rig import Anchor, blend_angle, grounded, limb, recline, sleeve

def sample(second):
    t = max(0, min(1, (second-1)/2, (7-second)/2))
    return recline(t, x=540, floor=560, scale=1, breath=sin(pi*second/2))

with open("poses.json", "w") as out:
    json.dump([sample(i/30) for i in range(240)], out, allow_nan=False)
```

- `x` là hoành độ hông, `floor` là mặt đỡ phía gần. Nhân cả kích thước nét vẽ với `scale`. Để đổi hướng, phản chiếu cả nhân vật và đạo cụ quanh trục đã chọn. Giữ nguyên thứ tự gần và xa.
- `base` và `angle` đặt thân. Nối `neck` tới `nape`, xoay mặt và tóc quanh `head` theo `tilt`. Dùng `breath` trong đoạn từ −1 tới 1 để nâng hạ ngực nhẹ, giữ lưng trên mặt đỡ.
- `arms` và `legs` đều xếp xa trước, gần sau. Mỗi phần có `root`, `joint`, `tip`, `angle` của bàn tay hoặc giày và sai số tầm với `miss`. Dùng `brace` của tay gần để mở bàn tay khi chống. Vẽ tay xa sau thân và chân, tay gần trên cùng. Nối đường bao hông với đùi, tránh để lộ đĩa khớp.
- Vẽ mặt gối ở tung độ `pillowTop`. Đặt tâm vùng lún dưới vị trí đầu lúc nằm hẳn. Dùng `pillowCompression` để đổi nếp vải hoặc bóng, tránh cộng thêm độ lún vào tung độ đã tính.

Tỷ lệ của mẫu ở `scale=1` gồm cánh tay 92, cẳng tay 85, đùi 152 và cẳng chân 143. Hông và lưng có bán kính đỡ 38, khuỷu 19, gáy tính từ tâm đầu 76. Gót là cung tròn bán kính 17 quanh (−8, 14) trong hệ mắt cá. Gót xa nằm cao hơn 17 đơn vị trên hình. Đây là thông số minh họa. Với tỷ lệ khác, dùng các phép tính bên dưới theo đường bao của mô hình đã duyệt.

## Tự đặt điểm tựa cho mô hình khác

- `grounded` cố định hoành độ điểm trụ và đặt đáy thấp nhất của đường bao lên mặt đỡ. Dùng bán kính 0 cho các đỉnh đa giác. `support_gap(transform, floor, contacts)` trả khoảng hở có dấu, âm khi xuyên mặt đỡ. Kiểm tra **riêng từng phần** cần tiếp xúc. Đáy chung có thể chạm trong khi vai vẫn lơ lửng.
- `braced_arm(shoulder, wrist, upper, lower, floor=y, radius=r, weight=w)` chuyển tay từ đích tự do sang tì cẳng tay ngang. Tăng `w` từ 0 đến 1 khi vai hạ xuống. Ở 1, cả khuỷu và cổ tay phải với được tới tung độ `y-r`. Dùng `facing=-1` khi vươn sang trái. Nếu vai quá xa, dàn lại vị trí hoặc thời điểm tì tay.
- `limited_angle(parent, desired, limit)` giới hạn góc theo cung ngắn, kể cả qua biên ±π. Dùng góc thân làm mốc cho đầu, góc từ khuỷu tới cổ tay làm mốc cho bàn tay. Chọn giới hạn theo nhân vật và động tác.

Ví dụ tối giản với thân cứng, không có gối. Dùng các mô-đun đã nhập ở trên.

```python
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

Dùng `sleeve` với kết quả của `limb` hoặc một tay, chân trong `recline`. Chọn ba bán kính tại vai, khuỷu, cổ tay hoặc hông, gối, mắt cá. Để tay áo có độ phồng riêng, thêm `fullness` cho bắp tay và cẳng tay. Mỗi số là phần bán kính tăng thêm tại một phần ba chiều dài đoạn tương ứng, tính từ đầu gần thân.

Với `draw` theo giao diện Pillow, tô toàn bộ khối viền trước, sau đó phủ màu vải lên cả hai đoạn cùng lúc. Viền chỉ còn ở ngoài dù khuỷu gập sát. Dùng cùng `fullness` cho hai lượt tô.

```python
def fill_limb(draw, chain, radii, color, fullness=(0, 0)):
    sleeve(chain, radii, expand=1, fullness=fullness).fill(draw, "#241c1a")
    sleeve(chain, radii, fullness=fullness).fill(draw, color)

body, leg, arm = pose(0.5)
fill_limb(draw, leg, (11, 9, 7), "#203750")
# Vẽ thân theo body(hip), body(shoulder), body(head).
fill_limb(draw, arm, (8, 6, 4), "#9a5938", fullness=(1, 1.5))
```

Khi dùng công cụ khác, hợp các đa giác `bridges` và các đĩa `disks` (tâm, bán kính) thành một mặt nạ mỗi lượt. Áp độ trong suốt lên cả mặt nạ để chỗ chồng nhau không bị đậm. Có thể gộp vai áo với thân cùng màu trước khi tô viền. Cắt bóng và nếp vải theo mặt nạ trong, thêm nếp ngắn ở phía khuỷu gập, tránh khoanh tròn khớp. Vẽ tay xa, thân và tay gần theo thứ tự che khuất. Kiểm tra điểm tì với cả độ dày viền `expand` và độ phồng vải.

## Khi cầm vật

- Với đích cố định, đưa điểm cầm vào `limb`. Dùng `tip` để vẽ. Nếu `miss` vượt sai số cho phép, dịch vai, bước gần hoặc đổi vị trí vật. Tay có thể gập thiếu khi đích nằm quá gần vai.
- Với vật đang mang, gắn điểm cầm cục bộ vào tay, ví dụ `cup = Anchor((8, 2), arm.tip, angle)`. Dùng `cup((0, 0))` cho gốc cốc và `cup.inverse(point)` để đổi điểm từ cảnh về hệ cốc.
- Chọn `bend=1` để khuỷu gập xuống khi tay vươn ngang sang phải, `-1` để gập lên. Nếu quỹ đạo đi qua gốc khớp, truyền `previous` là kết quả `limb` liền trước để ưu tiên phía gần khuỷu cũ. Khi dựng song song, tính trước chuỗi tư thế theo thời gian. Kiểm tra [độ lệch và che khuất](spatial-checks.md) cả ở khung gập nhất và duỗi nhất.

## Tư thế cánh tay và cổ tay áo

Dùng `arm_pose(shoulder, wrist, upper, lower, pole=guide, previous=last)` khi cần giữ hướng gập giải phẫu. Chọn `guide` trong cảnh, thường ở dưới và ngoài thân. Hàm trả về `Limb` như `limb`, nhưng giới hạn góc gập từ tư thế duỗi thẳng ở `max_flex` (mặc định 150 độ, truyền radian). Khi quá xa hoặc quá gần, `miss` dương và `tip` là điểm thực sự với được. Dàn lại tay, vật hoặc vai trước khi vẽ. Truyền tư thế trước khi diễn liên tục và bỏ nó khi đổi cảnh hoặc đổi tay.

Dùng `tailored_sleeve(arm, (r_shoulder, r_elbow, r_cuff), cuff=.18, inset=.08)` để tạo hai lớp `upper` và `forearm`, nếp gấp trong `crease`, nẹp `cuff` và đường cổ tay áo `edge`. Hai tham số cuối lần lượt là phần chiều dài cẳng tay dành cho nẹp và phần hở tới cổ tay. Đặt da lọt vào trong ống tay ở mọi góc. Vẽ liền đường bao ngoài, tách mặt trước cẳng tay bằng nếp ngắn. Khi gập sâu, xác định lớp nào phải che lớp nào. Xem [ví dụ bàn tay cầm trượng](character-hand.md).
