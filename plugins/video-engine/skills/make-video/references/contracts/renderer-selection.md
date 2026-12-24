# Chọn công cụ theo cảnh

Từ [chỉ dẫn hình ảnh](art-direction.md), chọn tính chất khó nhất phải giữ được khi dựng. Xác minh công cụ có trong **môi trường chạy phim**. Tôn trọng công nghệ người dùng chỉ định và quyền của môi trường. Giọng đọc dùng Python vẫn có thể ghép với hình dựng bằng JavaScript.

| Nhu cầu | Lựa chọn nên thử nếu có |
| --- | --- |
| Hoạt hình 2D hoặc 2.5D, nhân vật và các lớp gần xa | Cairo, Skia, SVG hoặc Canvas 2D với lớp vẽ riêng và độ dịch theo khoảng cách |
| Phối cảnh, xoay vật nhiều mặt, máy quay trong không gian đơn giản | Three.js với hình khối ít mặt và kết xuất SVG trên CPU |
| Mô hình tham số, khớp hoặc nhân vật 3D ghép vào cảnh 2.5D | [Forma, BoneDry và Blender](../scene-models.md) qua GLB và PNG nền trong suốt |
| Bóng đổ, vật liệu, che khuất phức tạp hay mô phỏng vật lý | Blender hoặc Three.js với WebGL đã thử được trong môi trường chạy |
| Ghép hình thật, lời, âm thanh và xuất phim | FFmpeg kết hợp với công cụ tạo hình đã chọn |

Với đề bài mở, có thể chủ động dựng cả cảnh 3D, kết hợp 2D và 3D hoặc dùng kỹ thuật khác khi phù hợp. Ví dụ, chọn mô hình 3D khi cần nhìn vật thể từ nhiều phía và lớp chữ vector khi cần số liệu sắc nét. Chọn theo chất lượng hình, độ chính xác, thời gian và khả năng dựng lại. Dùng 2.5D khi chưa có căn cứ tốt hơn.

**Thử trước** bằng một đoạn ngắn có đổi hướng, tiếp xúc hoặc che khuất khó nhất. Xuất ảnh ở các mốc khác nhau, kiểm tra vùng bị che, thời gian mỗi khung và ước tính chi phí cả phim. Ưu tiên cách đơn giản nhất đáp ứng hình ảnh đã chọn. Ghi lý do, phiên bản và lệnh chạy lại vào hồ sơ.

**Three.js ngoại tuyến.** Nếu thư mục tác vụ có `three/README.md`, đọc hướng dẫn tại đó. Từ tệp `.mjs` ở gốc tác vụ, dùng `import { THREE, createRenderer } from './three/render.mjs'`. Tạo cảnh, camera và vật liệu trong mã riêng của phim. Thử xuất PNG trước khi ghép. Kiểm tra thứ tự các mặt giao nhau. SVG có giới hạn về chiều sâu và vật liệu. Nếu thiếu công cụ, thử phương án khác giữ đúng yêu cầu hoặc báo rõ ràng buộc chưa đáp ứng. Không tải mã bên ngoài khi dựng ngoại tuyến.
