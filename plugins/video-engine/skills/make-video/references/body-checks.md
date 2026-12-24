# Kiểm tra tỷ lệ và chân trụ từng khung

Dùng [body_checks.py](../scripts/body_checks.py) khi có mốc của mô hình trong cảnh. Lấy tọa độ thật sau khi tính khớp và trước khi chiếu qua camera. Với Blender, lấy tọa độ thế giới của xương đã chịu tác động của rig. Đo riêng từng vai theo dáng đã duyệt. Nhân vật trong tranh dân gian có thể có tỷ lệ cách điệu riêng.

## Chuẩn bị mốc

1. Lưu các mốc của dáng chuẩn trong `rest`. Chọn các đoạn cần giữ chiều dài, chẳng hạn vai đến khuỷu, khuỷu đến cổ tay, hông đến gối và gối đến mắt cá. Đo từng đoạn vì hai đoạn có thể co giãn bù nhau dù tay vẫn chạm vật. Không đo ngang qua một khớp đang gập.
2. Trong `pose`, dùng cùng tên mốc và đơn vị ở khung hiện tại. Dùng tọa độ trước phép thu ngắn do phối cảnh. Với hình 2D vẽ nhiều góc nhìn, so theo mẫu cùng góc hoặc đo trên bộ xương gốc. Nếu chỉ có điểm ảnh của một cảnh 3D, đối chiếu bằng mắt.
3. Trong `planted`, chỉ ghi điểm đang tì và vị trí đích của nó trên mặt đỡ. Giữ mốc đích độc lập suốt nhịp chịu lực. Khi nhấc gót, giữ riêng mũi chân nếu còn chạm. Khi bước, bỏ mốc của chân đang vung. Trên thuyền hay bậc di động, cập nhật đích theo chuyển động của mặt đỡ. Không lấy chính vị trí chân hiện tại làm đích.

## Ví dụ khi nhân vật cúi chào

```python
from body_checks import measure_pose

rest = {"hip": (100, 200), "knee": (100, 285), "ankle": (100, 364)}
bones = [("hip", "knee"), ("knee", "ankle")]
locks = {"left_heel": (94, 380), "left_toe": (126, 380)}

def check_bow(pose):
    report = measure_pose(rest, pose, bones, planted=locks)
    if report.missing:
        raise ValueError(f"Thiếu mốc cần kiểm tra {sorted(report.missing)}")
    return (max(abs(v) for v in report.stretch.values()),
            max(c.slip for c in report.contacts.values()),
            max(abs(c.lift) for c in report.contacts.values()))
```

`stretch` trả độ thay đổi chiều dài so với mẫu. Giá trị 0,02 nghĩa là dài thêm 2%. `slip` đo khoảng trượt dọc mặt đỡ. `lift` dương khi nhấc lên, âm khi xuyên xuống. Cả hai khoảng cách dùng đơn vị của cảnh. Hướng lên mặc định là âm Y trong 2D và dương Z trong 3D. Truyền `up` là pháp tuyến hướng ra ngoài khi mặt đỡ nghiêng. Nếu hai chân ở hai mặt nghiêng khác nhau, đo riêng mỗi bên.

Mốc thiếu hoặc bằng `None` được liệt kê trong `missing`. Các phép đo phụ thuộc mốc đó sẽ vắng mặt. Với dáng khuất chân, vẫn đo xương nếu có dữ liệu bên dưới trang phục. Nếu thật sự thiếu dữ liệu, ghi rõ phần chưa xác minh. Hàm báo `ValueError` khi trộn số chiều, độ dài chuẩn bằng 0 hoặc tọa độ không hợp lệ.

Quét mọi khung chịu lực, ghi sai số lớn nhất và khung xảy ra trong `film.md`. Chọn ngưỡng theo từng mẫu và đơn vị cảnh. Xem lại cả dáng trước, trong và sau lúc đổi chân. Độ dài đúng và bàn chân đứng yên vẫn có thể đi kèm vai cứng, hông lệch hoặc tà áo cắt ngang chân.
