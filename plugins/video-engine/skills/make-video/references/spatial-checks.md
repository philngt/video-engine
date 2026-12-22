# Kiểm tra không gian bằng mã của từng phim

Chọn phép thử đúng với hành động. Tự viết vài phép đo ngay trong mã dự án hoặc tệp thử riêng. Không cần cài thêm một engine. Với cảnh có sẵn, chạy thử trên bản gốc và lưu kết quả trước khi sửa.

## Dùng chung hình học, kiểm tra độc lập

1. Tạo một hàm tính tư thế theo thời gian. Giữ đặc điểm hình dạng trong hệ tọa độ của từng vật. Đặt vật vào cảnh, sau đó chiếu qua camera đúng một lần. Một vật có một vị trí tại mỗi thời điểm.
2. Gắn vật vào điểm giữ. Nếu tay ở H, điểm cầm so với gốc vật là G và phép xoay, co giãn là A, đặt gốc vật tại `H − A(G)`. Khi đổi người cầm, giữ vị trí thế giới lúc bàn giao và tính lại độ lệch trong hệ của người nhận. Nếu tay không với tới, đổi dáng, vị trí đứng hoặc quỹ đạo.
3. Đo hai phía từ hình học **thực sự dùng để vẽ**. Chẳng hạn lấy đầu nét tay và vị trí quai sau biến đổi. So sánh một biến mục tiêu với chính nó luôn cho sai số bằng 0. Khi nghi ngờ, thử dịch một phía riêng trong bản kiểm thử, xác nhận phép đo báo lỗi rồi bỏ nhiễu trước khi xuất.

| Hiện tượng | Phép thử phù hợp |
| --- | --- |
| Tay tuột khỏi quai, hai vật không gặp nhau | Đo khoảng cách giữa hai điểm tiếp xúc trong suốt thời gian cầm. Không áp điều kiện này sau khi thả. |
| Tay chạm đúng nhưng dài bất thường | Trước khi chiếu qua camera, so khoảng cách vai đến cổ tay với tổng chiều dài hai đoạn tay của nhân vật. Nếu dùng nét cong, lấy tư thế duỗi tay làm mốc. Xem khung vươn xa nhất. Cho nhân vật bước gần hoặc nghiêng người nếu cần, trừ khi cố ý diễn cường điệu. |
| Vật nổi hoặc xuyên bàn | Đo độ lệch có dấu giữa đáy đã biến đổi và mặt đỡ tại vị trí tiếp xúc. Khi nhấc lên, kiểm tra đúng phía của mặt đỡ. |
| Chân trượt khi camera chạy | So vị trí chân trụ với cùng điểm trên mặt đất trong thời gian chịu lực, trước phép chiếu camera. Nếu mặt đỡ di chuyển, đo trong hệ của nó. |
| Người nằm lơ lửng hoặc xuyên đệm | Theo từng giai đoạn chịu lực, đo riêng khoảng hở từ đường bao hông, vai, khuỷu, gót và đầu đến đúng mặt đỡ, tính cả bề dày nét. Dùng mặt gối sau khi lún cho vị trí đầu. Kiểm tra cả lúc giữ dáng qua một nhịp thở nếu có. |
| Cổ căng, bàn tay gập hoặc khớp bật | Đo góc đầu so với thân, bàn tay so với cẳng tay theo cung ngắn nhất. Đối chiếu với biên độ đã thử trên mô hình và độ thay đổi giữa hai khung liên tiếp. Xem lại lúc tì tay, đổi chiều và thả lỏng. |
| Đổi tay, nhân đôi vật hoặc nhảy vị trí | Theo dõi cùng một vật, chủ thể giữ và trạng thái ngay hai bên điểm giao. Qua cú cắt, so trạng thái thế giới và hướng nhìn thay vì đòi hai tọa độ màn hình bằng nhau. |
| Cắt mất hoặc che hành động | Sau phép chiếu, đo phần nhìn thấy của vùng quan trọng. Loại trừ khoảng cố ý ra khỏi hình hoặc bị che có chủ đích. |

## Chạy phép thử

- Chốt khoảng thời gian và ngưỡng trước khi đo. Chọn theo nét vẽ hoặc kích thước vật trong cùng đơn vị. Ví dụ, với nét dày 4 px ở bản xuất, có thể đặt sai số chạm tối đa 2 px. Tính lại theo tỷ lệ khi đổi độ phân giải. Đây là ví dụ cho một cảnh.
- Quét từng khung trong khoảng có ràng buộc bằng hàm tư thế, kể cả giữa hai mốc. Lấy thêm khung liền trước, đúng lúc và liền sau các lần chạm, thả, đổi hướng hoặc cắt cảnh. Mỗi khoảng phải có mẫu đo. Ghi số mẫu, sai số lớn nhất và thời điểm. Đừng dùng trung bình để che một khung bị bật.
- Nếu xem được hình, xem dải ảnh trước, trong và sau hành động cùng khung lệch nhất. Nếu không, chạy phép đo số. Với nguy cơ bị che, vẽ thử vùng cần thấy bằng màu riêng, dùng đúng hình dạng, thứ tự lớp, camera và vùng cắt. So số pixel còn thấy với diện tích vùng đó khi vẽ riêng trên nền đủ rộng. Phân biệt mất do mép khung với mất do lớp phía trước. Hộp bao trong khung chưa chứng minh điểm chạm nhìn thấy được.
- Nếu sai, sửa quan hệ gây lỗi rồi đo lại cả hai bên mốc. Lặp lại sau thay đổi lời đọc, thời lượng hoặc camera có ảnh hưởng. Tắt mọi đường kiểm tra, màu đánh dấu và số khung trong bản giao. Ghi riêng kết quả đo, phần đã xem và phần chưa thể xác minh.
