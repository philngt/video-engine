# Dàn cảnh khi khó hình dung không gian

Áp dụng theo từng cảnh. Chọn cách này khi người dùng yêu cầu hỗ trợ không gian, khi không xem được ảnh, khi có tiếp xúc, chuyển giao, che khuất, đổi góc máy hoặc khi bản nháp đã sai vị trí. Dựa vào rủi ro của cảnh và công cụ đang có. Không cần biết tên model.

## 1. Chốt một hành động nhìn thấy được

Đọc lại mục tiêu từ hồ sơ. Dùng [phiếu cảnh](../../assets/shot.md) nếu cần, chỉ điền những dòng liên quan. Ghi trạng thái **trước, trong và sau hành động**. Giữ tên, màu, kích thước tương đối, hướng nhìn và bên tay nhất quán. Với phim dài, xử lý từng cảnh và chuyển trạng thái cuối sang cảnh kế tiếp. Chốt điều người xem phải nhận ra khi tắt tiếng.

Ví dụ, khi nhân vật nhấc cốc, mặt bàn đỡ đáy cốc. Đến lúc nắm, tay gặp quai. Khi nhấc, quai đi theo tay. Khi đặt, đáy chạm mặt bàn rồi tay mới rời. Qua cảnh kế tiếp vẫn là chiếc cốc ấy.

## 2. Giảm số thứ phải tưởng tượng cùng lúc

- Chọn góc nhìn từ bên cạnh để thấy độ cao, rơi hoặc lăn. Nhìn từ trên xuống để thấy đường đi, lối rẽ hoặc cách sắp xếp. Ưu tiên một mặt phẳng rõ và một hành động chính mỗi nhịp.
- Đặt đường đất, mặt đỡ và vật làm mốc trước. Chừa khoảng trống theo hướng chuyển động. Tách chủ thể khỏi nền bằng màu, kích thước hoặc khoảng cách. Giữ điểm chạm trong tầm nhìn. Nếu nhân vật không với tới, điều chỉnh vị trí đứng hoặc cho nhân vật bước lại gần.
- Thử với camera cố định. Khi cần đổi góc, giữ hướng chuyển động và mốc nhận diện qua điểm nối. Nếu đề bài cần 3D hay camera động, dùng góc đơn giản làm bản thử rồi khôi phục góc đã yêu cầu.
- Giữ nhịp sống bằng động tác chuẩn bị, va chạm và phản ứng. Các tư thế mốc dùng để kiểm tra. Bản phim cần có chuyển động liên tục giữa chúng.

Nếu chỉ được yêu cầu storyboard, dừng ở mô tả này. Khi cần dựng, đọc [cách kiểm tra bằng mã của phim](../spatial-checks.md).

Với dáng toàn thân người, [đo chiều dài từng đoạn và độ trượt của chân trụ](../body-checks.md) khi có mốc mô hình. Tách chuyển động của mặt đỡ khỏi chuyển động của người.

## 3. Dựng thô rồi mới hoàn thiện

Tự sinh mã phác bằng hình đơn giản, chưa cần bóng, hạt hay chi tiết nền. Kiểm tra cảnh khó nhất trước. Khi chuyển động đã đúng, dùng lại cùng mốc và phép biến đổi để vẽ chi tiết. Thêm camera, trang trí và ánh sáng lần lượt. Kiểm tra lại ở thời lượng, khổ hình và góc máy cuối.

Nếu lỗi lặp lại, giữ nguyên phần đã đúng, cô lập cặp vật bị sai, bỏ bớt chuyển động phụ rồi thử lại. Có thể cắt sang cận cảnh hoặc chia hành động thành các nhịp ngắn. Giữ nguyên kết quả cần thấy và mọi yêu cầu bắt buộc. Không giấu điểm lỗi bằng vật che, chữ hoặc cắt mất hành động.
