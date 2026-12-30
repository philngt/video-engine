# Video Engine

Mô tả bộ phim bạn muốn làm bằng tiếng Việt. Video Engine hướng dẫn AI viết kịch bản, dựng từng cảnh bằng mã, lồng tiếng và xuất MP4.

[![Xem trailer Một nhịp cánh – hạc giấy thắp sáng thành phố rồi bay ra biển lúc bình minh](docs/showcase/mot-nhip-canh.webp)](https://raw.githubusercontent.com/philngt/video-engine/main/docs/showcase/mot-nhip-canh.mp4)

**[▶ Xem trailer · Một nhịp cánh](https://raw.githubusercontent.com/philngt/video-engine/main/docs/showcase/mot-nhip-canh.mp4)** · 45 giây · 720p · Giọng Adam · Phụ đề tiếng Việt

> Cho con hạc giấy này bay đi.

Ở giây thứ 20, phim dừng lại để lộ những dòng mã tạo nên từng nếp gấp trên cánh hạc. Cảnh nhập lệnh minh họa một phần quy trình dựng phim.

**[Dùng thử trong repo](#dùng-ngay-trong-repo)** với Codex, Claude Code hoặc Google Antigravity.

## Phim nhiều chương và kênh YouTube

[![Xem phim Vì sao AI phải xếp hàng chờ điện? (1 phút 40 giây)](docs/showcase/ai-cho-dien.webp)](https://raw.githubusercontent.com/philngt/video-engine/main/docs/showcase/ai-cho-dien.mp4)

**[▶ Vì sao AI phải xếp hàng chờ điện?](https://raw.githubusercontent.com/philngt/video-engine/main/docs/showcase/ai-cho-dien.mp4)** · 1 phút 40 giây · 720p · Giọng Adam · Phụ đề tiếng Việt

Có chip rồi, vì sao vẫn phải chờ điện? Phim kể chuyện các trung tâm dữ liệu chờ nối điện. Đoạn cuối mời bạn thử tưởng tượng mình được giảm giá nếu để AI dựng video qua đêm.

Từ phiên bản 2.0, dùng `/video --documentary` trong Telegram hoặc dựng từng cảnh từ tệp JSON bằng CLI. [Hướng dẫn dựng một tập](server/documentary/README.md) có các ví dụ chạy ngoại tuyến, cách tiếp tục khi gián đoạn, tạo ảnh bìa, trích Shorts và xem lại số liệu theo cảnh. Bản đầy đủ được lưu trên máy dựng. Việc đăng lên kênh là thao tác riêng của người vận hành.

[Strategy Layer](server/strategy/README.md) đặt định hướng trước khi chọn cách dựng. Bảy nhóm chiến lược kế thừa từ toàn hệ thống đến từng cảnh. Khi có dữ liệu phù hợp từ YouTube Analytics hoặc YouTube Studio, engine đề xuất thử nghiệm cho tập sau và lưu mốc để đối chiếu kết quả. Xem [cách lập lịch năm tập, chia cảnh cho nhiều tiến trình và đo kết quả](server/OPERATIONS.md).

### Cách kể mặc định

Dựng theo hành động, thay đổi và hệ quả. Hạn chế lặp khung tiêu đề, số cảnh và bảng chữ. Với tiếng Việt, [VieNeu Adam](plugins/video-engine/skills/make-video/references/vieneu.md) chuyển số và đơn vị thông dụng thành chữ trước khi đọc. Phụ đề giữ số gốc. Phim tài liệu hiển thị nguồn ngắn ở đầu nhóm cảnh có dữ kiện, giữ nhãn giả thuyết và hư cấu suốt đoạn. [Quy trình kiểm tra](server/documentary/README.md) áp dụng từ đề cương tới bản xuất.

## Dùng ngay trong repo

```bash
git clone https://github.com/philngt/video-engine.git
cd video-engine
```

Mở phiên mới tại đây và mô tả phim hoặc gọi trực tiếp theo bảng dưới. Cả ba công cụ dùng [chung quy trình](plugins/video-engine/skills/make-video/SKILL.md). Bạn có thể bỏ qua bước cài plugin khi làm việc trong repo này.

> Làm một video khoảng 60 giây cho lập trình viên mới dùng AI. Dùng một tình huống đời thường để giải thích [contextd](https://github.com/philngt/contextd) giúp họ làm gì. Dùng nhân vật hoạt hình có biểu cảm và giọng Adam. Xuất MP4.

| Công cụ | Mở phiên ở thư mục gốc | Gọi trực tiếp trong phiên |
| --- | --- | --- |
| Codex CLI | `codex` | `$make-video` |
| Claude Code | `claude` | `/make-video` |
| Antigravity CLI | `agy` | `/make-video` |

Với Antigravity, bạn cũng có thể mở thư mục repo trong ứng dụng hoặc IDE. Nếu đã mở CLI từ trước khi cập nhật repo, chạy `/skills reload` rồi dùng `/skills` để kiểm tra `make-video`.

Khi sửa phim, chỉ cần mô tả phần cần thay đổi. Ví dụ như sau.

> Giữ giọng và lời kể. Đổi góc máy ở đoạn kết để thấy rõ vì sao nhân vật chọn đúng tài liệu. Dựng lại phim.

Nếu chỉ muốn duyệt ý tưởng trước, hãy nói rõ “Dừng ở storyboard, chưa viết mã”.

### Cài giọng Adam ngoại tuyến

Từ thư mục gốc của repo, chạy lệnh sau cho plugin độc lập. Python 3.11 trở lên sẽ tải [bản Rust dựng sẵn](https://github.com/vuisme/VieNeu-TTS-Rust/releases/tag/v0.2.8), mô hình Q8 và từ điển. Xem [cách thu thử, đổi tốc độ và phong cách](plugins/video-engine/skills/make-video/references/vieneu.md).

```bash
python3 -I -B plugins/video-engine/skills/make-video/scripts/setup_vieneu_rust.py
```

Với Telegram và Studio, chạy `npm run setup:voice` trong thư mục `server` để cài vào môi trường riêng của máy dựng. Xem [cách nâng cấp từ bản Python](server/README.md#bật-dựng-phim).

## Giao việc từ Telegram

[Server Telegram tùy chọn](server/README.md) chạy trên máy đã đăng nhập Codex bằng ChatGPT. Bot tự nạp menu lệnh cho chủ bot. Nhắn riêng để trò chuyện, dùng `/model` để chọn model, gửi `/story` kèm ý tưởng để viết kịch bản, rồi dùng `/video Dựng theo kịch bản trên` khi đã bật dựng phim. Sau khi nhận việc dựng phim, bot chỉ gửi một MP4 đã duyệt, không kèm chú thích hay tin tiến độ. Nếu sửa vẫn chưa đạt, bot [tự đổi phương án](server/README.md#tự-đổi-phương-án-dựng) và dựng lại dưới cùng mã việc. Mặc định một việc được thử tối đa ba phương án, dùng chung [giới hạn thời gian, dung lượng và số lượt gọi agent](server/OPERATIONS.md). Mỗi lượt có thể dùng thêm hạn mức Codex. Dùng `/queue` để xem trạng thái hoặc `/cancel 12` để dừng việc số 12. Mặc định tính năng dựng phim được tắt.

Gửi một ảnh có chú thích `/video Dựa vào đoạn chat trong ảnh, dựng một phim hài 30 giây` hoặc trả lời ảnh của bạn bằng `/video` kèm đề bài. Mặc định dùng giọng Adam. Có thể ghi “đọc bằng tiếng Anh” ngay trong chat. Xem [ví dụ với ảnh và lựa chọn ngôn ngữ](server/README.md#dựng-phim-từ-ảnh).

Từ server 0.12, `/story` và `/video` mặc định [tự tra cứu và kiểm chứng](server/README.md#tự-tra-cứu-và-kiểm-chứng) khi cần dữ kiện công khai, kể cả khi bạn không gửi đường dẫn. Nếu phát hiện thông tin sai, cũ hoặc thiếu căn cứ khi duyệt phim, bot có thể tìm thêm nguồn rồi dựng lại. Với máy đã cài bản cũ, [kiểm tra `VIDEO_RESEARCH` trước khi khởi động lại](server/README.md#nâng-cấp-server).

Agent [lập phương án cho từng phim](server/README.md#chọn-phong-cách), tự thiết kế hoặc phối hợp phong cách, chọn kỹ thuật theo từng cảnh và có thể nhờ chuyên gia hoặc tạo ảnh. Xem [cách giới hạn công cụ và mức suy luận](server/README.md#quyền-công-cụ-và-mức-suy-luận). Dùng `/profile` để chọn cố định hoặc `/profile auto` để bật lại chế độ tự chọn. Mỗi người có lựa chọn riêng, kể cả sau khi khởi động lại. Ví dụ, `/profile storytime` chọn phong cách kể chuyện, `/video --profile cinematic Kể chuyện về chuyến tàu cuối ngày` chỉ đổi một lần và `/profile default` khôi phục mặc định.

Ví dụ, thay mã bằng số trong `/queue` của bạn khi dùng lại kịch bản hoặc sửa phim đã gửi.

- `/story Viết kịch bản 45 giây giải thích vì sao Mặt Trăng luôn quay cùng một phía về Trái Đất.`
- `/video Giải thích https://github.com/philngt/contextd cho lập trình viên mới, tự chọn cách kể.`
- `/video --story 12 Không lời, chỉ giữ tiếng động.`
- `/video --edit 15 Giữ tạo hình và âm thanh, đổi góc máy ở cảnh cuối.`

Từ server 0.7, chủ bot có thể [thêm thành viên](server/README.md#quản-lý-thành-viên). Người được mời nhắn riêng `/id` cho bot. Chủ bot dùng `/adduser 123456789` để cấp quyền chat và viết kịch bản hoặc `/adduser 123456789 video` để cho phép cả dựng phim. Dùng `/users` để xem quyền, `/removeuser 123456789` để thu hồi. Thay số ví dụ bằng ID người được mời.

Từ server 0.5, bạn có thể tiếp tục trò chuyện và viết kịch bản trong lúc bot dựng phim. Xem [hai hàng chờ](server/README.md#hàng-chờ-và-tiến-độ) bằng `/queue`, hủy riêng bằng `/cancel 12` hoặc chạy lại việc lỗi bằng `/retry 12`. Bot duy trì tín hiệu đang nhập khi xử lý và chuyển sang đang tải video khi gửi phim.

Bot chọn khung hình theo thời gian, thay đổi hình ảnh và mốc quan trọng. Phiên duyệt độc lập có thể yêu cầu trích thêm hình trước khi quyết định sửa. Một phiên khác đối chiếu với yêu cầu, kịch bản gắn theo mã, lời đọc và thông tin nguồn có sẵn. Có thể kiểm tra riêng một MP4 ngoại tuyến bằng `cd server && npm run check:video -- --file /path/to/film.mp4`. Xem [cách chọn model duyệt, chỉnh ngưỡng và giới hạn lượt sửa](server/README.md#duyệt-hình-và-sửa-cảnh).

Với nhân vật người, agent có thể dựng [bàn tay và tay áo theo tư thế](plugins/video-engine/skills/make-video/references/character-hand.md), kiểm tra [bên tay, độ bám và hướng mắt trong 3D](plugins/video-engine/skills/make-video/references/grip-checks.md). Khi duyệt động tác cầm, phiên đọc hình phải xác nhận cả bàn tay và tiếp xúc với vật ở cùng một khung.

Agent chọn 2D, 2.5D hoặc 3D cho từng cảnh. [Forma, BoneDry và Blender](plugins/video-engine/skills/make-video/references/scene-models.md) hỗ trợ tạo hình, diễn xuất và dựng khung hình trên CPU. Cài [bộ mô hình tùy chọn](server/README.md#forma-bonedry-và-blender) để dùng qua Telegram. Các cảnh 2D và 2.5D thuần lớp vẫn chạy khi chưa cài bộ này.

Có thể cài [Three.js trên CPU](server/three/README.md) bằng `cd server && npm run setup:three` để dựng phối cảnh và vật thể ít mặt mà không cần GPU. Với đề bài cần biểu cảm 2D, agent vẫn có thể dùng Cairo hoặc công cụ khác. Bản cơ bản chạy trên Node.js nhánh 22 từ 22.22.0 hoặc Node.js từ 24.2.0, không cần gói npm bổ sung hay cổng mạng vào. Xem [cấu hình bot và cách chạy nền](server/README.md) để thiết lập token, ID chủ bot và quyền dựng phim.

## Khi cần dẫn dắt từng bước

Từ bản 1.3, bạn có thể thêm **“Dẫn dắt từng bước”** vào đề bài trên cả ba công cụ. Agent cũng tự dùng [hướng dẫn này](plugins/video-engine/skills/make-video/references/guided.md) khi gặp nhiều ý rời, chưa biết thể hiện một quyết định bằng hình, bị mất ngữ cảnh hoặc sửa lặp lại một lỗi.

> Dẫn dắt từng bước. Chỉ viết storyboard 15 giây về cách một người kiểm chứng kết quả phân loại của AI. Dùng nhân vật hoạt hình, không lời, không chữ.

Ví dụ, máy đọc nhãn bưu kiện và báo một chấm. Kính lúp cho thấy một phần nhãn bị sợi dây che. Nhân vật vén dây, để lộ chấm thứ hai rồi quét lại chính kiện đó. Máy báo hai chấm và đưa kiện vào đúng khay. Khán giả thấy việc kiểm chứng ngay cả khi bỏ đèn báo xanh.

Agent giữ lại mục tiêu và ràng buộc, bắt đầu từ kết quả cần thấy, thử hai cách kể khi bí rồi làm cảnh khó trước. Mỗi lần sửa, agent kiểm tra một nguyên nhân và giữ các phần đã đạt. Nếu đổi phiên, agent đọc trạng thái cuối trong hồ sơ để tiếp tục. Bạn chỉ cần duyệt từng bước khi muốn.

Nếu chỉ cần nhận xét, gửi phim và yêu cầu “Góp ý video này theo mốc thời gian”. Agent giữ nguyên tệp. Khi có bản dựng, agent có thể thử tắt tiếng, ẩn chữ giải thích hoặc bỏ nhân vật trên bản tạm. Phần chỉ suy luận được ghi riêng. Có thể dùng [các đề kiểm thử đạo diễn](evals/direction.md) để so sánh kết quả giữa các model.

## Khi agent khó hình dung không gian

Từ phiên bản 1.1, agent tự áp dụng [hỗ trợ không gian](plugins/video-engine/skills/make-video/references/contracts/spatial.md) cho cảnh có tiếp xúc, chuyển giao, che khuất, đổi góc máy hoặc khi không đọc được ảnh. Bạn cũng có thể yêu cầu trực tiếp.

> Bật hỗ trợ không gian. Dựng cảnh một bạn nhấc chiếc cốc rồi đặt lên kệ. Kiểm tra tay giữ đúng quai trong suốt chuyển động và đáy cốc chạm kệ khi buông.

Agent chia hành động theo mốc, dựng thử bằng hình đơn giản rồi tự viết [phép đo theo khung hình](plugins/video-engine/skills/make-video/references/spatial-checks.md) trong dự án. Ví dụ, hai tư thế đầu và cuối có thể đúng dù tay tuột khỏi quai giữa đường. Vì vậy agent kiểm tra cả khoảng cầm, ghi sai số lớn nhất và thời điểm lỗi, sửa rồi đo lại sau khi thêm chi tiết và camera.

Với mỗi vai, agent dựng thử dáng và nét mặt trước khi làm phim. [Bộ điểm vẽ mặt](plugins/video-engine/skills/make-video/references/character-face.md) giữ tỷ lệ riêng khi quay đầu, đổi hướng nhìn, khép mí và đổi biểu cảm. [Cách vẽ tay áo](plugins/video-engine/skills/make-video/references/character-rig.md#vẽ-khối-liên-tục) hợp các đoạn tay trước khi viền để tránh lộ khớp tròn. Hai công cụ chỉ dùng thư viện chuẩn Python. Với công cụ dựng khác, agent có thể tính hình học tương đương.

Khi thấy toàn thân, agent [dựng dáng từ chân trụ qua hông đến vai và tay](plugins/video-engine/skills/make-video/references/character-body.md). Có thể [đo từng đoạn tay chân và độ trượt](plugins/video-engine/skills/make-video/references/body-checks.md) trước phép chiếu, kể cả khi vạt áo che khuất đầu gối. Bản dựng được so theo tỷ lệ riêng của từng vai.

Với nhân vật 2D, [bộ tính khớp](plugins/video-engine/skills/make-video/references/character-rig.md) có sẵn chuyển động ngồi, ngả lưng, tựa gối và ngồi dậy. Với mô hình khác, agent có thể dùng riêng phép giới hạn góc cổ và cổ tay, chống cẳng tay và đo khoảng hở của từng điểm tựa. Khi thay đổi mô hình, chạy `python3 -B -m unittest discover -s evals` từ thư mục gốc.

Bạn có thể đọc [phiếu cảnh](plugins/video-engine/skills/make-video/assets/shot.md) hoặc chạy [ba ca kiểm tra](evals/spatial.md) trên model mình sử dụng. Kết quả hình học không đánh giá được toàn bộ chất lượng mỹ thuật. Nếu không thể xem ảnh, agent cần nêu rõ giới hạn này.

## Contract hướng dẫn agent quyết định gì?

| Giai đoạn | Câu hỏi phải trả lời |
| --- | --- |
| [Ngữ cảnh](plugins/video-engine/skills/make-video/references/contracts/context.md) | Ai sẽ xem, họ cần hiểu gì, nguồn nào đáng tin và thế nào là đạt? |
| [Kịch bản](plugins/video-engine/skills/make-video/references/contracts/story.md) | Câu chuyện thể hiện ý chính ra sao? Phần nào là minh họa? |
| [Kể chuyện](plugins/video-engine/skills/make-video/references/contracts/storytelling.md) | Câu hỏi nào giữ người xem ở lại và đoạn kết trả lời bằng cách nào? |
| [Đạo diễn](plugins/video-engine/skills/make-video/references/contracts/direction.md) | Cần thấy và nghe điều gì, vào thời điểm nào? |
| [Nguyên nhân và kết quả](plugins/video-engine/skills/make-video/references/contracts/visual-causality.md) | Khán giả thấy bằng chứng gì sau khi nhân vật hành động? |
| [Góc máy](plugins/video-engine/skills/make-video/references/contracts/cinematography.md) | Khi nào cần thấy toàn cảnh, khi nào cần thấy chi tiết? |
| [Diễn xuất](plugins/video-engine/skills/make-video/references/contracts/character-acting.md) | Dáng người, ánh mắt và phản ứng bộc lộ quyết định nào? |
| [Âm thanh](plugins/video-engine/skills/make-video/references/contracts/sound-design.md) | Âm thanh nào giúp nhận ra sự kiện và phải khớp với lúc nào? |
| [Tránh cảm giác trình chiếu](plugins/video-engine/skills/make-video/references/contracts/anti-slideshow.md) | Đoạn nào có thể thay bằng một hình tĩnh mà chẳng mất thông tin? |
| [Góc nhìn khán giả](plugins/video-engine/skills/make-video/references/contracts/audience-review.md) | Khi bỏ lời, chữ hoặc nhân vật, khán giả còn hiểu được gì? |
| [Không gian](plugins/video-engine/skills/make-video/references/contracts/spatial.md) | Vật nào đang giữ hoặc đỡ vật nào? Điểm nào phải luôn nhìn thấy? |
| [Tiêu chí chất lượng](plugins/video-engine/skills/make-video/references/contracts/quality-profile.md) | Chi tiết nào cần đọc được, mức nào cần đạt ở bản nháp và bản giao? |
| [Mỹ thuật](plugins/video-engine/skills/make-video/references/contracts/art-direction.md) | Nét vẽ, ánh sáng và màu nào dẫn mắt đến hành động? |
| [Mẫu nhân vật](server/README.md#tạo-mẫu-nhân-vật-trước-khi-dựng-phim) | Bot duyệt tư thế thử và đối chiếu mô hình với phim như thế nào? |
| [Tạo hình](plugins/video-engine/skills/make-video/references/contracts/character-design.md) | Làm sao nhận ra cùng một nhân vật ở các góc khác nhau? |
| [Chuyển động](plugins/video-engine/skills/make-video/references/contracts/motion-design.md) | Khi nào vật tăng tốc, chạm và dừng? |
| [Liên tục giữa các cảnh](plugins/video-engine/skills/make-video/references/contracts/scene-continuity.md) | Điều gì phải được giữ qua điểm cắt? |
| [Chọn công cụ](plugins/video-engine/skills/make-video/references/contracts/renderer-selection.md) | Khi nào dùng hình 2D, Three.js hoặc Blender? |
| [Duyệt hình](plugins/video-engine/skills/make-video/references/contracts/visual-review.md) | Xem bản nháp không kèm kịch bản thì hiểu được gì? |
| [Sửa cảnh](plugins/video-engine/skills/make-video/references/contracts/repair-loop.md) | Lỗi xảy ra ở mốc nào và làm sao kiểm tra lại sau khi sửa? |
| [Triển khai](plugins/video-engine/skills/make-video/references/contracts/implementation.md) | Mã nào cần sinh cho chuyển động, giọng đọc, âm thanh và xuất phim? |
| [Nghiệm thu](plugins/video-engine/skills/make-video/references/contracts/delivery.md) | Bản xuất thực tế có đáp ứng yêu cầu về nội dung, hình ảnh, âm thanh và thời lượng không? |

Đây là các hướng dẫn Markdown để agent đọc và tự kiểm tra. Khi cần hình ảnh mới như một chiếc đồng hồ cát, agent có thể tự lập trình đường viền thủy tinh, dòng cát và chuyển động camera trong dự án. Không phải đăng ký thêm loại đối tượng hay sửa plugin.

### Mỗi phim có không gian riêng

Mặc định agent tạo `projects/<id>/` trong thư mục làm việc. [Mẫu film.md](plugins/video-engine/skills/make-video/assets/film.md) giữ ngữ cảnh, diễn biến, lựa chọn kỹ thuật, lệnh chạy lại và kết quả kiểm tra. Mã nguồn, phụ thuộc và bản xuất thuộc về phim. Agent chọn cách tổ chức tệp theo độ phức tạp. Sau khi dựng, hãy dùng lệnh đã ghi trong hồ sơ của chính phim đó.

Với Codex, Claude Code và Antigravity, agent [xét mục đích kể chuyện và cách diễn đạt](plugins/video-engine/skills/make-video/references/contracts/profile-selection.md) để tự thiết kế, kết hợp hoặc dùng một trong [năm mẫu](plugins/video-engine/skills/make-video/assets/visual-profiles.json). Bạn có thể chỉ định trực tiếp bằng mã hoặc mô tả trong đề bài. Có `slice-of-life` (đời thường), `editorial` (báo chí), `storytime` (kể chuyện), `paper-cutout` (giấy cắt) và `cinematic` (điện ảnh).

Khi thiếu căn cứ để chọn, dùng `slice-of-life`. Phương án dự phòng dùng hoạt hình 2.5D, [giọng Adam và ngôn ngữ theo cuộc trò chuyện](plugins/video-engine/skills/make-video/assets/default-profile.json) và MP4 ngang Full HD 30 fps. Thêm chút cà khịa tình huống bằng diễn xuất hoặc câu chốt khi phù hợp. Giữ giọng nghiêm túc với chủ đề nhạy cảm. Yêu cầu cụ thể được ưu tiên. Agent có thể thay công cụ, tỷ lệ khung hình, cách vẽ hoặc bỏ lời đọc theo đề bài.

Việc soạn hồ sơ không cần Python. Để dựng phim, cần môi trường có quyền chạy mã và cài các phụ thuộc được chọn. Nên có Python 3.12, FFmpeg và ffprobe. Bộ [tạo giọng VieNeu](plugins/video-engine/skills/make-video/references/vieneu.md) dùng bản Rust v0.2.8 dựng sẵn và mô hình Q8 trên CPU. Python chuẩn hóa văn bản, Rust tạo lời đọc ngoại tuyến ở 48 kHz. Có thể chọn lại bộ đọc Python ONNX. Mã dựng hình, đồng bộ và phối âm do agent viết theo từng phim.

## Dùng plugin ở repo khác

Cài một lần từ GitHub bằng lệnh cho công cụ bạn sử dụng. Sau đó mở phiên mới trong thư mục muốn tạo phim.

**Codex CLI**

```bash
codex plugin marketplace add philngt/video-engine
codex plugin add video-engine@philngt-video
```

**Claude Code CLI**

```bash
claude plugin marketplace add philngt/video-engine
claude plugin install video-engine@philngt-video
```

Với Claude Code, tên lệnh của plugin đã cài là `/video-engine:make-video`. Để thử Codex hoặc Claude Code bằng bản clone cục bộ, thay `philngt/video-engine` trong lệnh thêm nguồn bằng đường dẫn tuyệt đối tới thư mục gốc repo.

**Google Antigravity CLI (`agy`)**

```bash
agy plugin install https://github.com/philngt/video-engine
agy plugin list --json
```

Kiểm tra `video-engine` có `enabled: true` và danh sách `skills` chứa `make-video`. Mở `agy` ở dự án muốn làm phim và thử lời nhắc sau.

> /make-video Viết storyboard 30 giây giải thích dự án trong thư mục hiện tại. Bật hỗ trợ không gian. Dừng ở storyboard, chưa viết mã.

[Manifest Antigravity](.antigravity-plugin/plugin.json) trỏ thẳng tới thư mục chứa quy trình chung. Nếu muốn cài từ bản clone, chạy `agy plugin install ./plugins/video-engine` tại thư mục gốc thay cho lệnh cài từ GitHub. Cách này chỉ cài [gói dùng chung](plugins/video-engine/), không kèm ba lời nhắc gợi ý của bản cài từ URL gốc.

Cả ba công cụ lưu phim ở thư mục làm việc. Không cần dịch vụ điều phối hay MCP server riêng.

## Chuyển từ bản cũ

Bộ dựng dùng bốn tệp JSON, các ví dụ và bài kiểm thử cũ được giữ trong [legacy/](legacy/). Để dựng một dự án cũ tại `projects/<id>/`, sao chép nguyên thư mục dự án vào `legacy/projects/<id>/` nếu chưa có, rồi chạy lệnh V1 từ `legacy/`. Bản dựng cũ ở `build/` vẫn nằm nguyên chỗ. Quy trình mới không cần chạy `bootstrap.py` hoặc `video.py`.
