# Video Engine

Giao cho [make-video](skills/make-video/SKILL.md) một ý tưởng, tài liệu hoặc đường dẫn repo. Agent đọc nguồn, viết kịch bản, chọn cách thể hiện và tạo mã riêng trong thư mục phim của bạn. Bạn có thể yêu cầu dừng ở bản phân cảnh hoặc dựng đến MP4.

Trong Antigravity CLI, mở `agy` ở thư mục dự án và gọi `/make-video`. Để kiểm tra và cài riêng gói này từ thư mục chứa tệp README này, chạy `agy plugin validate --strict .` rồi `agy plugin install .`. Mở phiên mới để dùng lệnh.

Ví dụ, hãy yêu cầu “Tạo video 30 giây giải thích vì sao xe dừng mà quả bóng vẫn lăn. Dùng nhân vật hoạt hình và giọng Adam.” Xem lệnh chạy lại cùng kết quả kiểm tra trong hồ sơ phim.

Thêm “[Dẫn dắt từng bước](skills/make-video/references/guided.md)” để agent chia nhỏ công việc và thử trước cảnh khó nhất. Agent chọn [cách kể](skills/make-video/references/contracts/storytelling.md), [dàn cảnh](skills/make-video/references/contracts/direction.md) và kiểm tra [điều khán giả thực sự thấy](skills/make-video/references/contracts/audience-review.md). Nếu chỉ muốn nhận xét, hãy gửi phim kèm yêu cầu góp ý.

Với cảnh khó, agent dùng [hướng dẫn không gian](skills/make-video/references/contracts/spatial.md) để chia nhỏ hành động, dựng thử và đo điểm tiếp xúc theo khung hình. Bạn có thể chủ động yêu cầu “Bật hỗ trợ không gian”. Phép kiểm tra được viết cùng mã của phim.

## Chọn phong cách

[Mặc định](skills/make-video/assets/default-profile.json), agent [tự chọn phong cách](skills/make-video/references/contracts/profile-selection.md) cho mỗi phim mới theo nội dung, người xem và cách kể. Chế độ `auto` có thể dùng [năm mẫu](skills/make-video/assets/visual-profiles.json) đời thường (`slice-of-life`), báo chí (`editorial`), kể chuyện hài (`storytime`), giấy cắt nhiều lớp (`paper-cutout`) và điện ảnh (`cinematic`). Agent cũng có thể tự thiết kế hoặc kết hợp phong cách (`custom`). Cách dựng 2D, 2.5D, 3D hoặc kết hợp được chọn theo từng cảnh.

Bạn có thể chọn trực tiếp, chẳng hạn “Dựng phim này theo phong cách paper-cutout, đọc bằng tiếng Anh”. Khi sửa phim, agent giữ phong cách đã chốt trừ khi bạn yêu cầu đổi. Trên Telegram, dùng `/profile` để chọn, `/profile custom` để tự thiết kế theo đề bài và `/profile auto` để bật lại chế độ tự chọn. Giọng mặc định vẫn là VieNeu-TTS Adam, ngôn ngữ theo cuộc trò chuyện, cách kể cà khịa nhẹ khi phù hợp.

Khi dựng, chuẩn bị FFmpeg và công cụ đồ họa phù hợp. Giọng Adam dùng VieNeu Rust Q8 trên CPU và Python 3.11 trở lên để chuẩn hóa văn bản. Xem [cách thiết lập giọng đọc](skills/make-video/references/vieneu.md). Không cần cài bộ dựng cũ.
