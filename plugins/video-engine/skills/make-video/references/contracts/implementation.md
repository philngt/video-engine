# Thiết kế cách dựng và sinh mã

**Đầu vào** là hồ sơ đã đủ ý chính, lời, trạng thái hình ảnh, điểm đồng bộ và tiêu chí duyệt. Khi sửa phim, đọc mã hiện có cùng các đầu ra được yêu cầu giữ nguyên.

**Quyết định trước khi viết mã** gồm kỹ thuật vẽ, cách đo thời gian, cách tạo âm thanh và cách kiểm tra những điểm khó. Ghi ngắn gọn lý do vào hồ sơ. Chọn công cụ theo cảnh và môi trường thực. Có thể dùng Skia, Cairo hoặc Pillow cho hình vẽ, Blender Python khi cần không gian 3D và FFmpeg để mã hóa. Đó là các lựa chọn. Tôn trọng công cụ khác được người dùng chỉ định.

**Viết mã riêng cho phim** trong thư mục dự án.

- Dựng thô nhịp dễ bị hiểu sai nhất. Dùng các mốc hành động để nối chuyển động, phản ứng, camera và [âm thanh](sound-design.md) nếu có. Khi cần thử bỏ chữ hoặc nhân vật, giữ các lớp ấy tách được trong bản thử. Xem lại [nguyên nhân và kết quả](visual-causality.md) trước khi thêm chi tiết.
- Tự thiết kế mô hình nhân vật, hình học, hành động, chuyển cảnh, camera và âm thanh. Sinh lượng mã vừa đủ. Một tệp có thể đủ cho phim ngắn. Chia mô-đun khi có phần cần thay đổi độc lập. Đừng dựng bộ thông dịch JSON, thư viện đạo cụ cố định hoặc CLI dùng chung chỉ để sản xuất một phim.
- Tách nội dung thường sửa khỏi thuật toán nếu có lợi. Đưa từ ngữ, nhịp và lựa chọn nghệ thuật của phim vào dự án. Giữ nguồn, bản thu và mã cần thiết để chạy lại. Ghi phụ thuộc và lệnh thực tế. Tránh đường dẫn tuyệt đối của máy đang dựng trong mã giao.
- Với phim có thoại, lấy độ dài thực của bản thu làm mốc. Căn hành động theo lời, giữ đủ âm cuối. Cho phép nhiều chuyển biến trong một câu hoặc khoảng lặng dài hơn một nhịp. Khi thay giọng, lời hoặc tốc độ, đo lại các mốc bị ảnh hưởng. Không dùng bản thu cũ sai nội dung.
- Với cảnh cần [hỗ trợ không gian](spatial.md), tự viết [phép thử](../spatial-checks.md) cho điểm chạm và phần cần thấy. Vẽ thử những thời điểm khó và điểm nối trước khi xuất đủ độ phân giải. Kiểm tra biến đổi theo thời gian, phối cảnh, chân trụ, điểm tiếp xúc và âm thanh tác động. Khi dựng song song, khung hình cần tái tạo được từ thời gian hoặc trạng thái mô phỏng đã lưu.
- Dựng thật bằng lệnh của dự án. Khi phối nhạc, giữ rõ lời thoại và tránh clipping. Chỉ dùng tài nguyên có quyền sử dụng. Nếu một phụ thuộc thiếu, thử lựa chọn đáp ứng cùng yêu cầu. Báo rõ khi chưa thể bảo đảm một yêu cầu bắt buộc.

**Đầu ra** gồm mã chạy lại được, thông tin môi trường, bản xem thử khi hữu ích và video để nghiệm thu. Không ghi mã sinh ra vào thư mục plugin.
