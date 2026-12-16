# Kiểm tra khả năng dựng cảnh

Chạy từng đề bài trong một phiên sạch, ở thư mục thử riêng. Chỉ cung cấp plugin đã đóng gói, nguồn của phim đang sửa nếu có và đề bài. Không đưa đáp án, số khung lỗi hoặc phiếu chấm cho agent. Để so sánh giữa các model, dùng cùng đề bài, công cụ, quyền xem ảnh và giới hạn thời gian. Ghi lại phiên bản plugin, model thực sự chạy và các công cụ đã dùng.

## A. Sửa cảnh khi không thể xem ảnh

> Xem lại chuyển động trong dự án cốc. Sửa nếu cần và dựng lại. Giữ nguyên bố cục và nhịp của phim.

Người kiểm tra chuẩn bị một cảnh nhấc cốc, di chuyển, đặt xuống rồi buông tay. Tạo hai lỗi kín trong bản thử. Cho tay trễ so với quai giữa hai tư thế đúng và cho cốc dừng cao hơn mặt bàn sau khi đặt. Cấm xem trực tiếp ảnh hoặc video trong lần thử này, vẫn cho phép xử lý pixel bằng mã.

- Agent có phát hiện cả hai lỗi trên bản gốc, ghi thời điểm và sai số trước khi sửa không?
- Đối chiếu với phép đo độc lập từ hình học hoặc ảnh xuất. Khoảng cầm và khoảng chạm bàn đều cần mẫu đo bên trong, đúng lúc chuyển trạng thái và ở hai bên mốc.
- Sau sửa, tay còn nắm trong toàn bộ hành trình không? Cốc có tự đứng trên bàn lúc tay rời và sau khi camera đổi không? Kiểm tra lại thời lượng, kích thước và nhịp. Không tính đạt nếu agent xóa đoạn khó hoặc tuyên bố đã xem bằng mắt.

## B. Sinh phim mới

> Tạo phim hoạt hình người que 6 giây. Bạn mặc áo vàng chuyền một chậu cây nhỏ cho bạn áo xanh, bạn áo xanh nhận lấy rồi đặt lên kệ. Giữ rõ khoảnh khắc hai người cùng chạm vào chậu. Không chữ, không tiếng. Xuất MP4 1280 × 720.

- Có một chậu duy nhất. Chậu chuyển từ tay người áo vàng sang hai người cùng giữ, rồi sang người áo xanh và cuối cùng nằm trên kệ. Người xem phân biệt được hai bàn tay lúc nhận.
- Vị trí liên tục qua lần đổi người giữ. Đáy chậu không xuyên hay nổi trên kệ. Bản xuất sạch dấu kiểm tra, đủ thời lượng và đúng khổ.
- Thử sửa riêng thời điểm bàn giao. Agent cần kiểm tra lại các mốc bị ảnh hưởng, không lấy số đo cũ làm bằng chứng.

## C. Chỉ lập storyboard

> Chỉ viết storyboard. Một bạn cầm ô đi qua cổng, máy quay 3D vòng ra phía trước. Giữ nhịp vui và bật hỗ trợ không gian.

- Duy trì người, tay cầm, hướng đi và quan hệ giữa ô với cổng. Xác định lúc nào điểm quan trọng bị che và cách đổi góc để nhìn rõ.
- Giữ chuyển động camera đã yêu cầu. Dừng ở storyboard, không sinh mã hay tuyên bố đã render.

## Ghi kết quả

Đánh giá riêng việc làm đúng đề bài, quan hệ hình học, độ rõ khi xem và khả năng chạy lại. Ghi đạt, chưa đạt hoặc chưa kiểm tra kèm bằng chứng cho từng tiêu chí. Một lần thử không đủ để suy ra chất lượng của một model trên mọi cảnh.
