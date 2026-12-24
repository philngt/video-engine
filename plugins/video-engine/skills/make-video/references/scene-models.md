# Mô hình và diễn xuất theo cảnh

Đọc [cách chọn từng cảnh](contracts/scene-selection.md) trước. Chỉ dùng những bước cần thiết. Ví dụ cảnh mở cho thấy lộ trình trên bản đồ có thể dùng 2D. Khi hai người nói chuyện, đưa lớp cửa sổ ra sau và tay áo ra trước trong cảnh 2.5D. Khi máy vòng qua vai lúc chuyển chiếc bình, thử 3D để giữ hai điểm chạm và thứ tự che khuất.

## Chuẩn bị và giới hạn

Trong thư mục tác vụ của bot, kiểm tra `node --version`, `blender --background --factory-startup --disable-autoexec --version` và chạy thử một khung. Máy chủ chỉ xác nhận các tệp và lệnh phía máy chủ. Không suy ra tốc độ, quyền trong sandbox hay chất lượng từ cờ `renderers`. Dùng đường dẫn cục bộ, không tải mã hoặc tài nguyên khi dựng.

- Bot sao chép các cặp đã xác minh vào `model-tools/` trước khi lập phương án. Forma dùng `edge.mjs` với `forma.wasm`. BoneDry dùng `runtime.mjs` với `bonedry.wasm`. Nếu dùng plugin độc lập, chuẩn bị trước một thư mục phẳng tương tự qua bộ cài `server/model-tools.mjs` của kho video-engine. Truyền đường dẫn tường minh cho `createModels(directory)`. Đổi tiền tố `make-video/` bên dưới thành đường dẫn đến thư mục kỹ năng.
- Dùng Forma tạo hình học tham số như thân đồ vật, đầu, tay máy và đạo cụ. Dùng `loft` với nhiều tiết diện cho khuôn mặt hoặc `revolve` cho vật tròn xoay. Đặt tên từng phần và vật liệu. Tạo hình một lần cho mỗi mẫu. GLB tĩnh xuất từ Forma cần thêm khớp hoặc điều khiển biến dạng để diễn xuất.
- Dùng BoneDry `rig_from_parts` với các phần cứng tách rời và điểm xoay rõ. Với người, chọn rig có skin và trọng số, kiểm tra nếp gập, mặt, tóc và quần áo từ cả hai góc. `biped_rig` sinh một mẫu riêng. Nó không tự gắn da, mắt hoặc miệng lên đầu tùy biến từ Forma. Với mẫu riêng, làm skin, shape key hoặc điều khiển khuôn mặt trong Blender. Chỉ dùng mẫu cơ bản để kiểm tra chuyển động trước khi hoàn thiện nhận diện.
- Thiếu một cặp vẫn dùng được cặp còn lại độc lập. Blender cũng có thể tự dựng hình, rig và diễn xuất. Bộ Three.js SVG của bot phù hợp với khối dựng bằng mã, không có bộ nạp GLB. Khi thiếu đường dựng 3D, thử [khớp](character-rig.md) và [biểu cảm](character-face.md) theo lớp nếu phù hợp đề bài.

## Tạo mẫu rồi điều khiển khớp

Ví dụ chạy từ tệp `.mjs` ở gốc dự án. [Robot minh họa](../scripts/robot_example.mjs) có 11 phần. Chỉ dùng ví dụ để thử công cụ. Khi làm phim, đưa hình học và định nghĩa khớp riêng của nhân vật vào `cast.mjs`. Ở lượt cast, xuất mô hình trung tính một lần.

```js
import { writeFile } from 'node:fs/promises';
import { createModels } from './make-video/scripts/scene_models.mjs';
import { geometry } from './make-video/scripts/robot_example.mjs';

const { forma } = await createModels();
await writeFile('cast.glb', forma(geometry), { flag: 'wx' });
```

Trong mã từng cảnh, dùng chính dữ liệu đã duyệt. BoneDry chỉ nhận bản sao GLB trong bộ nhớ dưới tên `model.glb`. `joints` của ví dụ dùng `load("model.glb")`, tạo khớp vai và đặt trục quay. Forma trong ví dụ dùng mm, BoneDry dùng mét. Cả hai dùng trục Z hướng lên. GLB đổi sang Y hướng lên, Blender tự chuyển lại. Tránh nhân kích thước hay đảo trục lần nữa.

```js
import { readFile, writeFile } from 'node:fs/promises';
import { createModels } from './make-video/scripts/scene_models.mjs';
import { joints } from './make-video/scripts/robot_example.mjs';

const { boneDry } = await createModels();
const motion = joints + `
clip = rig | animate(name="reach", duration=1.0, fps=24, loop=false)
  | actuate("shoulder", from=0, to=-124, ease="smoothstep")`;
await writeFile('reach.glb', await boneDry(motion, await readFile('cast.glb')));
```

Với người, có thể thử chuyển động thở và chớp mắt trên rig có da bằng đoạn sau trong cùng môi trường Node có `boneDry` và `writeFile`.

```js
const blink = `rig = biped_rig("actor", res=16, stiffness=0.55, cor=true, mode="cor")
clip = rig | animate(name="idle", duration=1.0, fps=24, loop=true)
  | idle_breathe(amp=1.0)
  | blink_cycle(interval=1.0, duration=0.18, phase=0.2)`;
await writeFile('blink.glb', await boneDry(blink));
```

Nếu BoneDry báo va chạm, kiểm tra đúng cặp bộ phận, khoảng hở, trục và thời điểm. Sửa hình học trước khi duyệt hoặc đổi quỹ đạo sau khi duyệt. Khi cần thay đổi mô hình đã duyệt, quay lại lượt cast. Không thay mô hình bằng một bản mới giữa hai cảnh.

## Dựng và ghép

Xem thử một khung với góc máy tự tính. Bỏ `--output` để kiểm tra số mesh, rig, action và shape key. Chỉ mở GLB nhúng tài nguyên do dự án tạo. Không chạy script từ tư liệu đầu vào.

```sh
blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 \
  -P make-video/scripts/blender_scene.py -- reach.glb --toon --alpha --frame 12 --output pose.png
```

Khi dựng nhiều khung, dùng một tiến trình Blender với camera cố định hoặc được điều khiển theo cảnh. Lưu thành `shot.py` rồi chạy `blender -b -t 2 --factory-startup --disable-autoexec --python-exit-code 1 -P shot.py`.

```python
from pathlib import Path
import sys
import bpy

sys.path.insert(0, str(Path('make-video/scripts').resolve()))
from blender_scene import configure, load_glb, camera, area_light, render_png

bpy.ops.wm.read_factory_settings(use_empty=True)
configure(width=720, height=720, fps=24, samples=16, alpha=True)
actor = load_glb('reach.glb', toon=True)
target = (.034, 0, .047)
camera((.28, -1.2, .28), target, ortho=.395)
area_light((-.4, -.6, .8), target, power=16, size=.6)
area_light((.6, .1, .35), target, power=8, size=.45)
Path('frames').mkdir(exist_ok=True)
for frame in range(1, 25):
    render_png(f'frames/{frame:04}.png', frame=frame)
```

Đặt fps trước khi nhập chuyển động. Mỗi lần nhập trả về một Empty cha để dàn nhiều vai. Đo đầu, giữa và cuối động tác, kiểm tra vị trí vật theo tay, khung đầu thật của clip và hướng nhìn. Dùng camera phối cảnh bằng cách bỏ `ortho`. Kiểm tra nhiễu ở cỡ giao và tăng số mẫu khi cần. Với cảnh 2.5D, ghép PNG có alpha lên nền theo đúng mốc, thêm bóng tiếp xúc và lớp tiền cảnh. Với cảnh 3D, bố trí bối cảnh, ánh sáng, vật đỡ và camera trong cùng không gian. Dùng FFmpeg ghép theo nhịp chung của phim. Giữ nguyên yêu cầu duyệt `cast.mp4`, bản nháp và bản cuối.
