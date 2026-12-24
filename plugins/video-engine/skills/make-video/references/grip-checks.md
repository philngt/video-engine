# Đo bàn tay, trượng và hướng nhìn trong cảnh 3D

Dùng [grip_checks.py](../scripts/grip_checks.py) cho những động tác có đủ mốc 3D. Chọn riêng từng phép đo theo cảnh. Lấy vị trí thế giới của hình đã biến dạng ở từng khung, trước phép chiếu camera. Dùng cùng đơn vị cho tất cả kích thước. Với tranh phẳng hoặc khi thiếu mốc, xem tay và đạo cụ ở các khung liền nhau theo [hướng dẫn không gian](spatial-checks.md). Các hàm báo `ValueError` khi dữ liệu sai hoặc không đủ để dựng hệ trục.

## So bên tay với mẫu đã duyệt

Ở lượt tạo mẫu, xác định tay trái và tay phải theo cơ thể nhân vật. Với từng tay, lấy tâm cổ tay, gốc ngón trỏ và ngón út tại khớp nối với lòng bàn tay, gốc ngón cái gần cổ tay và pháp tuyến hướng ra từ mặt lòng bàn tay. Lấy pháp tuyến từ trục cố định của xương bàn tay hoặc từ hai mốc riêng trên mu và lòng bàn tay. Nếu tính pháp tuyến từ chính ba điểm cổ tay, trỏ và út, nó sẽ lật cùng các điểm khi phản chiếu và có thể che mất lỗi. Tránh lấy đầu ngón cái vì ngón có thể gập qua lòng bàn tay.

```python
from grip_checks import hand_signature, staff_gap, gaze_hits

# Ví dụ mốc mẫu theo mm. Lưu riêng kết quả của từng bên trong cast.
approved = hand_signature((0, 0, 0), (27, 83, 0), (-27, 72, 0),
                          (32, 26, 8), (0, 0, 1))

def check_hand(wrist, index_base, little_base, thumb_base, palm_normal):
    actual = hand_signature(wrist, index_base, little_base, thumb_base, palm_normal)
    if actual != approved:
        raise ValueError("Kiểm tra bên tay và gốc ngón cái")
```

Hàm trả về hai dấu so với trục dọc từ cổ tay tới trung điểm hai khớp. Dấu đầu xét thứ tự trỏ và út, dấu sau xét phía gốc ngón cái. So với đúng bên trong mẫu ngay cả khi tay bắt chéo hoặc máy quay chuyển ra sau lưng. Khi đổi người cầm, chuyển sang mẫu của bên nhận. So khung trước và sau lúc đổi. Trùng dấu vẫn cần kiểm tra hình dáng, số ngón, thứ tự che khuất và góc cổ tay trên ảnh.

## Đo ngón tay ôm trượng

Trong khoảng nắm, gọi `staff_gap(fingertip, tip_radius, base, top, staff_radius)` cho từng ngón cần chạm. Dùng tâm và bán kính phần thịt đầu ngón, hoặc dùng một đỉnh trên bề mặt và bán kính bằng 0. Hai điểm `base` và `top` là hai đầu trục phần cán hình trụ. Kết quả dương khi còn hở, âm khi xuyên vào cán và bằng 0 khi vừa chạm. Hàm xét cả hai đầu phẳng của cán. Với cán thay đổi bề rộng, đo theo hình học thực ở đoạn nắm.

Đặt sai số theo tỷ lệ mẫu. Đo cả phía ngón cái và các ngón đối diện. Khi buông, bỏ yêu cầu chạm và tiếp tục kiểm tra xuyên vật. Xem riêng lúc bàn tay bị tay áo hoặc cán trượng che.

## Kiểm tra người đang đọc điện thoại

Trong đoạn nhân vật nhìn màn hình, gọi cho từng mắt mở.

```python
def reading(eye, pupil, center, normal, up, width, height):
    return gaze_hits(eye, pupil, center=center, normal=normal, up=up,
                     width=width, height=height)
```

Đặt `eye` ở tâm nhãn cầu và `pupil` tại tâm đồng tử được vẽ. Lấy `center`, chiều rộng và chiều cao của vùng hiển thị. Dùng `normal` hướng ra từ mặt màn hình và `up` dọc theo cạnh đứng của máy. Hàm trả về đúng khi mắt ở phía màn hình và tia qua đồng tử cắt bên trong vùng hiển thị. Khi nhân vật liếc đi hoặc nhắm mắt, tạm bỏ phép đo cho mắt đó. Xem thêm tay có che nội dung hay không. Ghi thời điểm trượt mục tiêu hoặc sai số chạm lớn nhất để tìm lại đúng khung cần sửa.
