# Vận hành thử một loạt năm tập

Chạy các lệnh từ `server/`. Giữ riêng thư mục bản phát hành, báo cáo kênh và tệp cấu hình. Không đưa dữ liệu người xem vào mã nguồn. Các bước lập lịch và dựng không tự đăng video.

## Giới hạn một việc dựng trên Telegram

Một mã việc có tối đa **3 phương án**, **180 phút** tính từ lúc bắt đầu, **8.192 MiB** tệp dự án và **200 lượt gọi agent** theo mặc định. Các lần đổi phương án tự động dùng chung ngân sách, kể cả khi bot khởi động lại. Mỗi phương án còn chịu giới hạn thời gian riêng, mặc định 90 phút. Khi cả chiến lược và máy chủ đặt số phương án, bot dùng giới hạn chặt hơn.

- Kiểm tra [các biến cấu hình](README.md#tự-đổi-phương-án-dựng) trước khi bật dựng phim. Dùng `/queue` để xem trạng thái và mức sử dụng của các việc đã kết thúc, gồm số phương án, lượt gọi, thời gian từ lúc bắt đầu, tổng thời gian chờ trong hàng đợi và dung lượng đỉnh quan sát được. Thời gian chờ khi đổi phương án cũng nằm trong tổng thời gian tính từ lần chạy đầu tiên. Khi chạm giới hạn, bot giữ nguyên các điều kiện duyệt. Chỉ dùng `/retry <mã>` khi muốn mở việc mới với ngân sách mới.
- Bot kiểm tra tổng kích thước tệp trong các thư mục dựng còn lại của việc mỗi 5 giây và trước khi gửi. Máy vẫn có thể dùng vượt mức giữa hai lần đo. Đặt hạn ngạch ổ đĩa riêng nếu cần giới hạn cứng. Số lượt gọi chỉ đếm yêu cầu từ bot đến agent. Chi phí token, tác vụ con và dịch vụ ngoài cần theo dõi riêng.
- Các giới hạn trên áp dụng cho bot. Khi chạy Studio bằng CLI, chủ máy tự phân bổ thời gian, tài nguyên và số tiến trình.

## Lập lịch năm tập

```sh
npm run --silent season -- --input strategy/season.example.json
```

[Mẫu](strategy/season.example.json) dùng số liệu giả lập và cho lịch năm tập với tổng dự kiến 575 phút biên tập. Để lập lịch thật, sao chép mẫu ra thư mục riêng, nhập số đếm thật rồi bỏ `synthetic: true`. Lấy `prior` và `current` từ hai kỳ liên tiếp có cùng độ dài, phạm vi và đơn vị đo. Dùng cùng cách đo cho các đề tài. Ghi ngày quan sát `observedAt`, đường dẫn `source`, câu hỏi biên tập và thời gian ước tính `minutes` cho mỗi đề tài. Lệnh chỉ xếp hạng dữ liệu đã nhập. Người biên tập tự kiểm tra số đếm, độ mới và [nguồn chứng minh nội dung](documentary/EVIDENCE.md).

Khi đã có lịch sử, có thể thêm `--history` và `--strategy`. Tên kênh cần khớp lịch sử. Các đường dẫn dưới đây là ví dụ cho một thư mục riêng của chủ kênh.

```sh
npm run --silent season -- --input /srv/video/topics.json \
  --history /srv/video/build/channel-history.json --strategy /srv/video/strategy.json \
  --out /srv/video/season.json
```

- `selected` ưu tiên tín hiệu đang tăng, quy mô và độ mới. `deferred` nêu lý do hoãn, chẳng hạn trùng đề tài, số quan sát quá ít, quá cũ, hết suất hoặc vượt `minutesAvailable`. Bộ lọc trùng dựa trên mã và tiêu đề chuẩn hóa, vẫn cần kiểm tra đề tài gần nghĩa.
- `publishOn` là ngày dự kiến. Khi `refreshBeforeRelease` bật, cập nhật tín hiệu trước khi quyết định. `measureOn` là ngày cuối trong kỳ đo tính cả ngày đăng. Nếu đổi ngày đăng, đo theo ngày thực tế.

## Chia cảnh cho nhiều tiến trình

Các tiến trình tin cậy cần chung dự án, cùng phiên bản công cụ, mô hình và thư mục POSIX hỗ trợ tạo thư mục khóa nguyên tử. Chọn một `--root` mới cho mỗi kế hoạch. Dưới đây là ví dụ [dựng cảnh chuyển ca](documentary/DIRECTING.md) với hai phần việc.

```sh
npm run farm -- init documentary/examples/dispatch.json --root build/dispatch-test --count 2 --draft
```

Mở hai cửa sổ dòng lệnh ở `server/` và chạy cùng lệnh dưới đây ở mỗi cửa sổ. Mỗi tiến trình nhận một phần đang trống và tiếp tục nhận việc khi còn phần chưa có người dựng.

```sh
npm run farm -- work documentary/examples/dispatch.json --root build/dispatch-test
```

Khi `status` báo `pending` rỗng, ghép các cảnh đã kiểm tra. Bản nháp nằm trong `build/dispatch-test/draft/`. Với bản phát hành, khởi tạo thư mục mới và bỏ `--draft`.

```sh
npm run farm -- status documentary/examples/dispatch.json --root build/dispatch-test
npm run farm -- assemble documentary/examples/dispatch.json --root build/dispatch-test
```

- Chọn `--count` từ 1 đến số cảnh, tối đa 128 phần. Khác với số phần, `--workers` giới hạn số luồng dựng trong từng tiến trình. Tính tổng mức sử dụng CPU và bộ nhớ trước khi mở thêm tiến trình.
- Nếu dùng `--strategy`, `--history`, `--series`, truyền cùng giá trị cho cả bốn lệnh. Giữ nguyên dự án, tư liệu, kênh và lịch sử trong lúc dựng. Khi đổi đầu vào hoặc môi trường, khởi tạo thư mục khác.
- Sau lỗi thông thường, chạy lại `work` để nhận phần chưa xong. Nếu máy tắt đột ngột, khóa `.lock-<số>` hoặc `.assembling` có thể còn sót. Chỉ dọn đúng khóa đó khi đã xác minh tiến trình giữ khóa dừng hẳn trên mọi máy. Nếu chưa chắc, dùng thư mục mới. Bước ghép từ chối cảnh thiếu hoặc sai dữ liệu lưu.

## Đánh giá sau phát hành

1. Chọn một mục tiêu trước khi làm năm tập. Ví dụ, giữ độ dài tương đương và thử đưa hành động chính lên đầu phim. Đo mức giảm trong 30 giây đầu, ghi riêng thay đổi về chủ đề hoặc ảnh bìa. Thử một thay đổi mỗi lần khi có thể.
2. Rà soát [hình và chuyển cảnh](documentary/DIRECTING.md), nghe lại giọng Adam, kiểm tra số, đơn vị và phụ đề. Nếu cần chặn phát hành khi chưa đối chiếu lời chứa số bằng mô hình nhận dạng, xem [cấu hình ASR](documentary/MIX.md). [Duyệt và xác nhận thử nghiệm trên bản cuối](documentary/CHANNEL.md#đưa-bản-gốc-lên-youtube) trước khi tải lên.
3. Với mỗi tập, [nhập số liệu thực](documentary/CHANNEL.md) trong cùng số ngày đầu sau đăng. Dùng `--from` bằng `--published-on`, mặc định đo bảy ngày tính cả hai đầu. Ghi ảnh bìa thực tế, phút biên tập và chi phí nếu biết. Chạy lại `index` rồi `season` với ngày `asOf` cập nhật.
4. Đọc `feedback.sampleSize` trước khi so sánh. Chỉ các tập đúng loạt, đủ kỳ đo và qua bộ lọc [chiến lược](strategy/README.md) mới được tính. Xem trung vị CTR theo bố cục trong `layouts`, tỷ lệ xem, mức giảm và `comparisons` cho các thử nghiệm có mốc đo. Ba chỉ số `medianEditMinutesPerMinute`, `medianVndPerMinute` và `medianRenderSecondsPerMinute` lần lượt cho biết phút biên tập, đồng chi phí và giây dựng trên mỗi phút phim khi có dữ liệu. Chỉ số trung vị thiếu dữ liệu có giá trị `null`. Khi chia việc, thời gian trong `production.json` đo lần ghép cuối. Xem thêm `workerMs` của `farm status` để biết tổng thời gian xử lý các phần đã xong. Các tiến trình có thể chạy đồng thời nên tổng này có thể lớn hơn thời gian chờ thực tế.

Năm tập chỉ cho tín hiệu ban đầu. Thời điểm đăng, nguồn truy cập và sức hấp dẫn của đề tài đều có thể làm thay đổi kết quả. Khi thiếu mẫu, giữ nguyên kết luận mở và thu thêm số liệu. Chỉ dùng báo cáo để chọn điều cần thử tiếp theo.
