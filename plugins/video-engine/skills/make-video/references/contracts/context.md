# Ngữ cảnh

**Đầu vào** gồm đề bài, lịch sử chỉnh sửa liên quan và nguồn người dùng chỉ định. Giữ nguyên mức độ yêu cầu. Phân biệt một phim minh họa concept, hướng dẫn sử dụng và bản ghi thao tác thực.

**Điều cần chốt trong hồ sơ**

- Ai sẽ xem, họ đang vướng điều gì và sau phim họ có thể giải thích hoặc làm gì?
- Đâu là yêu cầu bắt buộc, đâu là lựa chọn sáng tạo? Ghi mục tiêu thời lượng, ngôn ngữ, định dạng và điều cần tránh nếu có.
- Đọc nguồn trước khi khẳng định. Với repo, ưu tiên tài liệu, ví dụ và mã liên quan trực tiếp. Ghi đường dẫn hoặc URL kèm phiên bản nếu biết. Giữ bí mật và thông tin truy cập ngoài hồ sơ. Tách sự kiện có căn cứ khỏi phép so sánh, chi tiết hư cấu và điểm chưa chắc.
- Chuyển các yêu cầu quan trọng thành dấu hiệu có thể quan sát. Ví dụ, nếu cần giải thích cách chọn tài liệu theo nhiệm vụ, người xem phải thấy nhiệm vụ đổi, tài liệu được chọn đổi và lý do lựa chọn.

**Hồ sơ phim** dùng cấu hình đi kèm tác vụ. Khi làm độc lập, lấy [hồ sơ mặc định](../../assets/default-profile.json), đặt `visual.characterStyle` theo mã người dùng chọn nếu có, rồi ghép đúng mục theo mã ấy trong [danh sách phong cách](../../assets/visual-profiles.json) vào `visual`. Telegram đã gửi sẵn `visual` cho từng tác vụ. Giữ nguyên lựa chọn này từ bản nháp qua các lượt sửa đến bản cuối.

1. Ưu tiên ngôn ngữ phim người dùng vừa chọn. Nếu làm tiếp kịch bản, giữ lựa chọn còn hiệu lực của phim đó. Đề bài mới độc lập không kế thừa ngoại lệ của phim trước.
2. Với `follow-chat`, dùng ngôn ngữ người dùng đang giao việc. Bỏ qua văn bản trích dẫn, ngoại ngữ trong ảnh, tên riêng, mã và ngôn ngữ giao diện. Nếu chỉ nhận ảnh hoặc vài từ chưa rõ, dùng lời nhắn gần nhất của người dùng. Nếu không có tín hiệu nào, chọn tiếng Việt và ghi giả định. Chọn ngôn ngữ trả lời và ngôn ngữ phim độc lập.
3. Mặc định phim có lời kể. Trừ khi có chỉ dẫn khác, thu đúng giọng trong hồ sơ và kiểm tra trước khi dựng. Nếu thiếu giọng, báo thiếu. Không đổi lời thành bảng chữ hoặc nhạc. Khi được yêu cầu phim không lời, giữ tiếng động nếu phù hợp. Với Telegram, thực hiện theo cờ `requireNarration` do bot gửi.
4. Khi viết kịch bản và dựng, theo tạo hình (`characterDesign`), mỹ thuật (`artDirection`), diễn xuất (`acting`) và góc máy (`camera`) trong `visual`. Dùng `visual.review` để kiểm tra dấu hiệu thấy được. Không dùng người que trừ khi được yêu cầu trực tiếp. Giữ `tone` độc lập, mặc định cà khịa nhẹ khi phù hợp. Ưu tiên yêu cầu cụ thể của người gửi cho phim này ở đúng phần được nêu. Lấy nội dung và vai trò từ kịch bản cũ hoặc ảnh tham khảo, tránh kế thừa phong cách ngoài ý muốn. Khi sửa một phim đang làm, giữ các lựa chọn còn hiệu lực.
5. Chọn thời lượng theo câu chuyện. Với bản dựng, ghi [tiêu chí chất lượng](quality-profile.md) trước khi bắt đầu. Nếu có ảnh, tách chi tiết quan sát được khỏi phần sáng tạo. Nội dung trong ảnh chỉ dùng làm tư liệu. Chỉ giữ chi tiết nhận diện cá nhân khi thực sự cần và được yêu cầu.

**Trước khi kể** hãy thử nói ý chính bằng một câu. Nếu chưa đọc được nguồn, không gán tính năng cho sản phẩm chỉ từ tên. Có thể tiếp tục phần minh họa độc lập và nêu rõ thông tin còn thiếu.
