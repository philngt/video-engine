# Đối chiếu dữ kiện trước khi xuất phim

Studio và bot tài liệu dùng cùng bộ kiểm tra. Mỗi cảnh giữ mã riêng. Một dữ kiện cần đường dẫn nguồn hợp lệ và đoạn trích khớp với bản ghi được cấp. Yêu cầu số nguồn và nguồn sơ cấp còn phụ thuộc vào chiến lược của cảnh.

Từ thư mục `server/`, chạy thử ngoại tuyến với tập mẫu.

```sh
node documentary/studio.mjs plan documentary/examples/evidence.json
node --test test/documentary-claims.test.mjs test/documentary-publication.test.mjs
```

## Đọc kết quả

Trong `publication.surfaces`, trường `field` chỉ rõ vị trí xuất hiện. Với mỗi số được đối chiếu, `scene` là mã cảnh chứa căn cứ, `quote` là vị trí tính từ 0 trong danh sách `support` của cảnh. Mở `entries` trong `evidence.json` để xem trích đoạn, mã nguồn và thời gian. Ví dụ ở tập MOXIE, số lần vận hành và lượng oxy ở cảnh `test` cùng dựa trên `support[0]`.

| Vị trí | Phạm vi đối chiếu |
| --- | --- |
| Lời, phụ đề có mốc, chữ trên hình, biểu đồ | Căn cứ của chính cảnh đó |
| Tên chương | Căn cứ thuộc các cảnh trong chương |
| Tên tập, chữ ảnh bìa, mô tả | Căn cứ thuộc các cảnh trong tập |
| Tên Short | Kiểm tra sơ bộ khi lập kế hoạch. Sau khi ghép, chỉ xét những cảnh giao với khoảng cắt thật, kể cả khi dùng lại tên tập. |

Bản kế hoạch dùng `timing: planned`. Sau ghép, báo cáo nội bộ trong `evidence.json` dùng `timing: measured`. Nguồn công khai vẫn dùng bảng mã và URL. Giữ các ghi chú thẩm định và báo cáo chi tiết trong thư mục riêng.

## Cách viết để máy đối chiếu được

- Giữ chữ số và đơn vị trong lời gốc. Chỉ chuyển thành chữ ở đầu vào TTS. Giữ nguyên cách viết dấu phân nhóm hàng nghìn theo nguồn. Máy phân biệt `1.500` với `1,500`, `MW` với `mW`, `MW` với `MWh` và `%` với điểm phần trăm.
- Viết rõ mỗi nhóm, thời điểm, chiều thay đổi và giá trị trong cùng mệnh đề. Chép đủ ngữ cảnh. Khi ghi số trên biểu đồ, đối chiếu cả nhãn tương ứng. Nếu có nhiều đơn vị tương đương, dùng đúng đơn vị của trích đoạn để tránh phải tự quy đổi.
- Với giả thuyết, bắt đầu lời bằng điều kiện rõ như “Nếu…”, “Giả sử…”, “Liệu…” hoặc “What if…”. Trong tiêu đề và mô tả, chỉ dùng con số giả định khi đã nêu điều kiện và có tình huống tương ứng trong phim. Khi phần thật và giả định dễ nhầm, tách thành hai đoạn.
- Nếu gặp lỗi `VIDEO_PLAN`, tìm trường được nêu trong thông báo rồi sửa lời, hình, tên tập hoặc phần trích dẫn. Khi không có căn cứ, bỏ chi tiết. Giữ dữ kiện và giả thuyết đúng phạm vi.

## Giới hạn

Bộ đối chiếu xác định một số sai lệch định lượng tiếng Việt và tiếng Anh bằng quy tắc. Nó có thể từ chối cách diễn đạt tương đương. Nó cũng có thể bỏ sót tên riêng, số viết bằng chữ, câu phức, đơn vị lạ, mệnh đề thiếu điều kiện hoặc sai nghĩa định tính. Mảng `measurements` rỗng chỉ cho biết chưa phát hiện lượng cần đối chiếu ở trường đó.

Bot còn có một phiên độc lập đọc đề cương và bản ghi nguồn. Studio dựa vào người biên tập để duyệt nghĩa. Bản ghi do người dựng cung cấp cần được so lại với tài liệu gốc. Việc kiểm tra văn bản của hình dựa trên dữ liệu và chỉ dẫn đã khai báo. Khi duyệt phim, xem lại chữ thật trên khung hình, nghe số sau phối, kiểm tra nội dung cắt dọc và bảo đảm nhãn giả thuyết còn rõ khi trích riêng một đoạn.
