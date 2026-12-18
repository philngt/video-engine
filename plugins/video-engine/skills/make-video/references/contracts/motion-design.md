# Thiết kế chuyển động

Chọn hành động làm thay đổi câu chuyện. Đánh dấu lúc chuẩn bị, lúc đổi trạng thái và phản ứng. Ước lượng nhịp bằng giây, căn lại theo bản thu và [điểm phát âm thanh](sound-design.md) khi có. Định nghĩa thời gian độc lập với số khung mỗi giây để bản nháp và bản giao cùng nhịp.

1. Phác tư thế chính. Khi có tiếp xúc, xác định vật nào đang đỡ, kéo hoặc đẩy. Với hành động nhanh, xem thêm khung liền trước và sau điểm chạm.
2. Chọn quỹ đạo và tốc độ theo lực. Vật rơi tăng tốc đến lúc chạm đất. Khi người dừng gấp, túi đang đeo có thể đung đưa thêm. Khi đang giữ, tay và vật dùng chung điểm nắm. Đo [chân trụ và điểm chạm](../spatial-checks.md).
3. Thử đoạn khó ở tốc độ phát. Nếu động tác bị giật, kiểm tra vận tốc hai bên mốc và cách lấy mẫu. Nếu mọi thứ cùng lắc đều, giữ nền đứng yên rồi thử lại riêng hành động chính.

Giữ khoảng lặng đủ để thấy kết quả. Với cảnh có [điểm cắt](scene-continuity.md), ghi rõ trạng thái nào còn tiếp diễn.
