# Tạo hình nhân vật

## Tạo hình riêng cho từng vai

1. So các vai cạnh nhau ở cùng cỡ hình và góc nhìn. Ghi trong hồ sơ từng vai một nét nhận ra từ xa như độ xuôi vai, lưng, dáng đứng và một nét cận như tỷ lệ hàm, khoảng mắt, dáng mí hoặc sống mũi. Dùng tuổi, sinh hoạt và tư liệu để chọn dáng. Tránh suy tính cách từ ngoại hình.
2. Thử bỏ tóc, màu áo và phụ kiện trên bản nháp. Nếu các vai cần phân biệt vẫn như cùng một khuôn, đổi cấu trúc và dáng nghỉ từ mô hình. Với vai giống nhau có chủ ý, giữ nét chung và chọn cử chỉ phân biệt nếu cần. Với động vật hoặc vai che mặt, dùng đường bao, tư thế, tỷ lệ và nhịp riêng.
3. Tách tỷ lệ cố định khỏi biểu cảm. Khi mặt hiện rõ, thử nét nghỉ, chuyển ánh nhìn và phản ứng đúng tình huống từ hai góc cần dùng. Cho mắt xa hẹp lại khi quay, giữ dấu riêng đúng phía, cắt tròng mắt theo mí và giữ ánh nhìn vào cùng mục tiêu. Với mặt người 2D, dùng [các điểm vẽ mặt](../character-face.md) hoặc phép dựng tương đương. Chọn chất liệu và ánh sáng theo cảnh. Tránh tô cùng một bộ tam giác sáng tối lên mọi khuôn mặt.

## Dáng toàn thân

Khi thấy toàn thân người, [dựng từ chân trụ lên hông, vai và tay](../character-body.md). Giữ một bộ số đo riêng trong mô hình mỗi vai. So bóng dáng từ đầu tới chân trước và sau khi thêm áo, nhất là lúc cúi, xoay hoặc với. Với tranh dân gian ít chi tiết, dùng nét vai xuôi, tay áo thu dần và tà áo rủ theo hông. Giữ khoảng hở cho thấy cử chỉ ở cỡ nhỏ.

## Hoạt hình minh họa 2.5D

Theo `visual.characterDesign`, tạo nhân vật người có hình khối và đường bao rõ. Giữ đúng độ tuổi trong câu chuyện, tránh mặc định kiểu chibi mắt to, đầu lớn. Đọc nét mặt qua dáng mắt, mày và miệng. Dùng tóc, đường hàm, tỷ lệ vai và kiểu trang phục để phân biệt nhân vật. Giữ cảm giác cùng một người khi đổi góc. Phim chỉ có vật thể, động vật hoặc giao diện không cần thêm người.

1. Vẽ một dáng nghỉ và một dáng làm việc, xem cả hai ở cỡ điện thoại. Đặt cổ giữa đầu và thân, cho vai nối vào tay áo. Tạo khối cánh tay thu dần về cổ tay, bàn tay có lòng bàn tay và ngón cái khi cầm vật. Cho chân và giày có bề rộng nếu nằm trong khung.
2. Khi dùng khung xương, lấy khớp để tính chuyển động rồi vẽ đường bao hai bên đoạn chi. Dùng [sleeve](../character-rig.md#vẽ-khối-liên-tục) hoặc hợp các mảng cùng chất liệu trước khi viền. Nếp vải ngắn ở phía gập cho thấy hướng khuỷu. Tránh viền kín quanh từng đoạn tay khiến vai và khuỷu trông như các viên bi. Nối đường bao từ hông xuống đùi, chỉnh gấu áo khi ngồi để hông không trông như một khối tròn rời. Ẩn đường tính và chấm khớp trước khi xuất cả nháp lẫn bản cuối.
3. Soi dáng xa nhất và lúc co tay. Nếu còn thân hoặc tay chân dạng que, sửa đường bao và khớp nối. Tránh chỉ tăng độ dày nét, gắn áo vào đầu tròn hay dùng chấm tròn làm bàn tay. Với cảnh cận mặt, chỉ kiểm tra phần thấy được.

## Cử chỉ và bàn tay

Với mỗi vai người có tay trong hình, thử dáng thả, dáng gập sâu nhất và thao tác đặc trưng. Giữ tay theo đúng bên cơ thể. So tỷ lệ với mặt và vai ở cùng khoảng cách. Tách khối lòng bàn tay, ngón cái và đường bao các ngón. Khi chồng tay lên ngực, để khuỷu hạ tự nhiên, cổ tay nối theo cẳng tay, ngón tay ôm nhẹ theo mặt vải. Khi cầm trượng, đưa cán qua giữa lòng bàn tay và các ngón rồi tính ngược từ cổ tay về khuỷu.

Đọc [bàn tay và cách nắm](../character-hand.md). Với 2D hoặc lớp phẳng, dùng `arm_pose`, `tailored_sleeve` và `Hand` trong `make-video/scripts` hoặc hình học tương đương. Giới hạn góc cổ tay, giữ chiều dài chi và dàn lại tư thế khi ngoài tầm với. Với 3D, [đo bên tay và tiếp xúc](../grip-checks.md) theo mốc trong không gian khi có. So tay cầm vật và tay tự do ở cả cỡ gần lẫn cỡ phát thực tế.

## Nhận diện và chuyển động

Với mỗi nhân vật cần nhận ra, chọn dấu hiệu thuộc về hình dáng và một chi tiết riêng vẫn thấy từ góc khác. Thử che tên và nhìn bóng người. Nếu khó phân biệt, sửa tỷ lệ, đường nét hoặc tư thế trước khi thêm nhãn.

- Chọn một đơn vị như chiều cao đầu. Ghi tỷ lệ thân, đoạn tay, chân, vị trí mắt, cỡ bàn tay và kích thước đạo cụ cần cầm. Giữ các số đo trong hệ tọa độ của nhân vật trước khi đổi góc máy.
- Khi dựng, dùng lại cùng hình học cho các tư thế [diễn xuất](character-acting.md). Tách vị trí khớp và điểm cầm khỏi nét vẽ. Khi quay mặt, giữ bên tay theo nhân vật. Kiểm tra phụ kiện bất đối xứng nếu lật hình.
- Giữ chiều dài từng đoạn tay trong hệ tọa độ nhân vật. Nếu ngoài tầm với, dịch thân, đổi tư thế hoặc đặt lại vật. Vẽ riêng dáng thả lỏng, tì, nắm hoặc buông theo động tác. Kiểm tra cả điểm cầm và nơi đạo cụ chạm đích. Ví dụ, khi uống, tay giữ quai và vành cốc chạm môi.
- Thử dáng nghỉ, lúc vươn xa nhất và khi chịu lực. Kiểm tra [tầm với và tiếp xúc](../spatial-checks.md). Nếu cường điệu để gây cười, ghi lúc bắt đầu và mốc trở lại tỷ lệ gốc.

Giữ bản phác hoặc mô tả nhận diện cạnh [phiếu cảnh](../../assets/shot.md) để đối chiếu khi nhân vật xuất hiện lại.

## Thử mô hình trước khi dựng cảnh

Tách hình học và diện mạo dùng chung khỏi chuyển động của từng cảnh. Dựng mẫu ngắn bằng chính mô hình sẽ dùng trong phim. Thử dáng nghỉ, góc nhìn thứ hai và thao tác khó nhất. Xem cả lúc chuyển trọng tâm và khi giữ tư thế cuối. Ghi cho từng vai một mốc nhận diện và một mốc chịu lực nếu có để so lại trong phim. Nếu xuất hiện lỗi ở nhiều cảnh, sửa tại mô hình và duyệt lại mẫu trước khi dựng dài.

Với hoạt hình 2D có khớp, dùng [khớp và điểm tựa](../character-rig.md) hoặc phép tính tương đương. Khi đứng, đặt chân trụ lên nền. Khi ngồi, đặt hông lên mặt ghế hoặc chiếu. Đầu đi theo cổ và thân, mắt mũi đi theo đầu. Phân biệt lúc bay, nhảy, biến hình có chủ đích với mất tiếp xúc ngoài ý muốn.

Ở góc nghiêng, xác định tay chân gần và xa máy, đặt gót lên đúng mặt đỡ theo chiều sâu. Thử dáng lệch tự nhiên như một chân co, một chân duỗi nếu hợp cảnh. Cho phép chi xa khuất sau thân. Kiểm tra đường bao khi xoay người để tránh lộ mẩu bàn tay hoặc giày trông như chi thừa.
