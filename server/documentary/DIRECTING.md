# Từ chiến lược đến khung hình

Studio giữ nguyên danh sách cảnh khi tập chưa khai báo phương án. Với tập có các phương án đã viết sẵn, Studio chọn hình theo chiến lược hiện hành rồi kiểm tra lại dữ kiện, thời lượng, điều kiện dùng tư liệu và trạng thái nối cảnh.

## Dựng đối chiếu

Chạy từ thư mục `server/`, dùng hai thư mục xuất riêng.

```sh
node documentary/studio.mjs render documentary/examples/dispatch.json --draft --out build/sodo
node documentary/studio.mjs render documentary/examples/dispatch.json --draft --strategy documentary/examples/dispatch-cinematic.json --out build/phongmay
```

[Mẫu chuyển ca](examples/dispatch.json) dùng sơ đồ và nhật ký khi giữ nguyên mặc định. Với [chiến lược điện ảnh](examples/dispatch-cinematic.json), một tác vụ rời tủ máy, đi qua đường truyền, kích hoạt tủ máy còn lại rồi hiện xác nhận. Mẫu dùng bộ dựng `dispatch` với `data.stage` là `transfer` hoặc `complete`. [Tập MOXIE](examples/evidence.json) cũng cho phép dùng cùng chiến lược để chọn hình minh họa `oxygen` với hai giai đoạn `test` và `scale`. Thiết bị cách điệu nhằm giải thích kết quả và câu hỏi về việc mở rộng quy mô. Các mô hình dựng thêm là giả thuyết, không mô tả một cơ sở thật.

Có thể thay `render` bằng `plan` để xem trước lựa chọn trong `direction.beats` mà chưa cần dựng.

## Viết một phương án

```json
{
  "id": "transfer",
  "when": {"visual.profile": "cinematic"},
  "visual": {"kind": "dispatch", "data": {"stage": "transfer"}},
  "focus": [0.66, 0.28, 0.18, 0.43]
}
```

- Mỗi phần tử của `shot.variants` có mã `id` riêng, tối đa 12 phương án cho một cảnh. `base` dành cho hình gốc. Không có phương án khớp thì giữ hình gốc. Nhiều phương án cùng khớp sẽ dừng lập kế hoạch.
- Trong `when`, mọi điều kiện đều cần khớp chính xác với chiến lược đã kế thừa tới cảnh. Dùng tên trường dạng `nhóm.trường` thuộc `audience`, `content`, `narrative`, `visual`. Có thể dùng `trial` với mã đề xuất phản hồi đang có hiệu lực tại cảnh. Chỉ dùng đề xuất để chọn phương án đã chuẩn bị sẵn. Việc chọn phương án chưa xác nhận hiệu quả với khán giả. Cờ `--trial` của Studio vẫn là xác nhận riêng của người dựng.
- `visual` thay trọn bộ trường hình gồm `kind`, `title`, `data`, `asset`, `offset`. Không được đổi mã cảnh, lời, nhãn, nguồn, thời lượng hay tên giọng trong phương án. Trường `focus` tùy chọn thay vùng cần quan sát. Gán nhãn dữ kiện chính xác cho cảnh gốc trước khi thêm phương án.
- Chọn lại hình khác làm mất hiệu lực cảnh đã dựng tương ứng. Dùng `render` để dựng lại trước khi chạy `--assemble`. Thay đổi yêu cầu duyệt và vùng quan sát giữ được bộ nhớ đệm hình nhưng vẫn chạy lại kiểm tra bản ghép.

## Theo dõi hành động và trạng thái

Ngay khi có một cảnh dùng `beat` hoặc `variants`, **tất cả các cảnh** của tập cần có `beat` để tránh khoảng trống ở điểm cắt hoặc sang chương mới.

- `action` ghi điều khán giả nhìn thấy, `effect` ghi dấu hiệu kết quả. Dùng hai câu khác nhau.
- `before` và `after` đều mô tả bốn trường bằng chuỗi ngắn. `cast` ghi nhân vật và nhận diện. `props` ghi trạng thái vật đang tác động. `space` ghi không gian. `light` ghi ánh sáng. Dùng giá trị tường minh như “không người” khi không có nhân vật.
- Ít nhất một trạng thái phải đổi trong cảnh. Nếu chủ động giữ hình để khán giả đọc hoặc quan sát, ghi lý do trong `hold` và giữ nguyên trạng thái. Đầu cảnh sau phải khớp cuối cảnh trước. Với bước nhảy thời gian hoặc địa điểm, nêu rõ lý do trong `transition` của cảnh sau.
- `focus` gồm bốn số theo tỷ lệ khung hình, lần lượt là mép trái, mép trên, rộng và cao. Giữ vùng trong dải từ 18% đến 73% chiều cao để loại vùng nhãn và phụ đề. Vùng rộng ít nhất 6%, cao ít nhất 8%. Chọn chi tiết có hệ quả rõ nhất, tránh chỉ chọn chữ hoặc chuyển động nền.
- Khi cắt giữa hai góc máy cố định có chi tiết cần giữ y nguyên, đặt `anchor` ở cảnh sau, trong `beat` hoặc phương án được chọn. Dùng cùng quy cách vùng như `focus`. Studio đối chiếu vùng đó giữa khung cuối cảnh cũ và khung đầu cảnh mới. Khi hơn 10% số điểm trong vùng thay đổi rõ, cần kiểm tra lại điểm nối trước khi đóng gói. Bỏ `anchor` nếu chủ động đổi góc máy hoặc thời gian.

## Nghiệm thu

Studio giải mã tệp phim đã ghép, thu nhỏ thành lưới sáng 96 × 54. Mốc đầu, giữa và cuối theo khung hình thực của từng cảnh được đối chiếu trong vùng đã chọn. Độ sáng đổi trên 18 mức được tính là có thay đổi. Với cảnh có kết quả, khi ít hơn 1% số điểm đổi giữa đầu và cuối, Studio dừng trước khi đóng gói và ghi `picture-rejection.json`. Bản đạt kiểm tra kỹ thuật có `picture-qa.json` gắn mã SHA-256 của bản phim, thời điểm, vùng đo, tỷ lệ thay đổi và lựa chọn theo chiến lược. Các hồ sơ này để người dựng kiểm tra nội bộ. `production.json` có `elapsedMs` đo thời gian thực của lần chạy trên máy này, bao gồm cả lúc chờ công cụ.

**Vẫn cần duyệt nội dung trên phim.** `semanticReview` luôn ghi `required`. Máy kiểm tra khai báo nối cảnh và độ thay đổi sáng, chưa tự nhận diện đúng nhân vật, hiểu quan hệ nhân quả hay đánh giá độ tự nhiên. Khi thấy cảnh báo, hãy xem lại dấu hiệu kết quả, vùng đo, mốc cắt và mục đích giữ hình. Đối chiếu khung cuối với khung đầu tiếp theo, kiểm tra tay cầm, chân trụ, hướng nhìn, đạo cụ, màu sáng và không gian. Duyệt cả khi tắt tiếng. Giữ rõ điều kiện giả thuyết khi trích đoạn.
