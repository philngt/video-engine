"""Render a silent documentary insert offline. Requires Pillow, DejaVu and ffmpeg.

Example: python3 documentary_visuals.py --kind chart --data facts.json --output shot.mp4
Input is UTF-8 JSON. Shared keys: title, kicker, source, accent (#RRGGBB).
Chart/infographic: labels, nonnegative values, unit. Network: nodes (names),
edges (pairs of zero-based indices). Map: points [{lon,lat,label}], optional
geojson path relative to JSON (Polygon/MultiPolygon, WGS84). Terminal: lines.
Oxygen: stage (test or scale), lines. Dispatch: stage (transfer or complete). News/social: author, body. Robot-hall, council and crowd: rows (1 to 8).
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
KINDS = ('chart', 'infographic', 'network', 'map', 'terminal', 'news', 'social', 'dispatch', 'oxygen', *SETS)
WHITE, MUTED, GRID, BG = '#f8f8f3', '#adc0ce', '#294154', '#081725'
DEMO = {
    'oxygen': dict(stage='scale', title='Một khả năng', lines=['Nếu mở rộng quy mô?', 'Cần bao nhiêu điện?']),
    'dispatch': dict(title='Chuyển một tác vụ', stage='transfer'),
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
    elif kind == 'oxygen':
        if data.get('stage') not in ('test', 'scale') or max(map(len, _strings(data['lines'], 3))) > 45:
            raise ValueError('Expected test or scale and up to three short lines')
    elif kind == 'dispatch':
        if data.get('stage') not in ('transfer', 'complete'):
            raise ValueError('Expected transfer or complete')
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


def _oxygen_landscape(image):
    """Stylised terrain for a conceptual illustration, never archival footage."""
    draw = ImageDraw.Draw(image)
    for y in range(535):
        draw.line((0, y, 1280, y), _blend('#0b1e32', '#ff9b66', (y/535)**1.65))
    glow = Image.radial_gradient('L').resize((310, 310)).point(lambda v: round(216*max(0, 1-v/176)**2))
    image.paste('#ffbd81', (870, 104, 1180, 414), glow)
    _dot(draw, 1025, 259, 48, '#fff0bd')
    for i, color in enumerate(('#904c3f', '#743b34', '#502733', '#291c29')):
        y = 337+66*i
        ridge = [(x, y+27*math.sin(x/93+2*i)+9*math.cos(x/15+i)+5*math.cos(x/7+i))
                 for x in range(0, 1291, 10)]
        draw.polygon([*ridge, (1290, 720), (0, 720)], color)
    for i in range(98):
        x = (701*i) % 1280
        y = 554+(83*i) % 166
        w = (i % 5+1)*(y-519)*.024
        draw.polygon([(x-3*w, y), (x, y-w*.5), (x+w, y)], '#151729')
        draw.line((x, y-w*.5, x+w, y), '#a95642', 2)
    # A pool of shadow increases contrast behind the short in-scene labels.
    ramp = Image.linear_gradient('L').rotate(90).resize(image.size)
    image.paste('#121827', (0, 0, *image.size), ramp.point(lambda n: max(0, 220-1.38*n)))


def _oxygen(draw, data, t):
    """Schematic equipment. The second view only sketches a possible scale-up."""
    future = data['stage'] == 'scale'
    accent = data['accent']

    def module(x, y, scale, progress):
        if progress <= 0:
            return

        def xy(a, b):
            return x+a*scale, y+b*scale*progress

        def quad(points, color):
            draw.polygon([xy(a,b) for a,b in points], color)

        quad([(-195,8),(15,26),(115,-15),(-60,-37)], '#241828')
        quad([(-113,-166),(33,-149),(33,0),(-113,-20)], '#90573b')
        quad([(33,-149),(99,-191),(99,-41),(33,0)], '#f6b96a')
        quad([(-113,-166),(-43,-204),(99,-191),(33,-149)], '#ffd294')
        for j in range(9):
            x0 = -99+15*j
            draw.line((*xy(x0, -168+.115*(x0+99)), *xy(x0+50, -198+.115*(x0+99))), '#b45c35', 3)
        quad([(-98,-149),(19,-135),(19,-16),(-98,-34)], '#242636')
        for i in range(5):
            y0=-135+19*i
            draw.line((*xy(-83,y0),*xy(3,y0+11)), '#425168', max(1, round(scale*6)))
            if (future or t > .17+i*.06) and progress == 1:
                _dot(draw, *xy(-73,y0+1), 3*scale, '#aefaf0')
        for j in range(4):
            draw.line((*xy(42,-83+10*j),*xy(85,-110+10*j)), '#8e5734', 3)
        for i in range(3):
            draw.line((*xy(34,-48+6*i),*xy(94,-85+6*i)), '#b3763c', 3)
        for a,b in [(-100,-8), (22,7), (93,-32)]:
            draw.line((*xy(a,b-14),*xy(a,b)), '#121624', round(9*scale))
        x0, y0 = xy(66, -112)
        for r, ink in [(20, '#805331'), (17, '#ffe1a7'), (14, '#211d29')]:
            _dot(draw, x0, y0, scale*r*progress, ink)
        if progress == 1:
            for i in range(9):
                a = (i/9+3*t)*2*math.pi
                draw.line((x0, y0, x0+scale*11*math.cos(a), y0+scale*11*math.sin(a)), '#9aa1ad', 3)

    if future:
        for i in range(3):
            module(716+215*i, 423, .8, ease((t-.04-i*.11)/.34))
    module(925, 552, 1.25, 1)
    for radius, ink in [(10, '#271522'), (7, '#bba174'), (4, '#efc997')]:
        draw.line([(1008, 412),(1061, 379),(1106, 379)], ink, radius*2, joint='curve')
    for x in (1058, 1070, 1105):
        draw.line((x,367,x,391), '#5a433e', 4)
    for j in range(11):
        p = (t*1.25+j/11) % 1
        a = 616+208*p
        b = 380+38*math.sin(6*p+j*9)*(1-p)
        if not future or t < .6:
            _dot(draw, a, b, 1+3*p, '#ffc48b')
    if not future:
        for j in range(6):
            p = (t*1.9-j*.14) % 1
            if t < .28 or p > (t-.28)*1.9:
                continue
            x = 1107+150*p
            y = 379-88*p+25*p*math.sin(j*11+p*5)
            for dx in (-4, 4):
                _dot(draw, x+dx, y, 5, '#bbfff5')
    else:
        # Deliberately leave the power connection open.
        p = ease((t-.53)/.38)
        if p:
            draw.line([(796, 540), (796-190*p, 540-p*25)], accent, 5)
            plug = 796-190*p
            _dot(draw, plug, 540-p*25, 9, accent)
            for dy in (-5,5):
                draw.line((plug-6,540-p*25+dy,plug-18,540-p*25+dy), '#fff0be', 3)
    for i, text in enumerate(data['lines']):
        weight = ease((t-.05-i*.25)/.14)
        if weight:
            label(draw, 85, 228+79*i+round(12*(1-weight)), text, 47 if i == len(data['lines'])-1 else 36,
                  _blend('#171925', accent if i == len(data['lines'])-1 else WHITE, weight), width=540, stroke=2)


def _dispatch(draw, data, t):
    """An isometric link. Follow the same token out of the buffer, down the
    cable and into the worker, then light up that rack from the socket up."""
    accent = data['accent']
    done = data['stage'] == 'complete'
    travel = 1 if done else ease((t-.12)/.63)
    received = 1 if done else ease((t-.72)/.25)
    progress = ease(t/.82) if done else 0
    amber = '#ffbf71'
    base, target = 288, 973
    # Ground plane and cast shadows stay anchored across both shots.
    for i in range(-8, 10):
        x = i*112
        draw.line((x, 360, x+840, 720), '#163144')
        draw.line((x+840, 360, x, 720), '#163144')
    for cx in (base, target):
        draw.polygon([(cx-150, 485), (cx, 420), (cx+265, 511), (cx+80, 574)], '#071322')
    # Brushed metal chassis, recessed drive bays and a row of activity lights.
    def rack(x, active, load):
        top = 152
        draw.polygon([(x-120, top+46), (x, top), (x+120, top+46), (x, top+92)],
                     '#47627b', '#8098ab', 2)
        for i in range(8):
            dx = i*10-80
            draw.line((x+dx, top+49+.38*dx, x+dx+70, top+76+.38*dx), '#273f56', 3)
        draw.polygon([(x, top+92), (x+120, top+46), (x+120, 479), (x, 525)],
                     '#142a41', '#4b7089', 2)
        draw.polygon([(x-120, top+46), (x, top+92), (x, 525), (x-120, 479)],
                     '#294760', '#7296a9', 2)
        for sign in (-1, 1):
            def face(a, y, b, height, color):
                draw.polygon([(x+sign*u, v-u*.38) for u, v in
                              [(a,y),(b,y),(b,y+height),(a,y+height)]], color)
            for i in range(7):
                y = 259+i*35
                face(8, y, 111, 31, '#061321')
                if sign == 1:
                    for j in range(5):
                        face(16, y+4+j*5, 102, 2, '#21354b')
                else:
                    light = ease(active*8-6+i)
                    face(16, y+6, 101, 6, _blend('#23374c', accent, light*.8))
                    face(16, y+16, 48, 7, _blend('#132236', amber, light*ease(load*7-6+i)))
                    for j in range(4):
                        face(62+j*10, y+17, 67+j*10, 5, _blend('#192b3a', WHITE, light))
            face(13, 513, 103, 3, _blend('#243856', accent, active))
    rack(base, 1-.86*ease(travel*4), 1)
    rack(target, received, progress)
    # An S-curve enters the receiver at the same tangent as its port.
    def point(p):
        return (base+44+(target-base-88)*p, 465+52*math.sin(2*math.pi*p))
    cable = [point(i/80) for i in range(81)]
    for color, thickness in [('#07121e', 21),('#244257', 12),('#0b263a', 7)]:
        draw.line(cable, color, thickness)
    for i in (0, 1):
        x,y = point(i)
        for radius, color in [(18,'#061325'),(14,'#64849b'),(11,'#081a2c')]:
            _dot(draw, x, y, radius, color)
    if travel:
        draw.line([point(travel*i/80) for i in range(81)], accent, 4)
    x,y = point(travel)
    for i in range(20,0,-1):
        _dot(draw, *point(max(0,travel-i*.006)), 10-i*.42, _blend(WHITE, accent, i/20))
    r = 23-11*received
    _dot(draw, x, y, r, accent)
    _dot(draw, x, y, r*.65, WHITE)
    # One object carries the idea into the second cut. The completion mark
    # appears only after all the drive bays have acknowledged the task.
    if received:
        box = (564, 213, 716, 365)
        draw.ellipse(box, '#0a1d29', _blend('#132e41', '#34536b', received), 9)
        if progress:
            draw.arc(box, -90, -90+360*progress, accent, 10)
        if progress == 1:
            draw.line([(606,289),(630,313),(677,262)], accent, 12, joint='curve')
        else:
            for i in range(3):
                pulse = .45+.55*math.cos((t*6-i*.4)*math.pi)**2
                _dot(draw, 615+25*i, 289, 7, _blend('#112b42', accent, pulse*received))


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
    if kind == 'oxygen':
        _oxygen_landscape(base)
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
    if kind in ('map', 'network', 'dispatch', 'oxygen'):
        label(draw, 89, 151 if data.get('kicker') else 123, data['title'], 37, stroke=3)
    for index in range(count):
        t = index/(count-1) if count > 1 else 1
        image = base.copy()
        draw = ImageDraw.Draw(image)
        if kind in ('chart', 'infographic'):
            _chart(draw, data, t, kind == 'infographic')
        elif kind in ('network', 'map'):
            _network(draw, coords, names, edges, accent, t, map_labels)
        elif kind == 'oxygen':
            _oxygen(draw, data, t)
        elif kind == 'dispatch':
            _dispatch(draw, data, t)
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
