# Chọn cách dựng từng cảnh

Chốt trước khi tạo mẫu nhân vật. Dùng một phong cách xuyên suốt, chọn riêng cách dựng theo điều khán giả cần thấy trong mỗi cảnh. Ưu tiên yêu cầu trực tiếp kể cả khi đã chọn mẫu phong cách. Đừng đổi kỹ thuật chỉ để đủ ba loại.

- **2D** cho sơ đồ, giao diện, chữ hoặc hành động đọc rõ ở một mặt phẳng. Dùng đường bao, khớp và nét mặt riêng cho từng vai.
- **2.5D** cho thoại, phản ứng, máy tiến nhẹ hoặc hình có nhiều lớp. Tách tiền cảnh, nhân vật, đạo cụ và nền. Có thể dựng một lượt nhân vật hoặc vật thể có nền trong suốt bằng Blender rồi ghép. Dùng 2.5D khi chưa có căn cứ tốt hơn.
- **3D** khi đổi góc làm lộ mặt khuất, camera đi vòng, có tiếp xúc nhiều phía hoặc chuyển trọng tâm khó diễn tả bằng lớp phẳng. Xét thời gian dựng trên CPU. Với cảnh ngắn có vật cứng, thử Forma tạo hình, BoneDry điều khiển khớp và Blender dựng ánh sáng, camera. Với người, dùng rig có da và kiểm tra biểu cảm riêng.

Qua Telegram, `direction.scenes` là đề xuất ban đầu. Dùng `scenePlan` theo thứ tự cảnh và `renderers` theo bộ đã chuẩn bị. `tools` chỉ liệt kê công cụ tùy chọn. `omitted` ghi công cụ đã loại, `requestedMode` ghi cách ban đầu nếu phải đổi. Nếu chưa có kế hoạch, tự chia và chọn ngay. Với dự án độc lập, tự kiểm tra công cụ hiện có. Đọc [hướng dẫn mô hình](../scene-models.md) tại `make-video/references/scene-models.md` khi dùng Forma, BoneDry hoặc Blender.

Chạy thử ngay trong môi trường dựng. So ba mốc trước, trong và sau thao tác, đo giây mỗi khung rồi ước tính cả cảnh ở chất lượng cuối. Nếu quá chậm hoặc thiếu công cụ, đổi riêng cảnh đó và giữ yêu cầu bắt buộc. Thử Blender trực tiếp khi thiếu WASM, Three.js cho khối đơn giản hoặc 2.5D khi đủ diễn đạt. Nếu không thể đáp ứng kỹ thuật người dùng bắt buộc, ghi rõ giới hạn. Không tự tải phần mềm.

Trong `film.md`, ghi mốc giây, cách dựng thực tế, công cụ, lý do, thời gian thử và lệnh chạy lại từng cảnh. Trong các lượt sửa hoặc xuất cuối, dựa vào kết quả thử đã ghi. Giữ nguyên mô hình `cast.*` đã duyệt. Khi chuyển giữa 2D và 3D, so cùng tư thế ở hai phía điểm cắt, giữ tỷ lệ, trang phục, màu, hướng nhìn và vị trí tay trên vật. Nếu cần hai cách biểu diễn, thử cả hai trong lượt cast.
