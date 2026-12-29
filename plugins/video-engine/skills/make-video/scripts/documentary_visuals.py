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

from PIL import Image, ImageColor, ImageDraw, ImageFont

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
            'serif': 'DejaVuSerif'}[style]
    return ImageFont.truetype(face+'.ttf', size)


def label(draw, x, y, text, size, color=WHITE, *, style='bold', width=1100, anchor='lm', stroke=0):
    face = _font(size, style)
    if face.getlength(text) > width:
        size = int(size*width/face.getlength(text))
        if size < 12:
            raise ValueError('Text too long. Use shorter labels or split the shot.')
        face = _font(size, style)
    draw.text((x, y), text, font=face, fill=color, anchor=anchor, stroke_width=stroke, stroke_fill=BG)


def _blend(a, b, progress):
    return tuple(round(x+(y-x)*progress) for x, y in zip(ImageColor.getrgb(a), ImageColor.getrgb(b)))


def _dot(draw, x, y, r, color):
    draw.ellipse((x-r, y-r, x+r, y+r), fill=color)


def _chart(draw, data, t, vertical):
    """Reveal whole measurements in reading order. Never interpolate a value or scale."""
    values, accent = data['values'], data['accent']
    n, peak = len(values), max(values) or 1
    unit = data.get('unit', '')
    label(draw, 640 if vertical else 76, 151 if data.get('kicker') else 127,
          data['title'], 44, anchor='mm' if vertical else 'lm')
    bottom = 555 if data.get('source') else 610
    baseline = bottom - 62
    if vertical:
        draw.line((90, baseline, 1190, baseline), GRID, 3)
    for i, (name, v) in enumerate(zip(data['labels'], values)):
        progress = ease((t-.55*i/max(1, n-1))/.19)
        # Fade the entire bar into place at its exact length. In particular, a
        # shorter bar never overtakes a larger one while they are both visible.
        ink = accent if v == peak else '#84aec5'
        color = _blend(BG if vertical else GRID, ink, progress)
        number = str(v) + (' ' if unit[:1].isalpha() else '') + unit
        if vertical:
            pitch = 1100/n
            x = 90+(i+.5)*pitch
            w = min(83, pitch*.32)
            height = round((baseline-231)*v/peak)
            label(draw, x, baseline+37, name, 28, MUTED, width=pitch-14, anchor='mm')
            if height and progress:
                draw.rectangle((x-w, baseline-height, x+w, baseline-1), fill=color)
            if progress:
                label(draw, x, baseline-height-32, number, 40 if n < 4 else 31,
                      _blend(BG, WHITE, progress), width=pitch-8, anchor='mm')
        else:
            y = round(190+(bottom-190)*(i+.5)/n)
            h = min(22, 118//n)
            label(draw, 305, y, name, 30, width=230, anchor='rm')
            draw.rectangle((334, y-h, 1001, y+h), fill=GRID)
            width = round(668*v/peak)
            if width:
                draw.rectangle((334, y-h, 333+width, y+h), fill=color)
            if progress:
                label(draw, 1204, y, number, 34, _blend(BG, WHITE, progress),
                      width=175, anchor='rm')


def _map(base, data):
    """Local equirectangular projection. Plot only the supplied geography."""
    draw = ImageDraw.Draw(base)
    nodes = [(p['lon'], p['lat']) for p in data['points']]
    xy = nodes+[pt for polygon in data['polygons'] for ring in polygon for pt in ring]
    xs, ys = zip(*xy)
    mid_x, mid_y = (max(xs)+min(xs))/2, (max(ys)+min(ys))/2
    stretch = max(.001, math.cos(math.radians(mid_y)))
    scale = min(876/max(.001, (max(xs)-min(xs))*stretch), 310/max(.001, max(ys)-min(ys)))

    def project(pt):
        return 640+(pt[0]-mid_x)*stretch*scale, 377-(pt[1]-mid_y)*scale

    for x in range(0, 1280, 80):
        for y in range(17, 720, 60):
            draw.line((x-3, y, x+3, y), GRID)
            draw.line((x, y-3, x, y+3), GRID)
    for polygon in data['polygons']:
        for i, ring in enumerate(polygon):
            draw.polygon([project(point) for point in ring], fill=BG if i else '#214258',
                         outline='#68899e', width=2)
    return [project(p) for p in nodes]


def _map_labels(coords, names):
    """Choose stable callouts without moving the actual geographical points."""
    occupied = [(x-16, y-16, x+16, y+16) for x, y in coords]
    labels = []
    for (x, y), name in zip(coords, names):
        half = min(200, _font(27, 'bold').getlength(name))/2+5
        # Search outward in both directions, including for repeated stops
        # at the same location. Leaders connect displaced labels to the point.
        candidates = [(x+half+24, y), (x-half-24, y)]
        nearby = [(cx, cy) for cx in range(60, 1221, 24) for cy in range(205, 543, 44)]
        candidates.extend(sorted(nearby, key=lambda pt: math.hypot(pt[0]-x, pt[1]-y)))
        for cx, cy in candidates:
            if not (56+half <= cx <= 1224-half and 203 <= cy <= 542):
                continue
            if all(cx+half < left or cx-half > right or cy+20 < top or cy-20 > bottom
                   for left, top, right, bottom in occupied):
                break
        else:
            raise ValueError('Map labels overlap. Split the route into shorter shots.')
        occupied.append((cx-half, cy-20, cx+half, cy+20))
        labels.append((cx, cy))
    return labels


def _layout(names, edges):
    n = len(names)
    if n == 1:
        return [(640, 358)]
    if n <= 4 and edges == [[i, i+1] for i in range(n-1)]:
        return [(222+836*i/(n-1), 358) for i in range(n)]
    offset = .5 if (n-1) % 4 == 0 else 0
    angles = [2*math.pi*(i+offset)/(n-1) for i in range(n-1)]
    return [(640, 358)]+[(640+426*math.cos(a), 358+147*math.sin(a)) for a in angles]


def _network(draw, coords, names, edges, accent, t, map_labels):
    is_map = bool(map_labels)
    # Sites become visible on arrival, including the start of each independent
    # edge. A map follows a continuous itinerary, a network can branch.
    arrivals, starts = {}, []
    for i, (a, b) in enumerate(edges):
        # A branch may leave its origin only after the signal gets there.
        start = max(i*(1 if is_map else .42), arrivals.get(a, 0))
        starts.append(start)
        arrivals.setdefault(a, start)
        arrivals.setdefault(b, start+1)
    span = .76/(1+max(starts, default=0))
    for (a, b), tick in zip(edges, starts):
        start = tick*span
        if t < start:
            continue
        x, y = coords[a]
        u, v = coords[b]
        p = ease((t-start)/span)
        head = x+(u-x)*p, y+(v-y)*p
        draw.line((x, y, *head), accent, 4)
        if p < 1:
            _dot(draw, *head, 9, WHITE)

    visible = []
    for i, (x, y) in enumerate(coords):
        # Disconnected nodes also belong in the final diagram.
        start = arrivals[i]*span if i in arrivals else .55*i/len(names)
        if t < start:
            continue
        visible.append(i)
        if is_map:
            cx, cy = map_labels[i]
            if abs(cy-y) > 1 or abs(cx-x) > 130:
                draw.line((x, y, cx, cy), MUTED, 1)
        p = ease((t-start)/(.17 if edges else .42))
        r = 11 if is_map else 19
        halo = r+6+31*p
        draw.ellipse((x-halo, y-halo, x+halo, y+halo), outline=_blend(accent, GRID, p), width=2)
        _dot(draw, x, y, r+4, BG)
        _dot(draw, x, y, r, accent)
        _dot(draw, x, y, r*.43, BG)
    for i in visible:
        x, y = coords[i]
        cx, cy = map_labels[i] if is_map else (x, y+45)
        label(draw, cx, cy, names[i], 27, width=200, anchor='mm', stroke=4)


def _terminal(draw, data, t):
    """Enter complete words and figures, tracking the active line up the screen."""
    lines = data['lines']
    accent = data['accent']
    label(draw, 91, 151 if data.get('kicker') else 130, data['title'], 37)
    # DejaVu Sans Mono separates Vietnamese accents from some vowels. Align
    # fields on repeated spaces, measuring the full columns before revealing.
    rows = [re.split(r' {2,}', line.rstrip()) for line in lines]
    face = _font(48, 'regular')
    widths = [max((face.getlength(row[j]) for row in rows if j < len(row)))+70
              for j in range(max(map(len, rows)))]
    pitch = min(100, 345/len(rows))
    size = min(48, int(pitch*.67), int(48*1070/sum(widths)))
    if size < 12:
        raise ValueError('Text too long. Use shorter terminal lines or split the shot.')
    position = min(1, t/.78)*len(rows)
    focus = min(len(rows)-1, position)
    for i, row in enumerate(rows):
        if i > position:
            break
        y = 367+pitch*(i-focus/2)
        label(draw, 89, y, '›', size+8, accent)
        words = sum(len(field.split()) for field in row)
        remaining = int((position-i)*words)
        x = 144
        for field, width in zip(row, widths):
            tokens = field.split()
            active = remaining < len(tokens)
            content = ' '.join(tokens[:remaining])+('▏' if active else '')
            label(draw, x, y, content, size, accent if active else WHITE, style='regular')
            if active:
                break
            remaining -= len(tokens)
            x += size*width/48


def _story(draw, data, t, news):
    """A close-up of a printed excerpt or a message as it arrives."""
    lines = textwrap.wrap(data['body'], 43)
    style = 'serif' if news else 'regular'
    face = _font(50, style)
    size = min(50, int(50*1030/max(face.getlength(line) for line in lines)))
    if news:
        label(draw, 104, 143 if data.get('kicker') else 111, data['author'], 25, '#695342')
        label(draw, 104, 203 if data.get('kicker') else 171, data['title'], 50, BG, style='serif')
        draw.line((104, 247, 1176, 247), '#776e60', 2)
    else:
        _dot(draw, 149, 201, 43, data['accent'])
        label(draw, 149, 200, data['author'].strip()[0], 42, BG, anchor='mm')
        label(draw, 220, 179, data['author'], 39, width=930)
        label(draw, 220, 226, data['title'], 26, MUTED, style='regular', width=930)
    for i, line in enumerate(lines):
        y = 401+(i-(len(lines)-1)/2)*61
        progress = ease((t-.09)*len(lines)/.68-i)
        if news:
            length = _font(size, style).getlength(line)
            if progress:
                draw.rectangle((101, y-size*.2, 101+length*progress, y+size*.48),
                               _blend('#f3eee2', data['accent'], .6))
            label(draw, 104, y, line, size, BG, style=style)
        elif progress:
            label(draw, 104, y+round(18*(1-progress)), line, size,
                  _blend('#2a4d61', WHITE, progress), style=style)
        elif i == 0:
            for j in range(3):
                _dot(draw, 116+j*28, y, 6, data['accent'])


def frames(kind, data, count):
    """Generate RGB graphics on a common 1280×720 design grid.

    Keep the upper right free for the mixer's disclosure and the lower 16%
    for subtitles. Show only the context the author supplied or the explicit
    sample warning from prepare(), never a generated type name or scene ID.
    """
    paper = kind == 'news'
    inner, outer = {
        'news': ('#fffbf0', '#e4decd'), 'social': ('#17354b', '#040f1e'),
        'terminal': ('#0a2226', '#02090f'), 'map': ('#17374c', '#03121f'),
    }.get(kind, ('#132e41', '#050f19'))
    vignette = Image.radial_gradient('L').resize((1280, 720))
    base = Image.composite(Image.new('RGB', vignette.size, outer),
                           Image.new('RGB', vignette.size, inner), vignette)
    accent = data['accent']
    map_labels = None
    if kind == 'network':
        names, edges = data['nodes'], data['edges']
        coords = _layout(names, edges)
    elif kind == 'map':
        coords = _map(base, data)
        names = [pt['label'] for pt in data['points']]
        edges = [(i, i+1) for i in range(len(names)-1)]
        map_labels = _map_labels(coords, names)
    draw = ImageDraw.Draw(base)
    if data.get('kicker'):
        label(draw, 89, 100, data['kicker'], 21, BG if paper else accent, style='regular')
    if data.get('source'):
        label(draw, 89, 586, data['source'], 22, BG if paper else MUTED, style='regular')
    if kind in ('map', 'network'):
        label(draw, 89, 151 if data.get('kicker') else 123, data['title'], 37, stroke=3)
    for index in range(count):
        t = index/(count-1) if count > 1 else 1
        image = base.copy()
        draw = ImageDraw.Draw(image)
        if kind in ('chart', 'infographic'):
            _chart(draw, data, t, kind == 'infographic')
        elif kind in ('network', 'map'):
            _network(draw, coords, names, edges, accent, t, map_labels)
        elif kind == 'terminal':
            _terminal(draw, data, t)
        else:
            _story(draw, data, t, paper)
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
    # Let the scene take over once the title has been read. Explicit source
    # credits remain visible throughout, clear of captions and disclosures.
    def overlay(key, y, size):
        if not data.get(key):
            return None
        layer = Image.new('RGBA', (1280, 720))
        label(ImageDraw.Draw(layer), 86, y, data[key], size, stroke=3)
        return layer.resize((args.width, args.height), Image.Resampling.LANCZOS)

    title = overlay('title', 470 if data.get('source') else 499, 42)
    credit = overlay('source', 516, 23)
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
                if title:
                    alpha = ease((4-expected/args.fps)/.5)
                    if alpha:
                        mask = title.getchannel('A').point(lambda a: round(a*alpha))
                        frame.paste(title, mask=mask)
                if credit:
                    frame.paste(credit, mask=credit)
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
