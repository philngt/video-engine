"""Render a silent documentary insert offline. Requires Pillow, DejaVu and ffmpeg.

Example: python3 documentary_visuals.py --kind chart --data facts.json --output shot.mp4
Input is UTF-8 JSON. Shared keys: title, kicker, source, accent (#RRGGBB).
Chart/infographic: labels, nonnegative values, unit. Network: nodes (names),
edges (pairs of zero-based indices). Map: points [{lon,lat,label}], optional
geojson path relative to JSON (Polygon/MultiPolygon, WGS84). Terminal: lines.
News/social: author, body. Robot-hall, council and crowd: rows (1 to 8).
Use a separate process for each shot. Inputs are data, never shell commands.
"""
import argparse
from collections import deque
from contextlib import closing
from functools import lru_cache
import json
import math
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import textwrap

from PIL import Image, ImageDraw, ImageFont

SETS = ('robot-hall', 'council', 'crowd')
KINDS = ('chart', 'infographic', 'network', 'map', 'terminal', 'news', 'social', *SETS)
WHITE, MUTED, GRID, BG = '#f8f8f3', '#adc0ce', '#294154', '#081725'
DEMO = {
    'chart': dict(title='Lượng yêu cầu theo ca', labels=['Ca 01', 'Ca 02', 'Ca 03', 'Ca 04'],
                  values=[18, 42, 33, 68], unit=' lượt'),
    'network': dict(title='Đường đi của một tin nhắn', nodes=['Máy chủ', 'Điện thoại', 'Máy tính', 'Đồng hồ']),
    'map': dict(title='Một hành trình qua ba thành phố',
                points=[dict(label='Hà Nội', lon=105.85, lat=21.03),
                        dict(label='Đà Nẵng', lon=108.2, lat=16.05),
                        dict(label='Biên Hòa', lon=106.82, lat=10.95)]),
    'terminal': dict(title='Dòng sự kiện', lines=['01   Nhận yêu cầu', '02   Phân tích nội dung',
                     '03   Lập kế hoạch', '04   Chờ phê duyệt']),
    'news': dict(title='Ca trực cuối cùng', author='Bản tin nội bộ',
                 body='Sáng nay, nhóm vận hành bàn giao ca trực đêm cho đội robot.'),
    'social': dict(title='Sau giờ làm', author='Nhật ký của An',
                   body='Tôi vừa dạy robot cách xin nghỉ phép. Sáng nay nó xin nghỉ thật.'),
}
DEMO['infographic'] = DEMO['chart']


def _number(v, lo, hi):
    if type(v) not in (int, float) or not lo <= v <= hi:
        raise ValueError(f'Expected number between {lo} and {hi}')
    return v


def _strings(seq, limit):
    if not isinstance(seq, list) or not 1 <= len(seq) <= limit or not all(
            isinstance(item, str) and item.strip() and not re.search(r'[\x00-\x1f]', item) and len(item) <= 180 for item in seq):
        raise ValueError(f'Expected 1 to {limit} short labels')
    return seq


def _read(path):
    if not path.is_file() or path.stat().st_size > 16*1024**2:
        raise ValueError('Expected local JSON file up to 16 MiB')
    return json.loads(path.read_text(encoding='utf-8'))


def _coords(pair):
    lon, lat = pair[:2]
    return _number(lon, -180, 180), _number(lat, -90, 90)


def _polygons(obj):
    if not isinstance(obj, dict):
        raise ValueError('Invalid GeoJSON object')
    kind = obj.get('type')
    if kind == 'FeatureCollection':
        for feature in obj['features']:
            yield from _polygons(feature)
    elif kind == 'Feature':
        yield from _polygons(obj['geometry'])
    elif kind in ('Polygon', 'MultiPolygon'):
        polygons = [obj['coordinates']] if kind == 'Polygon' else obj['coordinates']
        for polygon in polygons:
            if not polygon:
                raise ValueError('Empty polygon')
            rings = []
            for ring in polygon:
                points = [_coords(coord) for coord in ring]
                if len(points) < 4 or points[0] != points[-1]:
                    raise ValueError('GeoJSON polygon must have closed rings')
                rings.append(points)
            yield rings
    else:
        raise ValueError('Expected GeoJSON Polygon or MultiPolygon')


def prepare(kind, path=None, title=None):
    data = _read(path) if path else {}
    if not isinstance(data, dict):
        raise ValueError('Expected a JSON object')
    if kind not in SETS:
        demo = DEMO[kind]
        if not any(k in data for k in demo if k != 'title'):
            data = {**demo, **data, 'source': 'MINH HỌA  /  DỮ LIỆU MẪU'}
        data.setdefault('title', '')
    if title:
        data['title'] = title
    data.setdefault('accent', '#55e4cb')
    if not re.fullmatch('#[0-9A-Fa-f]{6}', data['accent']):
        raise ValueError('Invalid accent. Use #RRGGBB')
    for key in ('title', 'source', 'kicker', 'unit', 'author', 'body'):
        value = data.get(key, '')
        if not isinstance(value, str) or len(value) > 400 or re.search(r'[\x00-\x1f]', value):
            raise ValueError(f'{key} must be a single short line')
    if kind in ('chart', 'infographic'):
        labels = _strings(data['labels'], 7)
        if not isinstance(data['values'], list) or len(labels) != len(data['values']):
            raise ValueError('Each label requires one value')
        for v in data['values']:
            _number(v, 0, 1e15)
    elif kind == 'network':
        n = len(_strings(data['nodes'], 9))
        data.setdefault('edges', [[0, i] for i in range(1, n)])
        if not isinstance(data['edges'], list) or len(data['edges']) > 36:
            raise ValueError('Too many connections')
        for edge in data['edges']:
            if len(edge) != 2 or not all(type(i) is int and 0 <= i < n for i in edge) or edge[0] == edge[1]:
                raise ValueError('Each edge requires two distinct node indices')
    elif kind == 'map':
        _strings([pt['label'] for pt in data['points']], 9)
        for pt in data['points']:
            _coords((pt['lon'], pt['lat']))
        data['polygons'] = []
        if 'geojson' in data:
            base = path.resolve().parent
            file = (base/data['geojson']).resolve()
            if not file.is_relative_to(base) or file.suffix.lower() not in ('.json', '.geojson'):
                raise ValueError('Keep the GeoJSON file under the data directory')
            data['polygons'] = list(_polygons(_read(file)))
    elif kind == 'terminal':
        if max(map(len, _strings(data['lines'], 7))) > 128:
            raise ValueError('Limit each terminal line to 128 characters')
    elif kind in ('news', 'social'):
        _strings([data['author'], data['body']], 2)
        if len(textwrap.wrap(data['body'], 43)) > 5:
            raise ValueError('Split news or social text into shorter shots')
    elif kind in SETS:
        if type(data.setdefault('rows', 4)) is not int or not 1 <= data['rows'] <= 8:
            raise ValueError('Expected 1 to 8 rows')
    return data


def ease(t):
    t = min(max(0., t), 1.)
    return t*t*(3-2*t)


@lru_cache(maxsize=192)
def _font(size, style):
    face = {'bold': 'DejaVuSans-Bold', 'regular': 'DejaVuSans',
            'serif': 'DejaVuSerif', 'mono': 'DejaVuSansMono'}[style]
    return ImageFont.truetype(face+'.ttf', size)


def label(draw, x, y, text, size, color=WHITE, *, style='bold', width=1100, anchor='lm'):
    face = _font(size, style)
    if face.getlength(text) > width:
        size = int(size*width/face.getlength(text))
        if size < 12:
            raise ValueError('Text too long. Use shorter labels or split the shot.')
        face = _font(size, style)
    draw.text((x, y), text, font=face, fill=color, anchor=anchor)


def _dot(draw, x, y, r, color):
    draw.ellipse((x-r, y-r, x+r, y+r), fill=color)


def _chart(draw, data, t, vertical):
    values, accent = data['values'], data['accent']
    n, peak = len(values), max(values) or 1
    for i, (name, v) in enumerate(zip(data['labels'], values)):
        p = ease((t-.22*i/n)/.47)
        ratio = v/peak
        ink = accent if v == peak else '#79a2b9'
        unit = data.get('unit', '')
        number = str(v) + (' ' if unit[:1].isalpha() else '') + unit
        if vertical:
            pitch = 1100/n
            x = 90+(i+.5)*pitch
            w = min(70, pitch*.32)
            y = 555-285*ratio*p
            label(draw, x, 596, name, 25, MUTED, width=pitch-14, anchor='mm')
            if v and p:
                draw.rectangle((x-w, y, x+w, 555), fill=ink)
            if p == 1:
                label(draw, x, y-30, number, 30, width=pitch-8, anchor='mm')
        else:
            y = 190+420*(i+.5)/n
            label(draw, 76, y, name, 27, width=230)
            draw.rectangle((334, y-14, 1002, y+14), fill=GRID)
            if v and p:
                draw.rectangle((334, y-14, 334+668*ratio*p, y+14), fill=ink)
            if p == 1:
                label(draw, 1204, y, number, 30, width=175, anchor='rm')


def _map(base, data):
    """Local equirectangular projection. Clip geography to the chart rectangle."""
    draw = ImageDraw.Draw(base)
    nodes = [(p['lon'], p['lat']) for p in data['points']]
    xy = nodes+[pt for polygon in data['polygons'] for ring in polygon for pt in ring]
    xs, ys = zip(*xy)
    mid_x, mid_y = (max(xs)+min(xs))/2, (max(ys)+min(ys))/2
    stretch = max(.001, math.cos(math.radians(mid_y)))
    scale = min(876/max(.001, (max(xs)-min(xs))*stretch), 310/max(.001, max(ys)-min(ys)))

    def project(pt):
        return 640+(pt[0]-mid_x)*stretch*scale, 377-(pt[1]-mid_y)*scale

    for x in range(80, 1201, 56):
        draw.line((x, 178, x, 620), GRID)
    for y in range(180, 621, 44):
        draw.line((80, y, 1200, y), GRID)
    for polygon in data['polygons']:
        for i, ring in enumerate(polygon):
            draw.polygon([project(point) for point in ring], fill=BG if i else '#214258',
                         outline='#68899e', width=2)
    return [project(p) for p in nodes]


def _network(draw, coords, names, edges, accent, t, is_map):
    for i, (a, b) in enumerate(edges):
        x, y = coords[a]
        u, v = coords[b]
        p = ease(1.18*t*len(edges)-i) if is_map else ease(t*2-i*.44/len(edges))
        draw.line((x, y, u, v), '#486b7d', 2)
        draw.line((x, y, x+(u-x)*p, y+(v-y)*p), accent, 4)
        k = p if is_map else (t*1.35+i*.23) % 1
        if k <= p:
            _dot(draw, x+(u-x)*k, y+(v-y)*k, 8, WHITE)
    for i, ((x, y), name) in enumerate(zip(coords, names)):
        radius = 11 if is_map else (27 if not i else 18)
        if not edges:
            r = radius+8+20*t
            draw.ellipse((x-r, y-r, x+r, y+r), outline=accent, width=2)
        _dot(draw, x, y, radius+5, GRID)
        _dot(draw, x, y, radius, accent)
        _dot(draw, x, y, radius*.52, BG)
        if is_map:
            anchor = 'lm' if x < 980 else 'rm'
            label(draw, x+(26 if anchor == 'lm' else -26), y, name, 24, width=184, anchor=anchor)
        else:
            # Hide connecting lines under the label.
            w = min(190, _font(24, 'bold').getlength(name))/2+6
            draw.rectangle((x-w, y+radius+8, x+w, y+radius+43), BG)
            label(draw, x, y+radius+25, name, 24, width=190, anchor='mm')


def _text(draw, data, t, kind):
    color = data['accent']
    if kind == 'terminal':
        lines = data['lines']
        total = sum(map(len, lines))
        left = int(total*min(1, t/.83))
        draw.rectangle((76, 180, 1204, 620), '#03101b')
        for i, line in enumerate(lines):
            y = 185+420*(i+.5)/len(lines)
            if left < 0:
                break
            label(draw, 113, y, '›', 32, color, style='mono')
            label(draw, 159, y, line[:left]+('▏' if left <= len(line) else ''),
                  max(12, min(34, int(990/((len(line)+1)*.61)))), WHITE, style='mono')
            left -= len(line)
        return
    paper = kind == 'news'
    top = 204+round(56*(1-ease(3*t)))
    ink = BG if paper else WHITE
    draw.rounded_rectangle((112, top, 1168, top+370), 2 if paper else 32,
                           fill='#f1ece0' if paper else '#17344b')
    label(draw, 174, top+57, data['author'], 28, ink if paper else color, width=900)
    draw.line((174, top+98, 1106, top+98), '#6d7979' if paper else '#38617c', 2)
    lines = textwrap.wrap(data['body'], 43)
    for i, line in enumerate(lines):
        y = top+140+i*46
        if i == len(lines)-1:
            draw.rectangle((174, y+7, 174+min(930, len(line)*19)*ease((t-.3)*2), y+21),
                           color if paper else '#275976')
        label(draw, 174, y, line, 34, ink, style='serif' if paper else 'regular', width=930)


def frames(kind, data, count):
    """Generate RGB graphics on a common 1280×720 design grid."""
    base = Image.new('RGB', (1280, 720), BG)
    draw = ImageDraw.Draw(base)
    accent = data['accent']
    draw.rectangle((76, 51, 105, 58), accent)
    label(draw, 125, 55, data.get('kicker', kind.upper()), 22, accent, style='mono')
    label(draw, 76, 121, data['title'], 53)
    label(draw, 76, 665, data.get('source', ''), 20, MUTED, style='regular')
    if kind == 'network':
        names, edges = data['nodes'], data['edges']
        n = len(names)-1
        angles = [2*math.pi*i/n for i in range(n)]
        coords = [(640, 386)]+[(640+414*math.cos(a), 386+178*math.sin(a)) for a in angles]
    elif kind == 'map':
        coords = _map(base, data)
        names = [pt['label'] for pt in data['points']]
        edges = [(i, i+1) for i in range(len(names)-1)]
    for index in range(count):
        t = index/(count-1) if count > 1 else 1
        image = base.copy()
        draw = ImageDraw.Draw(image)
        if kind in ('chart', 'infographic'):
            _chart(draw, data, t, kind == 'infographic')
        elif kind in ('network', 'map'):
            _network(draw, coords, names, edges, accent, t, kind == 'map')
        else:
            _text(draw, data, t, kind)
        yield image


def _blender(args, data, count, folder):
    script = Path(__file__).with_name('documentary_blender.py').resolve()
    color = ','.join(str((int(data['accent'][i:i+2], 16)/255)**2.2) for i in (1, 3, 5))
    command = [args.blender, '-b', '--factory-startup', '--disable-autoexec',
               '--python-exit-code', '1', '-P', str(script), '--', str(folder),
               '--kind', args.kind, '--frames', str(count), '--rows', str(data['rows']),
               '--accent', color, '--device', args.device]
    for key in ('width', 'height', 'fps', 'samples'):
        command.extend(['--'+key, str(getattr(args, key))])
    overlay = None
    if data.get('title') or data.get('source'):
        layer = Image.new('RGBA', (1280, 720))
        draw = ImageDraw.Draw(layer)
        for y in range(500, 720):
            draw.line((0, y, 1280, y), (4, 12, 20, round(238*ease((y-500)/195))))
        draw.rectangle((72, 597, 80, 638), data['accent'])
        label(draw, 100, 617, data.get('title', ''), 43)
        label(draw, 100, 667, data.get('source', ''), 20, MUTED, style='regular')
        overlay = layer.resize((args.width, args.height), Image.Resampling.LANCZOS)
    recent = deque(maxlen=20)
    expected = 1
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors='replace') as proc:
        try:
            for line in proc.stdout:
                recent.append(line[-512:])
                if line.strip() != f'DOC_FRAME {expected}':
                    continue
                path = folder/f'frame-{expected:06d}.png'
                with Image.open(path) as src:
                    frame = src.convert('RGB')
                path.unlink()
                if overlay:
                    frame.paste(overlay, mask=overlay)
                expected += 1
                yield frame
            if proc.wait() or expected != count+1:
                raise RuntimeError('Blender failed to finish all frames. ' + ''.join(recent))
        finally:
            if proc.poll() is None:
                proc.kill()


def render(args):
    size = args.width, args.height
    if any(v % 2 for v in size) or not (160 <= size[0] <= 3840 and 90 <= size[1] <= 2160):
        raise ValueError('Use even dimensions from 160×90 through 3840×2160')
    _number(args.fps, 1, 60)
    _number(args.samples, 1, 256)
    count = round(_number(args.seconds, 1/args.fps, 600)*args.fps)
    if args.output.suffix.lower() != '.mp4':
        raise ValueError('Use an .mp4 output')
    data = prepare(args.kind, args.data, args.title)
    output = args.output.absolute()
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='.doc-', dir=output.parent) as tmp:
        folder = Path(tmp)
        target = folder/'clip.mp4'
        three = args.kind in SETS
        stream = _blender(args, data, count, folder) if three else frames(args.kind, data, count)
        command = ['ffmpeg', '-nostdin', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                   '-s', f'{size[0]}x{size[1]}', '-r', str(args.fps), '-i', 'pipe:0', '-an']
        if three:
            command += ['-vf', 'median=radius=1']
        command += ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'veryfast',
                    '-movflags', '+faststart', str(target)]
        with closing(stream), subprocess.Popen(command, stdin=subprocess.PIPE) as proc:
            try:
                for image in stream:
                    if image.size != size:
                        image = image.resize(size, Image.Resampling.LANCZOS)
                    proc.stdin.write(image.tobytes())
            finally:
                proc.stdin.close()
            if proc.wait():
                raise RuntimeError('ffmpeg was unable to encode the shot')
        target.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kind', required=True, choices=KINDS)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--data', type=Path)
    parser.add_argument('--title')
    parser.add_argument('--seconds', type=float, default=2)
    parser.add_argument('--width', type=int, default=1280)
    parser.add_argument('--height', type=int, default=720)
    parser.add_argument('--fps', type=int, default=24)
    parser.add_argument('--blender', default='blender')
    parser.add_argument('--samples', type=int, default=4)
    parser.add_argument('--device', choices=['cpu', 'gpu'], default='cpu')
    args = parser.parse_args()
    try:
        render(args)
    except (ValueError, KeyError, TypeError, OSError, RuntimeError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
