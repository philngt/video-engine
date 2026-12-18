# Dựng hình 3D trên CPU

Chạy Node.js ngoại tuyến trong thư mục phim. Tạo một tệp `.mjs` cho cảnh riêng của phim và nhập cầu nối từ thư mục gốc của phim.

```js
import { THREE, createRenderer } from './three/render.mjs';

const png = createRenderer(width, height);
// scene là THREE.Scene, camera là THREE.PerspectiveCamera hoặc THREE.OrthographicCamera.
// Sau khi cập nhật tư thế và máy quay theo thời điểm t của khung hình
const frame = png(scene, camera); // Buffer PNG
```

Tạo bộ vẽ một lần cho mỗi khổ hình. Tự viết chuyển động theo thời gian tuyệt đối `t = frameIndex / fps`. Lưu từng PNG hoặc truyền lần lượt vào FFmpeg dạng `-f image2pipe -framerate 30 -c:v png -i pipe:0` với tốc độ khớp dự án. Khi ghi vào luồng, đợi sự kiện `drain` nếu `write()` trả về `false`. Dùng cùng mã và cùng thời gian khi đổi từ nháp sang bản cuối.

- Hợp với vật thể ít đa giác, máy quay di chuyển, phối cảnh, chuyển động khớp và sơ đồ 3D. Tận dụng `THREE.Group`, `Object3D.localToWorld()` và `Vector3.project(camera)` để giữ đúng điểm chạm và kiểm tra vật bị che.
- Dùng `MeshBasicMaterial` cho màu phẳng hoặc `MeshLambertMaterial` với đèn cho mặt có hướng sáng. Nền trong suốt mặc định để ghép thêm lớp vẽ 2D. Đặt `scene.background = new THREE.Color(0x87ceeb)` với mã màu hợp lệ khi cần nền đặc.
- Bộ vẽ dùng SVGRenderer và resvg. Không có WebGL, texture, shader, bóng đổ vật lý hay bộ đệm chiều sâu. Tam giác giao nhau có thể vẽ sai thứ tự. Kiểm tra các điểm cắt, vật xuyên nhau và chi tiết mảnh ở cả khổ nháp lẫn khổ cuối. Dùng Blender nếu đã có và cảnh cần bề mặt phức tạp.
- Máy chủ cài riêng bằng `npm run setup:three` trong `server/`. Khi mang phim sang máy khác, có thể cài lại thư viện theo tệp khóa trong thư mục `three/` bằng `npm ci --include=optional --ignore-scripts` trước khi chạy ngoại tuyến.
