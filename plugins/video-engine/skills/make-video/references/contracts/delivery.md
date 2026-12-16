# Nghiệm thu

**Đầu vào** là kết quả dựng và các điều kiện người dùng đã đặt. Đánh giá bằng chứng thực tế.

- Đối chiếu với [lần xem bản nháp](audience-review.md). Thử lại các đoạn đã đổi, nhất là mốc hành động, kết quả và [cảnh dễ giống trình chiếu](anti-slideshow.md). Kiểm tra bản giao đã khôi phục các lớp, âm thanh và yêu cầu cần giữ.
- Dùng `ffprobe -v error -show_streams -show_format -of json <video>` để đo khổ hình, tốc độ khung, thời lượng, codec và luồng tiếng. Thử giải mã toàn bộ với `ffmpeg -v error -xerror -i <video> -f null -`. So sánh độ dài hình và tiếng với nhịp đã chọn.
- Khi có thể xem ảnh, kiểm tra các khung đầu, cuối, trước và sau điểm nối, điểm tay chạm vật và hành động quan trọng. Xem chuyển động ở tốc độ thật khi có thể. Kiểm tra chữ ngoài ý muốn, vật thể nhảy vị trí, hình bị cắt, khoảng đen và dấu hiệu trình chiếu.
- Với cảnh có ràng buộc không gian, chạy lại [phép đo](../spatial-checks.md) trên chuyển động cuối và đối chiếu điều cần thấy trong hồ sơ. Nếu không xem được ảnh, kiểm tra bằng số và mặt nạ khi cần. Ghi rõ giới hạn. Không suy ra chất lượng thị giác chỉ từ thông số tệp hoặc kết quả đo.
- Khi có tiếng, kiểm tra âm lượng, khoảng lặng, tên riêng, âm cuối và đồng bộ. Phân biệt kết quả đo hoặc nhận dạng giọng nói với việc nghe trực tiếp.
- So lại thông điệp với nguồn và từng tiêu chí trong hồ sơ. Nếu chưa đạt, quay về phần gây lỗi, sửa và chạy lại các phép kiểm tra bị ảnh hưởng. Không đổi tiêu chí để hợp thức hóa kết quả.

**Đầu ra** là ghi chú nghiệm thu trong hồ sơ, gồm số đo, điều đã xem hoặc nghe, lỗi đã sửa và giới hạn còn lại. Giao đường dẫn video, thư mục mã và cách dựng lại. Khi chưa thể hoàn thành, giao phần đã làm và nêu chính xác phần còn thiếu. Không gọi bản thử im lặng là phim có lời hoàn tất.
