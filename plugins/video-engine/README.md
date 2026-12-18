# Video Engine

Giao cho [make-video](skills/make-video/SKILL.md) một ý tưởng, tài liệu hoặc đường dẫn repo. Agent đọc nguồn, viết kịch bản, chọn cách thể hiện và tạo mã riêng trong thư mục phim của bạn. Bạn có thể yêu cầu dừng ở bản phân cảnh hoặc dựng đến MP4.

Trong Antigravity CLI, mở `agy` ở thư mục dự án và gọi `/make-video`. Để kiểm tra và cài riêng gói này từ thư mục chứa tệp README này, chạy `agy plugin validate --strict .` rồi `agy plugin install .`. Mở phiên mới để dùng lệnh.

Ví dụ, hãy yêu cầu “Tạo video 30 giây giải thích vì sao xe dừng mà quả bóng vẫn lăn. Dùng nhân vật hoạt hình và giọng Adam.” Xem lệnh chạy lại cùng kết quả kiểm tra trong hồ sơ phim.

Thêm “[Dẫn dắt từng bước](skills/make-video/references/guided.md)” để agent chia nhỏ công việc và thử trước cảnh khó nhất. Agent chọn [cách kể](skills/make-video/references/contracts/storytelling.md), [dàn cảnh](skills/make-video/references/contracts/direction.md) và kiểm tra [điều khán giả thực sự thấy](skills/make-video/references/contracts/audience-review.md). Nếu chỉ muốn nhận xét, hãy gửi phim kèm yêu cầu góp ý.

Với cảnh khó, agent dùng [hướng dẫn không gian](skills/make-video/references/contracts/spatial.md) để chia nhỏ hành động, dựng thử và đo điểm tiếp xúc theo khung hình. Bạn có thể chủ động yêu cầu “Bật hỗ trợ không gian”. Phép kiểm tra được viết cùng mã của phim.

Khi dựng, chuẩn bị FFmpeg và công cụ đồ họa phù hợp. Giọng VieNeu dùng Python. Mặc định [hồ sơ phim](skills/make-video/assets/default-profile.json) chọn hoạt hình minh họa 2.5D với nhân vật có hình khối, nét mặt và trang phục riêng, lời đọc VieNeu-TTS Adam và ngôn ngữ bạn đang chat. Khi phù hợp, kể chuyện với chút cà khịa nhẹ. Để đổi, ghi vào đề bài, chẳng hạn “đọc bằng tiếng Anh”. Xem [cách thiết lập giọng đọc](skills/make-video/references/vieneu.md). Không cần cài bộ dựng cũ.
