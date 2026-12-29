# Chuẩn bị tư liệu video cho một tập phim

Chạy từ thư mục `server` trên máy của người vận hành có Node.js, FFmpeg và FFprobe. Chỉ nhập video mà bạn đã xem và có quyền sử dụng. Những lệnh dưới đây tạo bản MP4 chỉ giữ hình, bỏ tiếng và giữ nguyên tệp nguồn. Không đưa khóa vào kịch bản, lệnh Telegram hoặc tệp JSON của phim.

## Nhập video có sẵn ngoại tuyến

```sh
node documentary/stock.mjs local ./lab.mp4 --dir ./film --id lab \
  --author 'Studio A' --license 'Studio A tự quay' --source 'Kho tư liệu Studio A' \
  --tags 'lab,robot'
```

Thay thông tin ghi công mẫu bằng tác giả, giấy phép và nguồn thực tế. Nguồn có thể là URL dùng để ghi công. Lệnh `local` không truy cập URL đó.

## Tìm và chọn video từ [Pexels](https://www.pexels.com/)

Đặt `PEXELS_API_KEY` trong môi trường của tiến trình CLI khi cần tìm kiếm hoặc tải. Đọc [hướng dẫn API](https://www.pexels.com/api/documentation/) và [giấy phép Pexels](https://www.pexels.com/license/) trước khi chọn cảnh. Chú ý hoàn cảnh xuất hiện của người có thể nhận diện, thương hiệu và cách dùng cảnh trong phim.

```sh
node documentary/stock.mjs search 'data center'
```

Kết quả có tối đa 12 video kèm ID, tên tác giả và trang gốc để xem. Chỉ sau khi chọn, thay mã ví dụ dưới đây bằng ID số của video đã duyệt và chạy lệnh tải.

```sh
node documentary/stock.mjs pexels 123456 --dir ./film --tags 'server,infra'
```

CLI đọc lại thông tin từ API Pexels theo ID, lấy bản MP4 có chiều ngang lớn nhất đến 1920 px trên máy chủ được hỗ trợ. Chỉ gửi khóa cho máy chủ API. Từ chối chuyển hướng, URL tải tùy ý, tệp vượt 512 MiB và tệp không có luồng hình hợp lệ. Nếu nhà cung cấp đổi máy chủ hoặc cần chuyển hướng, có thể dùng lệnh `local` với tệp đã được chuẩn bị riêng và đủ thông tin ghi công.

## Dùng kho tư liệu trong tập phim

Mỗi lần nhập thành công thêm một mục vào `film/stock.json` và tạo tệp tương ứng trong `film/stock/`. Lệnh từ chối ID trùng và không ghi đè tệp cũ. Tệp danh mục đặt cạnh `episode.json`. Dùng đường dẫn tương đối từ thư mục của tập phim.

```json
{
  "id": "mot-ngay",
  "title": "Một ngày trong phòng thí nghiệm",
  "catalog": "stock.json",
  "chapters": [{
    "title": "Phòng thí nghiệm",
    "shots": [
      { "id": "open", "kind": "stock", "asset": "lab", "seconds": 3, "offset": 0 },
      { "id": "rack", "kind": "stock", "asset": "pexels-123456", "seconds": 4 }
    ]
  }]
}
```

Dùng đúng mã đã nhập và chọn khoảng thời gian có sẵn trong video. Để tra cứu theo nhãn đã lưu trên máy, chạy `node documentary/studio.mjs search ./film/episode.json server`. Khi dựng, các cảnh được tham chiếu sẽ mang thông tin ghi công vào mô tả tập. Kiểm tra phần ghi công cùng mọi yêu cầu riêng của nguồn trước khi đăng.
