"""Illustrations and animation for the railway short, in 1600 × 900 design units.

Every scene draws at an absolute time on the original storyboard timeline.
The renderer binds a separate canvas in each worker before drawing a frame.
"""

import itertools
import math
import random
from contextlib import contextmanager
from functools import lru_cache
from math import cos, hypot, pi, sin
from pathlib import Path

import skia as sk

K = "162B3B"
N = "17475A"
L = "437789"
SEA = "18898E"
JADE = "36BEB5"
MINT = "89E5CD"
CY = "B2F6EC"
SKY = "92D9EA"
WH = "FFFCED"
W = "FFF1CB"
Y = "FFDA6C"
G = "FFB537"
O = "E17C27"
RED = "F4593D"
R = "AE382F"
D = "843C34"
B = "BA6343"
T = "E9AB6B"
S = "FED397"
V = "8064B4"
P = "D6B1ED"
F = Path(__file__).resolve().parents[2] / "assets" / "fonts"
fonts = [
    sk.Typeface.MakeFromFile(str(F / f))
    for f in [
        "space-grotesk/SpaceGrotesk_700Bold.ttf",
        "dm-mono/DMMono_400Regular.ttf",
        "nunito/Nunito_700Bold.ttf",
    ]
]
C: sk.Canvas = None


def lim(p):
    return min(max(p, 0), 1)


def mix(a, b, p):
    return a + (b - a) * p


def f(t, a=0, b=1):
    return lim((t - a) / (b - a))


def e(t, a=0, b=1):
    p = f(t, a, b)
    return p * p * (3 - 2 * p)


def k(t, *pts):
    for (a, x), (b, y) in itertools.pairwise(pts):
        if t <= b:
            return mix(x, y, e(t, a, b))
    return pts[-1][1]


def bump(t, a, d=0.4):
    return sin(pi * f(t, a, a + d))


def pop(t, a, d=0.51):
    q = f(t, a, a + d) - 1
    return 1 + q * q * (2.67 * q + 1.67)


def gate(t, a, b, c, d):
    return e(t, a, b) * (1 - e(t, c, d))


@lru_cache(1024)
def col(c):
    return 0xFF000000 | int(c, 16) if type(c) == str else c


def al(c, p):
    return (int(255 * lim(p)) << 24) | (col(c) & 0xFFFFFF)


def grad(x, y, u, v, *cs):
    return sk.GradientShader.MakeLinear([(x, y), (u, v)], list(map(col, cs)), None)


def paint(c, l=0):
    p = sk.Paint(AntiAlias=True)
    if type(c) in [str, int]:
        p.setColor(col(c))
    else:
        p.setShader(c)
    if l:
        p.setStyle(sk.Paint.kStroke_Style)
        p.setStrokeWidth(l)
        p.setStrokeCap(sk.Paint.kRound_Cap)
        p.setStrokeJoin(sk.Paint.kRound_Join)
    return p


@contextmanager
def g(x=0, y=0, s=1, a=0, sy=None):
    C.save()
    C.translate(x, y)
    if a:
        C.rotate(a)
    C.scale(s, s if sy == None else sy)
    try:
        yield
    finally:
        C.restore()


@contextmanager
def cam(x, y, z=1, a=0):
    with g(800, 450, z, a):
        C.translate(-x, -y)
        yield


def clip(x, y, w, h, r=0):
    C.clipRRect(sk.RRect.MakeRectXY(sk.Rect.MakeXYWH(x, y, w, h), r, r), True)


def rect(x, y, w, h, c, r=0, b=None, l=6):
    area = sk.Rect.MakeXYWH(x, y, w, h)
    if c != None:
        C.drawRoundRect(area, r, r, paint(c))
    if b != None:
        C.drawRoundRect(area, r, r, paint(b, l))


def dot(x, y, r, c, b=None, l=5):
    if r <= 0:
        return
    if c != None:
        C.drawCircle(x, y, r, paint(c))
    if b != None:
        C.drawCircle(x, y, r, paint(b, l))


def ov(x, y, w, h, c, b=None, l=5):
    area = sk.Rect.MakeLTRB(x - w, y - h, x + w, y + h)
    if c != None:
        C.drawOval(area, paint(c))
    if b != None:
        C.drawOval(area, paint(b, l))


def line(x, y, u, v, c=K, l=6):
    C.drawLine(x, y, u, v, paint(c, l))


def path(pts, c=None, b=K, l=6, closed=False):
    p = sk.Path()
    p.moveTo(*pts[0])
    for a in pts[1:]:
        if len(a) == 2:
            p.lineTo(*a)
        elif len(a) == 4:
            p.quadTo(*a)
        else:
            p.cubicTo(*a)
    if closed:
        p.close()
    if c != None:
        C.drawPath(p, paint(c))
    if b != None:
        C.drawPath(p, paint(b, l))


def poly(pts, c, b=None, l=5):
    path(pts, c, b, l, True)


def curve(pts, c=K, l=6):
    path(pts, None, c, l)


def text(x, y, st, z=40, c=K, face=0):
    font = sk.Font(fonts[face], z)
    font.setHinting(sk.FontHinting.kNone)
    font.setSubpixel(True)
    C.drawString(st, x - font.measureText(st) / 2, y + z * 0.35, font, paint(c))


def glow(x, y, r, c, p):
    if r > 0 and p > 0:
        dot(x, y, r, sk.GradientShader.MakeRadial((x, y), r, [al(c, p), al(c, 0)]))


def star(x, y, s=10, c=WH, a=0):
    if s < 0.3:
        return
    with g(x, y, s, a):
        poly(
            [
                (0, -1),
                (0.11, -0.12, 0.82, 0),
                (0.11, 0.13, 0, 1),
                (-0.11, 0.12, -0.82, 0),
                (-0.11, -0.12, 0, -1),
            ],
            c,
        )


def spark(x, y, t, a, r=113, d=0.68, c=Y, n=9):
    p = f(t, a, a + d)
    if 0 < p < 1:
        for j in range(n):
            h = 2 * pi * j / n + 0.2
            r1 = r * (0.97 - 0.52 * (1 - p) ** 2) * (0.98 + 0.14 * sin(4 * j))
            star(
                x + cos(h) * r1,
                y + sin(h) * r1,
                r * (0.115 + 0.06 * sin(j * 2.5)) * sin(pi * p),
                c,
                27 * p + j * 11,
            )


def rays(x, y, s, a=-50, c=RED):
    if s > 0:
        with g(x, y, s, a):
            for i in [-1, 0, 1]:
                with g(a=i * 25):
                    line(17, 0, 51 - abs(i) * 12, 0, c, 8)


def bolt(x, y, r=6, c=G):
    dot(x, y, r, c, K, 2)
    line(x - r / 2, y + r / 2, x + r / 2, y - r / 2, K, 1.8)


def check(x, y, s=1, c=SEA):
    with g(x, y, s):
        curve([(-22, 0), (-6, 16), (23, -18)], c, 10)


def arrow(x, y, s=1, a=0, c=K):
    with g(x, y, s, a):
        line(-26, 0, 24, 0, c, 7)
        curve([(11, -13), (25, 0), (11, 13)], c, 7)


def mark(x, y, s=1, c=CY):
    with g(x, y, s):
        curve([(20, -25), (-14, -12), (-14, 12), (20, 25)], c, 7)
        for i, j in [(20, 25), (-14, 12), (-14, -12), (20, -25)]:
            dot(i, j, 7, c)


def brand(x, y, s=1, c=WH):
    with g(x, y, s):
        mark(-135, 1, 1, MINT if c == WH else RED)
        text(32, -3, "contextd", 61, c)


def hand(x, y, s=1, a=0):
    with g(x, y, s, a):
        ov(0, 1, 17, 17, WH, K, 5)
        curve([(-12, 1), (-21, -11, -11, -14), (-8, -15, -4, -8)], K, 5)
        curve([(-11, 0), (-18, -9, -11, -12), (-9, -12, -6, -7)], WH, 4)


def person(
    x,
    y,
    s,
    t,
    act="happy",
    look=1,
    h1=(-89, 220),
    h2=(104, 216),
    nod=0,
    walk=0,
    hat=1,
    lean=0,
    cloth=RED,
):
    with g(x, y, s):
        # articulated stick figure with planted feet
        lift = -9 * abs(walk)
        neck = 93 + lift + 3 * sin(t * 4)
        for i in [-1, 1]:
            phase = i * walk
            fx = i * 51 + 42 * phase
            fy = 351 - 32 * max(0, phase)
            curve(
                [(0, 233 + lift), (i * 17 + 46 * phase, 291 - 22 * phase), (fx, fy)],
                K,
                22,
            )
            with g(fx, fy, 1, phase * 10):
                poly(
                    [(-16, -10), (12, -10), (37, -6, 37, 7), (36, 13), (-17, 13)],
                    K,
                    K,
                    5,
                )
                line(-14, 10, 34, 10, W, 4)
        curve([(0, 238 + lift), (lean * 0.3, 147, lean * 0.72, neck - 24)], K, 25)
        for i, (xx, yy) in [(-1, h1), (1, h2)]:
            ax = lean * 0.68
            ay = neck + 7
            l = max(1, hypot(xx - ax, yy - ay))
            bend = min(52, max(0, 154 - l) * 0.65)
            ex = (xx + ax) / 2 - i * (yy - ay) / l * bend
            ey = (yy + ay) / 2 + i * (xx - ax) / l * bend
            curve([(ax, ay), (ex, ey), (xx, yy)], K, 17)
            hand(xx, yy, 1.03, math.degrees(math.atan2(yy - ey, xx - ex)) + 90)
        with g(lean * 0.72, neck):
            w = 10 * sin(t * 5)
            poly(
                [
                    (0, 0),
                    (-51, -10, -83, 35 + w, -153, 14 + w),
                    (-131, 38 + w),
                    (-158, 57 + w),
                    (-82, 77 + w, -49, 25, -4, 24),
                ],
                cloth,
                K,
                6,
            )
            curve([(-33, 13), (-74, 18, -92, 54 + w, -125, 40 + w)], al(K, 0.34), 4)
            rect(-44, -23, 89, 45, cloth, 16, K, 6)
            line(-28, 9, 25, 3, al(K, 0.28), 5)
        with g(lean, neck - 93, 1, nod):
            if hat == 2:
                dot(-69, -75, 54, D, K, 7)
                ov(0, -7, 109, 110, D, K, 8)
            dot(0, 0, 96, "F0CDA4", K, 8)
            ov(4, -5, 88, 87, WH)
            if hat == 1:
                with g(-5, -65, 1, -9):
                    poly(
                        [
                            (-95, 6),
                            (-114, -47, -71, -83, 11, -75),
                            (69, -72, 98, -49, 94, -13),
                            (93, 3),
                        ],
                        RED,
                        K,
                        8,
                    )
                    curve([(-83, -31), (-70, -59, -18, -60)], "FF9E7F", 6)
                    rect(-91, -18, 184, 27, N, 9, K, 6)
                    line(-80, -8, 78, -8, G, 4)
                    poly(
                        [
                            (-44, 5),
                            (100, -1),
                            (151, 2, 138, 20, 96, 22),
                            (14, 23, -36, 18, -44, 5),
                        ],
                        K,
                        K,
                        3,
                    )
                    dot(24, -33, 22, G, K, 6)
                    star(24, -33, 15, W)
            elif hat == 2:
                poly(
                    [
                        (-100, 24),
                        (-115, -62, -58, -105, 1, -105),
                        (62, -101, 104, -67, 102, -6),
                        (53, -8, 26, -41, 20, -64),
                        (-37, -14, -77, -45, -100, 24),
                    ],
                    D,
                    K,
                    6,
                )
                dot(-95, 36, 10, G, K, 4)
            else:
                curve([(-17, -94), (-34, -123, -57, -116)], K, 8)
                curve([(-17, -94), (-17, -122, 10, -129)], K, 8)
            xx = look * 23
            for i in [-1, 1]:
                ex = xx + i * 29
                ey = 7 + 2 * i * look
                if act == "joy":
                    curve([(ex - 11, ey + 4), (ex, ey - 13, ex + 11, ey + 3)], K, 7)
                elif act == "effort":
                    curve(
                        [(ex + i * 9, ey - 9), (ex - i * 5, ey), (ex + i * 10, ey + 6)],
                        K,
                        6,
                    )
                else:
                    ov(ex, ey, 7.5, 14 - 12 * bump(t % 3.8, 0.8, 0.15), K)
                if act in ("lost", "alarm", "think", "work"):
                    slope = i * (5 if act in ("lost", "alarm") else -4)
                    fy = ey - 25 - (8 if act == "think" and i < 0 else 0)
                    curve(
                        [(ex - 11, fy - slope), (ex, fy - 6, ex + 10, fy + slope)], K, 5
                    )
                ov(ex + i * 14, ey + 22, 13, 5, "FFB897")
            if act == "alarm":
                ov(xx, 43, 10, 13, K)
            elif act == "joy":
                poly(
                    [
                        (xx - 21, 36),
                        (xx + 20, 35),
                        (xx + 15, 65, xx - 19, 64, xx - 21, 36),
                    ],
                    K,
                    K,
                    4,
                )
                ov(xx, 49, 10, 4, RED)
            elif act == "happy":
                curve([(xx - 15, 38), (xx, 54, xx + 17, 37)], K, 6)
            elif act in ("lost", "effort"):
                curve([(xx - 13, 43), (xx, 33, xx + 13, 43)], K, 5)
            else:
                line(xx - 9, 43, xx + 10, 42, K, 5)


def robot(x, y, s, t, act="ok", tilt=0, h1=(-112, 55), h2=(112, 55), alt=0):
    with g(x, y, s, tilt):
        main, hi, eye = (JADE, CY, MINT) if not alt else (V, P, P)
        glow(0, 99, 91, hi, 0.55)
        for j in [-1, 0, 1]:
            line(
                17 * j,
                83,
                18 * j,
                109 + 13 * sin(27 * t + j) + (10 if not j else 0),
                hi,
                8,
            )
        rect(-39, 54, 78, 33, L, 13, K)
        line(-20, 77, 20, 77, hi, 6)
        for i, (xx, yy) in [(-1, h1), (1, h2)]:
            curve([(i * 77, 16), (i * 94, yy + 8, xx, yy)], K, 11)
            dot(xx, yy, 14, G, K, 6)
        line(0, -59, 0, -99, K, 8)
        dot(0, -102, 13, RED, K, 5)
        dot(-4, -106, 4, W)
        rect(-108, -24, 216, 54, G, 15, K, 6)
        rect(-91, -73, 182, 142, main, 65 if alt else 44, K, 8)
        rect(-78, -61, 156, 114, hi, 52 if alt else 36)
        rect(-72, -56, 144, 104, K, 50 if alt else 31)
        for i in [-1, 1]:
            ex = i * 27 - 6
            ey = -8
            if act == "joy":
                curve([(ex - 11, ey + 2), (ex, ey - 14, ex + 11, ey + 2)], eye, 7)
            elif act == "lost":
                line(ex - 10, ey - i * 6, ex + 10, ey + i * 6, G, 7)
            elif act == "sleep":
                line(ex - 9, ey, ex + 8, ey, eye, 7)
            else:
                ov(ex, ey, 7, 14 - 11 * bump(t % 2.95, 0.19, 0.16), eye)
            line(ex - 5 + i * 16, 12, ex + 6 + i * 16, 12, RED, 4)
        if act == "joy":
            curve([(-14, 15), (-5, 27, 6, 15)], eye, 5)
        elif act == "alarm":
            ov(-4, 19, 8, 9, eye)
        else:
            line(-10, 18, 1, 18, eye, 4)
        for j in [-1, 1]:
            dot(j * 42, 54, 3, K)


def ticket(x, y, s=1, a=0):
    with g(x, y, s, a):
        rect(-91, -52, 182, 104, W, 14, K, 6)
        rect(-91, -52, 182, 24, RED, 10, K, 5)
        for i in range(5):
            line(39, -22 + i * 15, 39, -17 + i * 15, K, 3)
        railicon(-25, 7, 0.59)
        for i in range(6):
            line(50 + 5 * i, -15, 50 + 5 * i, 31, K, 1 + i % 3)


def railicon(x, y, s=1):
    with g(x, y, s):
        rect(-35, -41, 70, 71, RED, 14, K, 6)
        rect(-26, -30, 52, 31, WH, 6, K, 4)
        for i in [-1, 1]:
            dot(19 * i, 15, 6, Y)
            line(15 * i, 30, 29 * i, 47, K, 6)
        line(-20, 40, 20, 40, K, 6)


def coin(x, y, s=1, a=0):
    with g(x, y, s, a):
        dot(0, 4, 42, O, K, 6)
        dot(0, -2, 41, G, K, 5)
        dot(0, -2, 32, Y, O, 4)
        text(0, -4, "₫", 45, K, 2)


def clock(x, y, s=1, minute=0):
    with g(x, y, s):
        dot(0, 0, 44, W, K, 7)
        for i in range(12):
            with g(a=i * 30):
                line(0, -36, 0, -31 if i % 3 == 0 else -34, L, 2.5)
        with g(a=minute * 0.12 - 49):
            line(0, 0, 0, -20, K, 6)
        with g(a=minute):
            line(0, 0, 0, -29, RED, 5)
        dot(0, 0, 4, K)


def refresh(x, y, s=1, c=K):
    with g(x, y, s):
        for j in [0, 180]:
            with g(a=j):
                curve([(-35, -2), (-32, -34, 7, -48, 29, -19)], c, 8)
                curve([(30, -35), (30, -17), (13, -18)], c, 8)


def shield(x, y, s=1):
    with g(x, y, s):
        poly(
            [
                (0, -49),
                (42, -33),
                (39, 6),
                (30, 38, 0, 52),
                (-32, 40, -39, 6),
                (-42, -33),
            ],
            SEA,
            K,
            5,
        )
        check(0, 0, 0.95, WH)


def glyph(x, y, s, kind):
    with g(x, y, s):
        if kind == 0:
            clock(0, 0, 1, 65)
        if kind == 1:
            rect(-32, -48, 64, 96, L, 11, K, 6)
            rect(-24, -38, 48, 69, WH, 5)
            rect(-18, -4, 36, 22, RED, 6)
            dot(0, 39, 4, WH)
        if kind == 2:
            coin(0, 0)
        if kind == 3:
            poly([(-47, 37), (-5, -42), (4, -42), (47, 37)], G, K, 6)
            line(0, -14, 0, 7, K, 7)
            dot(0, 23, 4, K)
        if kind == 4:
            shield(0, 0)
        if kind == 5:
            railicon(0, 0)
        if kind == 6:
            poly([(-47, 8), (47, 8), (26, 41), (-25, 41)], RED, K, 6)
            poly([(-5, 0), (-5, -44), (34, 0)], WH, K, 6)
            line(-11, 5, -11, -46, K, 5)
        if kind == 7:
            text(0, 0, "?", 86, RED)
        if kind == 8:
            refresh(0, 0, 1.09, SEA)
        if kind == 9:
            ticket(0, 0, 0.58, 6)


def paper(x, y, s=1, a=0, kind=4, c=W):
    with g(x, y, s, a):
        poly([(-74, -90), (38, -90), (74, -54), (74, 91), (-74, 91)], c, K, 6)
        poly([(38, -90), (38, -54), (74, -54)], T, K, 4)
        glyph(-4, -23, 0.87, kind)
        for i in range(3):
            line(-46, 32 + i * 16, 43 - 23 * (i == 2), 32 + i * 16, "B59472", 6)


def case(x, y, s=1, a=0, opened=0, items=(), logo=False, tag=None):
    with g(x, y, s, a):
        # brass double-latch travel case
        if opened > 0.01:
            with g(0, -73, 1, 0, opened):
                rect(-152, -172, 304, 186, R, 28, K, 8)
                rect(-136, -156, 272, 157, D, 14, K, 5)
                curve([(-109, -132), (0, -58), (109, -132)], T, 8)
                curve([(-109, -37), (0, -103), (109, -37)], T, 8)
                rect(-55, -106, 110, 53, K, 11)
                mark(0, -79, 0.63, MINT)
        rect(-49, -116 + opened * 33, 98, 65, B, 14, K, 8)
        rect(-31, -96 + opened * 33, 62, 55, K, 7)
        rect(-161, -78, 322, 200, O, 32, K, 9)
        if opened > 0.01:
            rect(-145, -75, 290, 108, K, 17)
        for i, v in enumerate(items):
            if opened > 0.01:
                q = i - (len(items) - 1) * 0.5
                paper(q * 83, -64 * opened - 32, 0.78, 15 * q, v, WH)
        with g(0, 115, 1, 0, 1 - 0.46 * opened):
            rect(-161, -201, 322, 201, G, 29, K, 8)
            line(-140, -176, 140, -176, Y, 6)
            for i in [-1, 1]:
                rect(i * 106 - 16, -201, 32, 201, R, 6, K, 5)
                line(i * 106 - 5, -191, i * 106 - 5, -12, RED, 4)
            line(-158, -142, 158, -142, K, 5)
            for i in [-1, 1]:
                rect(i * 106 - 22, -165, 44, 51, Y, 9, K, 5)
                rect(i * 106 - 10, -158, 20, 18, O, 3, K, 3)
                for j in [0, 1]:
                    rect(i * 142 - 15, -196 + j * 159, 30, 33, D, 8, K, 4)
                    dot(i * 142, -180 + j * 159, 4, G)
            if logo:
                rect(-94, -126, 188, 76, K, 12)
                brand(0, -88, 0.534)
            else:
                dot(0, -89, 51, K, G, 6)
                dot(0, -89, 41, None, L, 3)
                mark(0, -89, 1.04)
        if tag != None:
            with g(129, 9, 0.82, 18):
                line(0, -61, 0, 0, K, 5)
                rect(-45, -12, 90, 97, WH, 13, K, 5)
                dot(0, 0, 5, K)
                glyph(0, 39, 0.64, tag)


def book(x, y, w=135, h=30, c=RED, a=0):
    with g(x, y, 1, a):
        rect(-w * 0.5, -h / 2, w, h, c, h * 0.2, K, 4)
        rect(-w * 0.38, -h * 0.25, w * 0.88, h * 0.5, W, 3, K, 3)


def steam(t, x, y, amount=1):
    for i in range(10):
        p = (i * 0.1 + t * 0.33) % 1
        for j in [0, 1]:
            r = (20 + 106 * p) * amount * (1 + j * 0.2)
            dot(
                x - p * p * 900 * amount + sin(i * 4) * r * 0.64 - j * r * 0.58,
                y - p * 319 * amount + j * 0.35 * r,
                r,
                al(WH, (1 - p) * 0.74),
            )


def loco(x, y, s, t, move=1):
    with g(x, y, s):
        # y is rail head
        for i in range(4):
            u = -1000 - 733 * i
            rect(u, -115, 737, 40, K, 4)
            rect(u, -381, 692, 278, "983C34", 18, K, 9)
            rect(u - 5, -352, 697, 184, "FFE1A0", 14, K, 7)
            rect(u - 16, -411, 723, 63, N, 27, K, 8)
            rect(u - 14, -403, 716, 13, L, 6)
            for j in range(6):
                xx = u + 36 + j * 107
                rect(xx, -333, 83, 126, SKY, 20, K, 7)
                with g():
                    clip(xx, -333, 83, 126, 20)
                    poly(
                        [
                            (xx - 9, -220),
                            (xx + 65, -343),
                            (xx + 100, -343),
                            (xx + 21, -193),
                        ],
                        al(WH, 0.41),
                    )
                    if (i + j) % 3:
                        dot(xx + 31, -241, 23, N)
                        ov(xx + 32, -198, 37, 24, N)
            rect(u, -176, 690, 31, RED, 3, K, 4)
            for j in [79, 165, 523, 609]:
                dot(u + j, -49, 46, L, K, 7)
                dot(u + j, -49, 26, K)
        with g(0, sin(t * 16) * move * 1.6):
            rect(-286, -430, 275, 319, RED, 18, K, 10)
            rect(-311, -459, 316, 54, N, 24, K, 8)
            line(-286, -445, -24, -445, L, 7)
            rect(-247, -385, 153, 161, SKY, 20, K, 10)
            line(-175, -381, -175, -239, K, 7)
            poly([(-238, -257), (-145, -381), (-105, -377), (-222, -240)], al(WH, 0.36))
            rect(-42, -330, 480, 215, SEA, 65, K, 10)
            rect(-22, -309, 418, 25, JADE, 16)
            rect(-41, -169, 439, 39, N, 17)
            for j in [2, 171, 318]:
                rect(j, -330, 28, 210, G, 8, K, 6)
            rect(77, -383, 79, 67, G, 26, K, 7)
            poly([(259, -334), (317, -334), (333, -453), (233, -453)], N, K, 9)
            rect(219, -473, 127, 50, RED, 12, K, 8)
            rect(386, -337, 68, 226, N, 26, K, 9)
            dot(438, -260, 45, G, K, 8)
            dot(443, -265, 30, WH, K, 4)
            glow(450, -259, 87, Y, 0.48)
            rect(-303, -137, 802, 52, R, 12, K, 8)
            poly([(434, -84), (480, -84), (548, -15), (417, -15)], RED, K, 8)
            for j in range(4):
                line(435 + j * 16, -71, 445 + j * 22, -28, K, 6)
            for j in range(12):
                bolt(-279 + 60 * j, -110, 6, Y)
        u = t * move * 155
        for axle, r in [(-180, 84), (12, 84), (204, 84), (343, 53)]:
            with g(axle, -r, r / 82, u * 82 / r):
                dot(0, 0, 79, N, K, 9)
                dot(0, 0, 62, R, K, 5)
                for j in range(8):
                    with g(a=45 * j):
                        line(0, 0, 0, -56, RED, 11)
                dot(0, 0, 26, G, K, 6)
                dot(0, 0, 11, K)
        xx = cos(u * pi / 180) * 42
        yy = sin(u * pi / 180) * 42
        line(-183 + xx, -85 + yy, 204 + xx, -85 + yy, K, 25)
        line(-183 + xx, -85 + yy, 204 + xx, -85 + yy, W, 12)
        for j in [-180, 12, 204]:
            bolt(j + xx, yy - 85, 13)
        steam(t, 280, -472, 1)


def sky(t, dx=0, late=0):
    rect(
        -840,
        -550,
        3420,
        2210,
        grad(
            0,
            -42,
            0,
            740,
            *(
                ["3D8ACA", "B5E6EB", "FFE1A4"]
                if not late
                else ["534B87", "F78D73", "FFD477"]
            ),
        ),
    )
    sx = 1137 if not late else 386
    glow(sx, 267, 403, Y, 0.73)
    dot(sx, 267, 118, "FFF2B6")
    for i in range(10):
        xx = (i * 471 + dx * 0.16 - t * 9) % 2605 - 495
        yy = 58 + i * 183 % 258
        for j in range(3):
            ov(
                xx + j * 59,
                yy - 8 * (j % 2),
                58 + 9 * j,
                12 + 18 * (j % 2),
                al(W, 0.71),
            )
    for j in range(2):
        for i in range(8):
            x = (517 * i + 197 * j + dx * (0.19 + j * 0.2)) % 3900 - 1140
            y = 288 + 66 * sin(7.85 * i) + j * 135
            c = [["77B2BF", "478E91"], ["946483", "594D78"]][late][j]
            poly(
                [
                    (x - 535, 775),
                    (x - 194, y + 71),
                    (x - 114, y + 86),
                    (x, y),
                    (x + 58, y + 62),
                    (x + 104, y + 43),
                    (x + 500, 775),
                ],
                c,
            )
            poly(
                [
                    (x - 114, y + 86),
                    (x, y),
                    (x + 58, y + 62),
                    (x + 104, y + 43),
                    (x + 176, y + 110),
                    (x + 63, y + 81),
                    (x + 49, y + 103),
                    (x - 8, y + 62),
                ],
                al(W, 0.68 if not late else 0.3),
            )
    for i in range(28):
        x = (i * 149 + dx * 0.47) % 3236 - 737
        z = 62 + 37 * sin(i * 91)
        dot(x, 633 - 23 * cos(i), z, "326F70" if not late else "463C61")
    for i in range(4):
        x = 113 + ((1530 + dx * 0.22 - t * 38 + 42 * i) % 1841)
        y = 169 + 23 * sin(4 * i) + 5 * sin(t * 4 + i)
        v = 9 * sin(5 * t + i)
        curve(
            [(x - 15, y - v), (x - 2, y - 4, x, y + 3), (x + 6, y - 5, x + 15, y - v)],
            N,
            3.2,
        )


def scene_platform(t, finish=False):
    if not finish:
        cx = k(t, (0, 744), (2.3, 788), (4.72, 814), (6.74, 778))
        cy = k(t, (0, 447), (2.44, 495), (4.76, 444), (6.8, 445))
        z = k(t, (0, 1.02), (2.58, 1.32), (4.33, 1.13), (6.8, 1.17))
    else:
        cx = k(t, (76.4, 782), (77.96, 740), (80.45, 793))
        cy = k(t, (76.44, 501), (78.99, 429), (80.4, 416))
        z = k(t, (76.3, 1.37), (78.4, 1.1), (80.73, 1.01))
    with cam(cx, cy, z):
        sky(t, -40 * t, int(finish))
        source = (
            -644 + 1635 * (1 - (1 - f(t, -1, 3.6)) ** 2)
            if not finish
            else 986 + 400 * e(t, 78.51, 81.66)
        )
        loco(source, 632, 0.87, t if finish else min(3.6, t), 0.64)
        rect(-800, 610, 3340, 425, grad(0, 613, 0, 936, "BA714F", "F9C890"), 0, K, 7)
        for i in range(-7, 8):
            line(790 + i * 190, 612, 790 + i * 353, 960, "9F5C41", 4)
        for y in [678, 787, 932]:
            line(-600, y, 2200, y, "9F5C41", 4)
        rect(-480, 633, 2770, 16, Y)
        for i in range(24):
            rect(-190 + i * 91, 638, 54, 6, O, 3)
        for x in [118, 1435]:
            with g(x + (cx - 800) * 0.37, 0):
                rect(-42, -9, 84, 686, N, 5, K, 8)
                line(-22, -1, -22, 664, L, 11)
                rect(-69, 576, 138, 108, SEA, 13, K, 8)
                for h in (188, 475, 564):
                    rect(-54, h, 108, 31, JADE, 10, K, 6)
                for v in [-1, 1]:
                    curve([(v * 20, 262), (v * 69, 75, v * 310, 61)], K, 29)
                    curve([(v * 20, 262), (v * 69, 75, v * 310, 61)], SEA, 16)
                    dot(v * 94, 114, 32, None, N, 11)
        rect(-690, -140, 2760, 192, N, 0, K, 9)
        line(-500, 32, 2200, 32, SEA, 8)
        for j in range(23):
            rect(-183 + j * 85, 39, 85, 46, WH if j % 2 else RED, 11, K, 4)
        for i in [288, 1227]:
            line(i, 55, i, 124, K, 6)
            ov(i, 143, 48, 24, G, K, 6)
            rect(i - 60, 101, 120, 38, N, 17, K, 6)
            glow(i, 176, 88, Y, 0.33)
        clock(1391, 289, 1.45, 25 + t * 4.6)
        xx = (
            k(t, (0, 229), (1.93, 472), (3.86, 414), (6.85, 404)) if not finish else 421
        )
        yy = 416
        ov(xx, 786, 122, 18, al(K, 0.24))
        ov(788 - 243 * (1 - e(t, -0.08, 1.69)), 791, 225, 20, al(K, 0.24))
        wave = gate(t, 78, 78.44, 79.97, 80.59)
        prop = gate(t, 1.11, 2.23, 4.05, 5.29)
        person(
            xx,
            yy,
            1.01,
            t,
            (
                "joy"
                if finish
                else "happy"
                if t < 2.35
                else "think"
                if t < 4.5
                else "joy"
            ),
            1,
            (-93 - 44 * wave, 209 - 216 * wave + 32 * sin(t * 13) * wave),
            (128 + 26 * prop, 178 - 82 * prop),
            4 * sin(t * 3),
            sin(t * 10) * (1 - e(t, 1.04, 1.98)) if not finish else 0,
            lean=15 * sin(3 * t),
        )
        rx = 1166 + 36 * sin(t * 2.3)
        ry = 459 + 31 * sin(t * 4.1)
        ov(rx, 775, 119, 12, al(K, 0.18))
        robot(
            rx,
            ry,
            1.36,
            t,
            "joy" if finish or t > 4.55 else "ok" if t < 2.45 else "alarm",
            sin(3 * t) * 6,
            (-120, 22),
            (108 + 13 * wave, 39 - 90 * wave + 19 * wave * sin(t * 12)),
        )
        y = 650 - 27 * bump(t, 1.84, 0.39) + 10 * bump(t, 2.25, 0.21)
        case(
            788 - 243 * (1 - e(t, -0.08, 1.69)),
            y,
            1.24,
            0,
            0 if finish else e(t, 2.56, 3.09),
            (),
            finish,
            5 if finish else None,
        )
        if not finish:
            if t < 4.58:
                with g(
                    836,
                    331,
                    pop(t, 2.69, 0.41) * (1 - e(t, 4.23, 4.58)),
                    6 * sin(t * 5),
                ):
                    dot(0, 0, 73, WH, K, 6)
                    text(0, -3, "?", 103, RED)
                spark(790, 604, t, 2.03, 228, 0.57, Y)
            else:
                for j in [-1, 1]:
                    q = pop(t, 4.56 + (j + 1) * 0.2)
                    if q < 0.02:
                        continue
                    with g(790 + 137 * j, 288 + 17 * sin(4 * t + j), q, j * 8):
                        dot(0, 0, 111, W, K, 6)
                        dot(0, 0, 99, SKY)
                        with g():
                            c = sk.Path()
                            c.addCircle(0, 0, 99)
                            C.clipPath(c, True)
                            dot(37, -51, 28, Y)
                            if j < 0:
                                poly(
                                    [
                                        (-149, 98),
                                        (-16, -68),
                                        (33, -3),
                                        (53, -24),
                                        (131, 76),
                                        (71, 116),
                                        (-70, 110),
                                    ],
                                    SEA,
                                    K,
                                    5,
                                )
                                poly(
                                    [
                                        (-57, -16),
                                        (-16, -68),
                                        (16, -23),
                                        (-2, -27),
                                        (-17, -13),
                                        (-28, -29),
                                    ],
                                    WH,
                                    K,
                                    4,
                                )
                            else:
                                rect(-109, 25, 227, 103, JADE)
                                ov(0, 83, 92, 56, G, K, 4)
                                curve([(19, 49), (13, -25, -23, -24)], B, 14)
                                for a in [-80, -28, 13, 64]:
                                    with g(-23, -24, 1, a):
                                        poly(
                                            [
                                                (0, 0),
                                                (-35, -43, 0, -60),
                                                (20, -36, 0, 0),
                                            ],
                                            SEA,
                                            K,
                                            4,
                                        )


def compartment(t, evening=0):
    rect(
        -830,
        -460,
        3540,
        1900,
        grad(0, -55, 0, 960, *([N, SEA, N] if not evening else ["643A42", D, N])),
    )
    for j in range(23):
        line(-340 + j * 104, -50, -340 + j * 104, 991, al(K, 0.29), 4)
    for x in [-1101, 202, 1505]:
        rect(x, -16, 1180, 702, G, 88, K, 9)
        rect(x + 16, 1, 1148, 660, N, 71, K, 6)
        with g():
            clip(x + 39, 21, 1103, 615, 56)
            sky(t, -231 * t - 200, int(evening))
            for j in range(9):
                u = (j * 250 - t * 572) % 2171 - 317
                v = 551 + 23 * sin(j * 8)
                for r in [0, 1, 2]:
                    dot(
                        u + 73 * r,
                        v + 12 * r,
                        70 + 19 * sin(r * 3 + j),
                        "215964" if not evening else "403755",
                    )
            for j in range(3):
                w = (t * -1460 + 1420 * j) % 4250 - 230
                rect(w, 42, 20, 699, L)
                rect(w - 52, 98, 122, 20, N)
            for j in [33, 432, 852]:
                z = j + x
                poly(
                    [(z + 70, 0), (z + 162, 0), (z - 132, 647), (z - 224, 647)],
                    al(WH, 0.13),
                )
            rect(x + 580, -41, 27, 706, N, 3, K, 4)
        for j in [x + 36, x + 1146]:
            with g(j, 0, 1 if j < x + 100 else -1, 0, 1):
                poly(
                    [
                        (-29, -20),
                        (165, -20),
                        (120, 283, 12, 417),
                        (84, 530, 69, 663),
                        (-24, 662),
                    ],
                    RED if not evening else R,
                    K,
                    7,
                )
                curve([(91, 0), (77, 264, 9, 414)], R if not evening else D, 9)
                rect(-32, 398, 80, 38, Y, 8, K, 6)
        rect(x - 10, 644, 1200, 46, B, 16, K, 7)
        line(x + 9, 656, x + 1161, 656, T, 7)
    rect(-600, -140, 2900, 191, D, 12, K, 7)
    line(-500, 18, 2188, 18, T, 11)
    for x in (34, 1575):
        rect(x - 175, 295, 351, 691, R, 71, K, 10)
        rect(x - 163, 313, 319, 664, RED, 69, K, 5)
        for j in range(4):
            line(x - 112 + j * 72, 364, x - 112 + j * 72, 911, R, 6)


def table(y=710):
    rect(-645, y, 2980, 497, D, 0, K, 8)
    rect(-588, y, 2890, 75, B, 0, K, 8)
    rect(-640, y, 2900, 53, T, 0, K, 6)
    line(-624, y + 13, 2318, y + 13, S, 7)
    for i in range(20):
        line(-469 + i * 126, y + 29, -437 + i * 126, y + 29, B, 4)
    for j in range(10):
        xx = -242 + j * 245
        rect(xx, y + 100, 210, 190, N, 15, K, 7)
        rect(xx + 47, y + 127, 116, 22, G, 10, K, 5)


def cup(x, y, t):
    with g(x, y):
        ov(56, -44, 30, 28, None, K, 23)
        ov(56, -44, 30, 28, None, WH, 12)
        rect(-51, -101, 106, 101, WH, 19, K, 6)
        ov(2, -95, 54, 14, WH, K, 6)
        ov(2, -93, 44, 9, D)
        railicon(1, -42, 0.62)
        for j in range(2):
            u = (t * 0.63 + j * 0.54) % 1
            curve(
                [
                    (15 * j, -118 - u * 43),
                    (25, -138 - u * 54, -29, -143 - u * 40, 23 * j, -178 - u * 40),
                ],
                al(WH, 0.84 * (1 - u)),
                6,
            )


def laptop(x, y, s=1):
    with g(x, y, s):
        poly(
            [
                (-134, 0),
                (-177, -201),
                (-182, -232, -150, -232),
                (142, -232),
                (164, -232, 164, -201),
                (199, -8),
            ],
            L,
            K,
            8,
        )
        poly([(-115, -32), (-154, -213), (143, -213), (178, -32)], N, K, 5)
        with g(6, -123, 0.9, -7):
            curve([(-30, -20), (-57, 0), (-30, 22)], CY, 10)
            line(13, -40, -14, 40, G, 9)
            curve([(30, -20), (57, 0), (30, 22)], CY, 10)
        rect(-207, -27, 431, 27, CY, 10, K, 6)
        rect(63, -19, 134, 10, N, 3)


def overload(t):
    cx = k(
        t,
        (6.37, 593),
        (9.97, 787),
        (11.89, 901),
        (13.7, 937),
        (15.9, 830),
        (17.92, 795),
    )
    cy = k(t, (6.5, 423), (10, 455), (12.3, 465), (15.8, 415), (17.99, 420))
    z = k(
        t,
        (6.65, 1.28),
        (9.7, 1.04),
        (12.2, 1.12),
        (13.2, 1.16),
        (16.98, 1.24),
        (17.91, 1.08),
    )
    shake = bump(t, 11.88, 0.48)
    with cam(cx, cy + 6 * sin(t * 66) * shake, z, 1.4 * shake):
        compartment(t)
        dy = gate(t, 10.19, 10.78, 12.62, 13.25)
        person(
            374,
            359,
            1.47,
            t,
            "work"
            if t < 9.74
            else "effort"
            if dy > 0.3
            else "think"
            if t < 15.47
            else "lost",
            1,
            (-66, 215),
            (125 + 40 * dy, 202 + 8 * sin(t * 24) - 136 * dy),
            -3 + 5 * sin(t * 2),
            lean=21 * sin(t * 2.7),
        )
        table(721)
        cup(153, 719, t)
        laptop(648, 717, 1)
        press = gate(t, 11.24, 12.06, 12.66, 13.29)
        bx = 1157 + 23 * sin(t * 4) + 120 * press
        by = 228 + 13 * sin(4 * t) + 91 * press
        robot(
            bx,
            by,
            1.07,
            t,
            "alarm"
            if 10.37 < t < 11.75
            else "sleep"
            if t < 13.08 and t >= 11.75
            else "lost"
            if t > 14.41
            else "ok",
            5 * sin(3 * t) + 8 * press,
        )
        case(1123, 605, 0.95, 0, 1)
        if 9.73 < t < 13.58:
            for i in range(25):
                p = f(t, 9.84 + i * 0.067, 10.68 + i * 0.067)
                u = e(t, 12.45 + 0.012 * i, 13.23 + 0.012 * i)
                if not 0 < p or u >= 1:
                    continue
                x = mix(600, 1106 + 115 * sin(i * 7), p) + 680 * u * cos(i * 2.5)
                y = mix(567, 605 - 13 * i, p) - 343 * sin(pi * p) - 876 * u
                paper(
                    x,
                    y,
                    (0.53 + 0.33 * p) * min(1, p * 4),
                    p * 87 + sin(15 * i) * 12 + 134 * u,
                    i % 7,
                )
            rays(1300, 330, press * 1.4, -56, RED)
        if t >= 13.34:
            p = e(t, 13.37, 14.55)
            with g(
                mix(619, 955, p),
                494 - 184 * sin(pi * p) - 77 * p,
                pop(t, 13.33),
                -14 * sin(t * 2),
            ):
                rect(-100, -42, 200, 84, WH, 27, K, 6)
                poly([(-62, 36), (-68, 61), (-30, 38)], WH, K, 5)
                for j in range(3):
                    dot(j * 36 - 36, 4 * sin(t * 7 + j), 8, K)
            if t > 14.76:
                with g(bx + 139, by - 40, pop(t, 14.75), sin(t * 5) * 7):
                    dot(0, 0, 56, Y, K, 6)
                    text(0, 0, "?", 76)
                for i in range(3):
                    u = pop(t, 15.37 + 0.36 * i, 0.4)
                    if u > 0:
                        with g(648 + i * 133, 180 + sin(t * 4 + i) * 14, u, i * 11 - 9):
                            dot(0, 0, 62, W, K, 6)
                            glyph(0, 0, 0.86, [0, 4, 2][i])


def title(t):
    cx = k(t, (17.44, 799), (18.81, 826), (19.8, 799), (22.97, 776))
    cy = k(t, (17.41, 566), (18.61, 502), (20.74, 409), (22.76, 432))
    z = k(t, (17.39, 2.35), (18.66, 1.64), (20.38, 1.14), (22.73, 1.09))
    with cam(cx, cy, z, 2.4 * sin(2 * t) * (0.95 - e(t, 17.48, 20.4))):
        compartment(t)
        person(
            301,
            422,
            1.35,
            t,
            "think" if t < 20.3 else "happy",
            1,
            (-82, 192),
            (141, 149 + 21 * sin(t * 4)),
            6 * sin(t * 3.5),
        )
        robot(
            1297,
            390 + 27 * sin(t * 4),
            1.48,
            t,
            "joy" if t < 19.92 else "ok",
            -8 * sin(3 * t),
        )
        table(753)
        cup(167, 751, t)
        case(800, 544, 1.73 + 0.11 * bump(t, 18.06, 0.5), 0, 0, (), True)
        spark(801, 502, t, 17.87, 274, 1.12, WH, 11)
        for j, kind in enumerate([0, 1, 2, 3, 4]):
            q = pop(t, 19.17 + 0.28 * j, 0.59)
            if q < 0.001:
                continue
            u = (j - 2) * 0.525 + 0.14 * sin(2.55 * t)
            x = 808 + 360 * sin(u)
            y = 467 - 303 * cos(u) + 14 * sin(4 * t + j)
            with g(x, y, q, u * 16):
                if j == 2 and t > 20.71:
                    dot(0, 0, 80, Y, K, 7)
                    text(0, 0, "?", 111, K)
                else:
                    paper(0, 0, 0.65, 0, kind)
                spark(0, 0, t, 19.4 + 0.28 * j, 95, 0.57, G)


def crossing(t, last=0):
    u = f(t, 79.94, 84.4) if last else f(t, 22.36, 26.54)
    with cam(793 + 77 * u, 429 + 10 * sin(u * pi), 1.08 + 0.09 * (1 - u), 0):
        sky(t, -413 * u, last)
        rect(
            -691,
            644,
            2810,
            593,
            grad(
                0,
                650,
                0,
                980,
                *(["75C6C2", "27777D"] if not last else ["F7B173", "4F4B7D"]),
            ),
        )
        for j in range(75):
            x = (j * 293.21 - 353 * u) % 2120 - 239
            y = 642 + (213 * j) % 380
            line(
                x,
                y,
                x + 16 + 17 * cos(j + t),
                y,
                al(WH, 0.5 + 0.23 * cos(3 * t + j)),
                3,
            )
        for j in range(8):
            x = 343 * j - 397 - 163 * u
            poly(
                [
                    (x, 553),
                    (x + 345, 553),
                    (x + 345, 962),
                    (x + 307, 962),
                    (x + 307, 761),
                    (x + 307, 576, x + 34, 575, x + 34, 761),
                    (x + 34, 962),
                    (x, 962),
                ],
                B if not last else D,
                K,
                6,
            )
            curve(
                [(x + 10, 789), (x + 10, 561, x + 329, 554, x + 330, 784)],
                T if not last else B,
                12,
            )
        rect(-401, 532, 2710, 59, N, 0, K, 6)
        rect(-396, 546, 2687, 15, T)
        for j in range(38):
            rect(j * 64 - 400 - 163 * u, 521, 48, 15, D, 3, K, 4)
        xx = mix(151, 1474, u) if not last else mix(552, 2294, u)
        loco(xx, 521, 0.674, t, 1.72)
        for j in range(16):
            x = j * 223 - 804 - 1044 * u
            y = 929 + sin(5 * j) * 44
            dot(x, y, 103 + (j % 3) * 25, "126565" if not last else "28374B")
            for k1 in range(3):
                x1 = x - 87 + 56 * k1
                poly(
                    [
                        (x1, y - 21),
                        (x1 - 31, y - 73, x1 + 10, y - 99),
                        (x1 + 27, y - 64, x1, y - 21),
                    ],
                    SEA if not last else L,
                )
        # birds and dramatic parallax poles
        for j in range(2):
            pole = 1588 + j * 1850 - 3492 * u
            rect(pole, 19, 46, 1092, K, 9)
            rect(pole - 74, 73, 190, 27, N, 6, K, 7)
            for m in [-1, 1]:
                rect(pole + 6 + m * 64, 38, 31, 37, L, 6, K, 6)
        if last:
            p = pop(t, 80.56, 0.77)
            if p > 0.01:
                with g(799, 182, p):
                    rect(-227, -61, 454, 125, N, 54, K, 7)
                    rect(-215, -50, 430, 100, None, 40, G, 3)
                    brand(0, 1, 1.31)
                    spark(0, 0, t, 80.77, 263, 1.3, WH)


def phone(x, y, s, a, t, mode=0):
    with g(x, y, s, a):
        rect(-161, -274, 333, 566, L, 49, K, 7)
        rect(-169, -281, 330, 558, K, 43, K, 5)
        rect(-151, -264, 294, 518, WH, 33, K, 4)
        with g():
            clip(-151, -264, 294, 518, 33)
            rect(-155, -270, 304, 199, SKY)
            dot(48, -182, 49, W)
            poly(
                [
                    (-163, -74),
                    (-99, -149),
                    (-75, -132),
                    (-24, -168),
                    (50, -94),
                    (101, -147),
                    (174, -85),
                    (155, -59),
                    (-162, -59),
                ],
                SEA,
            )
            for i in range(9):
                rect(-168 + i * 40 - ((92 * t) % 40), -88, 31, 6, K)
            railicon(0, -124, 0.88)
            rect(-132, -60, 255, 51, "F4E0BC", 9)
            dot(-103, -33, 8, K)
            dot(91, -33, 8, RED)
            line(-92, -33, 74, -33, N, 4)
            arrow(0, -33, 0.53, 0, RED)
            if mode == 0:
                ticket(-3, 59, 0.89, -6 + 1.7 * sin(t * 4))
                q = pop(t, 27.04, 0.41)
                if q > 0.02:
                    with g(-4, 166, q):
                        rect(-118, -36, 236, 73, SEA, 23, K, 5)
                        refresh(-80, 0, 0.57, W)
                        text(21, -3, "Đổi vé", 37, WH, 2)
                        if t > 30.89:
                            rect(-127, -45, 254, 91, None, 29, G, 4 + 2 * sin(9 * t))
                if t > 27.43:
                    p = gate(t, 27.38, 28.12, 28.66, 29.43)
                    if p > 0.06:
                        with g(28 + 85 * (1 - p), 187 + 119 * (1 - p), 1.19, -12):
                            poly(
                                [
                                    (0, 0),
                                    (0, 66),
                                    (18, 46),
                                    (29, 66),
                                    (43, 59),
                                    (32, 38),
                                    (59, 35),
                                ],
                                WH,
                                K,
                                4,
                            )
                spark(3, 165, t, 28.06, 116, 0.76, G)
            else:
                ticket(-3, 53, 0.79, -4)
                for j in range(2):
                    h = pop(t, 35.77 + 0.51 * j, 0.38)
                    if h < 0.01:
                        continue
                    with g(-1, 136 + 64 * j, h):
                        rect(-122, -28, 239, 55, "FFE0BD", 10)
                        coin(-88, 0, 0.51)
                        line(-44, -4, 5, -4, B, 6)
                        line(-44, 10, -8, 10, T, 5)
                        text(64, -3, "−1", 36, R)
            rect(-61, -270, 112, 25, K, 14)
            rect(-50, 235, 94, 6, K, 3)


def firsttask(t):
    cx = k(t, (26, 573), (27.31, 646), (29.14, 741), (31.65, 852), (33.33, 829))
    cy = k(t, (26, 433), (28.5, 453), (30.23, 404), (33.4, 438))
    with cam(cx, cy, 1.065 + 0.09 * sin(1.9 * t)):
        compartment(t)
        person(
            319,
            398,
            1.44,
            t,
            "happy" if t < 30.34 else "work",
            1,
            (-78, 223),
            (142, 179 + 19 * sin(t * 5)),
            5 * sin(t * 4),
        )
        table(766)
        cup(165, 762, t)
        px = 735 + 16 * cos(t * 3)
        phone(px, 435, 1.04, 2.67 * sin(t * 2.4), t)
        robot(
            1227,
            290 + 25 * sin(4.2 * t),
            1.16,
            t,
            "joy" if t > 31.74 else "ok",
            7 * sin(t * 3),
            (-111, 48),
            (104, 59),
        )
        if t <= 32.4:
            case(1221, 666, 0.84, 0, 1, ())
        for j in range(2):
            a = 29.16 + 1.46 * j
            u = e(t, a, a + 0.47)
            v = e(t, a + 0.98, a + 1.63)
            if u <= 0 or t > 32.4:
                continue
            x = mix(px + 128, 1002, u) + v * (156 + 100 * j)
            y = mix(453, 342 + 65 * j, u) + v * (244 - 65 * j) - 60 * sin(pi * v)
            paper(
                x,
                y,
                (1.11 - 0.44 * v) * pop(t, a, 0.47),
                -9 + 15 * j + sin(t * 5) * 3,
                j,
            )
            if v < 0.18:
                spark(1000, 335 + 65 * j, t, a + 0.19, 126, 0.6)
        if t > 32.4:
            p = e(t, 32.36, 32.91)
            case(1221, 666, 0.84, 0, 1 - p, [0, 1], False, 8 if p > 0.8 else None)


def secondtask(t):
    cx = k(
        t,
        (32.76, 809),
        (34.15, 795),
        (36.52, 864),
        (38.95, 919),
        (41.7, 786),
        (42.9, 768),
    )
    with cam(
        cx,
        435,
        k(
            t,
            (32.91, 1.05),
            (35.71, 1.22),
            (36.57, 1.29),
            (38.04, 1.03),
            (39.71, 1.04),
            (42.92, 1.14),
        ),
        1.5 * bump(t, 36.25, 0.32),
    ):
        compartment(t, 1)
        x = k(t, (33.06, 432), (36.83, 446), (38.64, 220))
        person(
            x,
            385,
            1.36,
            t,
            "happy" if t < 35.65 else "alarm" if t < 37.81 else "lost",
            1,
            (-95, 222),
            (147, 125 - 31 * bump(t, 36, 0.8)),
            4 * sin(2.6 * t),
            hat=2,
            cloth=JADE,
        )
        table(757)
        px = k(t, (33.1, 818), (36.94, 817), (38.63, 636), (41.69, 607))
        phone(px, 435, 0.97, -3 + 3 * sin(t * 3), t, 1)
        if t < 37.86:
            for j in range(2):
                a = 35.71 + j * 0.51
                p = pop(t, a, 0.45)
                u = e(t, a, a + 0.67)
                if p > 0.01:
                    xx = 900 + u * (181 + 204 * j)
                    yy = (
                        519
                        - u * (212 - 27 * j)
                        - 99 * sin(pi * u)
                        - 110 * e(t, 37.01, 37.87)
                    )
                    coin(
                        xx, yy, 1.69 * p * (1 - e(t, 37.04, 37.74)), 24 * sin(t * 5 + j)
                    )
                    spark(xx, yy, t, a + 0.18, 135, 0.55, Y)
            if t > 36.23:
                with g(1204, 493, pop(t, 36.25, 0.4) * (1 - e(t, 37.18, 37.8))):
                    rect(-87, -51, 174, 102, W, 26, K, 6)
                    text(1, -5, "×2", 74, R)
            rays(x + 172, 237, bump(t, 36.19, 1.11) * 1.35, -51, G)
        u = e(t, 37.06, 38.42)
        robot(
            1804 - u * 569,
            291 + 23 * sin(3.7 * t),
            1.04,
            t,
            "lost" if t < 39 else "ok",
            -6 + sin(3 * t) * 6,
        )
        bx = 1802 - 590 * u
        opening = gate(t, 38.16, 38.81, 41.56, 42.13)
        case(
            bx,
            654,
            0.83,
            0,
            opening,
            (),
            False,
            8 if t < 38.53 else 2 if t > 41.94 else None,
        )
        for j in [0, 1]:
            p = e(t, 38.13, 39.04)
            if 0.01 < p < 0.99:
                paper(
                    bx + j * 119 - 60 - 350 * p, 548 - 690 * p, 0.75, p * 57, [0, 1][j]
                )
            a = 39.03 + j * 1.22
            p = pop(t, a, 0.44)
            if p > 0.01 and t < 41.86:
                u = e(t, a + 0.62, a + 1.22)
                xx = mix(935, 1169 + 87 * j, u)
                yy = mix(401 + 46 * j, 562, u) - 124 * sin(u * pi)
                paper(
                    xx, yy, p * (1.26 - 0.52 * u), 12 * j - 10 + sin(5 * t) * 5, 2 + j
                )
                spark(xx, yy, t, a + 0.08, 145, 0.62, Y)
        if t >= 41.86:
            case(bx, 654, 0.83, 0, opening, [2, 3], False, 2 if t > 41.94 else None)


def shelf(x, y, seed, w=543, rows=4):
    with g(x, y):
        rect(-29, -19, w + 58, rows * 177 + 53, B, 12, K, 7)
        rect(-8, 0, w + 16, rows * 177, N, 9, K, 5)
        r = random.Random(seed)
        for i in range(rows):
            v = (i + 1) * 177 - 10
            z = 3
            while z < w - 25:
                c = r.choice([T, R, SEA, L, "7CB4AF", "CD7146", "9B9174"])
                h = r.randint(97, 155)
                b = min(r.randint(31, 63), w - z)
                rect(z, v - h, b, h, c, 6, K, 4)
                rect(z + 4, v - h + 12, b - 8, 7, al(W, 0.65), 2)
                if r.random() > 0.49:
                    rect(z + 8, v - h + 30, b - 16, 27, al(W, 0.72), 2)
                dot(z + b * 0.5, v - 19, 5, K)
                z += b
            rect(-13, v - 5, w + 26, 20, T, 4, K, 4)
        for y0 in [7, rows * 177 + 12]:
            for x0 in [-18, w + 18]:
                bolt(x0, y0, 7, G)


def room(t, par=0):
    rect(-701, -356, 3136, 1992, grad(0, 0, 0, 891, N, SEA, K))
    with g(par, 0):
        rect(437, 4, 715, 785, T, 328, K, 10)
        with g():
            clip(456, 21, 674, 737, 310)
            sky(t, -t * 21, 1)
            for x in [619, 801, 979]:
                rect(x, 0, 26, 725, N, 0, K, 4)
            for y in [268, 543]:
                rect(379, y, 873, 23, N, 0, K, 4)
        shelf(-227, -16, 17, 635, 5)
        shelf(1185, -16, 91, 693, 5)
        rect(-458, -290, 2862, 1629, al("0D283C", 0.31))
        for x in [283, 1308]:
            line(x, -330, x, 92, K, 7)
            dot(x, 137, 34, Y, K, 7)
            poly([(x - 91, 139), (x - 41, 71), (x + 38, 71), (x + 91, 139)], SEA, K, 7)
            rect(x - 92, 132, 184, 18, G, 7, K, 5)
            glow(x, 173, 160, Y, 0.37)
            poly(
                [(x - 84, 152), (x + 84, 152), (x + 312, 785), (x - 325, 785)],
                grad(0, 150, 0, 788, al(Y, 0.18), al(Y, 0)),
            )
    for j in range(22):
        dot(
            (821 * j + 12 * t) % 1765 - 77,
            885 - (t * 12 + 195.4 * j) % 915,
            1.5 + 1.22 * sin(t * 3 + j * 5),
            al(W, 0.58),
        )


def pen(x, y, s=1, a=24):
    with g(x, y, s, a):
        rect(-14, -163, 28, 153, G, 3, K, 4)
        line(-6, -155, -6, -27, Y, 5)
        poly([(-14, -17), (14, -17), (0, 13)], S, K, 4)
        dot(0, 9, 3, K)
        rect(-14, -179, 28, 22, RED, 5, K, 4)


def question(t):
    cx = k(t, (42.25, 947), (43.76, 778), (45.75, 688))
    with cam(cx, 434, k(t, (42.24, 1.51), (43.83, 1.04), (45.5, 1.22))):
        room(t, 0.19 * (cx - 800))
        person(
            355,
            396,
            1.54,
            t,
            "think",
            1,
            (-90, 228),
            (114, 130 + 25 * sin(5 * t)),
            9 * sin(3.2 * t),
        )
        table(733)
        robot(
            1258,
            390 + 23 * sin(t * 4),
            1.63,
            t,
            "idle" if t < 44.27 else "lost",
            -3 + 7 * sin(t * 4),
            (-128, 22),
            (129, 8),
        )
        case(819, 576, 1.23, 3 * sin(t * 4), 0, (), True)
        p = pop(t, 42.95, 0.51)
        if p > 0.01:
            with g(841, 260 + 11 * sin(t * 4), p, 6 * sin(t * 5)):
                dot(0, 0, 105, WH, K, 8)
                text(0, -7, "?", 145, RED)
            spark(841, 256, t, 43.11, 149, 0.81, Y)


def authors(t):
    cx = mix(604, 987, e(t, 45.06, 48.77))
    with cam(cx, 455, 1.035 + 0.05 * cos(t * 2), -1.4 * sin(t * 1.91)):
        room(t, 0.32 * (cx - 800))
        for j, (x, h, c) in enumerate([(309, 2, V), (813, 1, RED), (1324, 0, JADE)]):
            u = sin(13 * t + j * 2.6) * 23
            person(
                x,
                360,
                1.22,
                t,
                "work" if t < 46.53 + 0.53 * j else "happy",
                1 if j != 2 else -1,
                ((-93, 211) if j != 2 else (-124 + u * 0.38, 186)),
                ((109 + u * 0.4) if j != 2 else 99, 184),
                7 * sin(t * 5 + j * 3),
                hat=h,
                cloth=c,
            )
        table(680)
        for j, x in enumerate([309, 813, 1324]):
            u = sin(13 * t + j * 2.6) * 23
            v = pop(t, 46.12 + 0.63 * j, 0.61)
            book(x + 24, 659, 223, 35, [V, RED, SEA][j], -1)
            px = x + (119 if j != 2 else -169) + u * 0.48
            pen(px, 631 + sin(t * 28) * 6, 1, 22 + sin(t * 9) * 6)
            hand(px + 16, 584 + sin(t * 28) * 3, 1.22, 48)
            if v > 0:
                x2 = x + [198, 165, -77][j]
                paper(
                    x2,
                    578 - (189 if j != 2 else 62) * v,
                    0.81 * v,
                    -9 + 3 * sin(3 * t),
                    [0, 1, 4][j],
                )
                dx = x2 + 39
                dy = 599 - (189 if j != 2 else 62) * v
                dot(dx, dy, 35, SEA, K, 5)
                check(dx, dy, 0.81, WH)
                spark(dx, dy, t, 46.38 + 0.63 * j, 79)
        cup(605, 675, t)


def shelves(t):
    q = e(t, 49.01, 51.84)
    cx = 738 + 473 * q
    z = 1.01 + 0.225 * e(t, 50.48, 52.87)
    with cam(cx, 456 - 48 * q, z):
        rect(-603, -360, 3410, 1900, grad(0, 0, 0, 900, N, SEA, K))
        for j in [0, 1, 2]:
            x = 68 + j * 918
            with g(x, 0):
                shelf(0, 123, 70 + j, 764, 4)
                rect(-40, 63, 842, 77, L, 15, K, 7)
                rect(-36, 72, 834, 14, SEA, 5)
                for a in [-12, 766]:
                    bolt(a, 98, 11, G)
                for i in range(3):
                    y = 177 + i * 177
                    xx = 8 + i % 2 * 69
                    rect(xx + 94, y, 227, 95, N, 10, K, 6)
                    rect(xx + 124, y + 31, 161, 32, T, 5, K, 4)
                    line(xx + 144, y + 46, xx + 267, y + 46, B, 6)
                if j == 1:
                    u = e(t, 49.84, 50.49)
                    glow(372, 99, 262, Y, u * 0.49)
                    rect(-15, 150, 792, 675, None, 9, al(Y, u), 10)
                else:
                    rect(-27, 138, 823, 686, al(K, 0.49), 10)
                rect(282, 24, 191, 143, G if j == 1 else L, 26, K, 8)
                rect(298, 38, 161, 116, W, 17, K, 5)
                glyph(376, 94, 1.08, [6, 5, 1][j])
                if j == 1:
                    for i in range(3):
                        u = pop(t, 50.45 + 0.43 * i, 0.57)
                        if u > 0.01:
                            with g(
                                163 + i * 211,
                                406 + 29 * cos(t * 3.3 + i),
                                u,
                                6 * sin(t * 3 + i),
                            ):
                                glow(0, 0, 187, Y, 0.44)
                                paper(0, 0, 1.24, 0, [4, 0, 1][i], WH)
                                spark(0, 0, t, 50.59 + i * 0.43, 131, 0.54, WH)
        rect(-600, 805, 3672, 226, N, 0, K, 9)
        # switch the destination to the rail project
        bx = 415 + 304 * q
        by = 542 - 15 * sin(t * 5)
        robot(
            bx,
            by,
            1.32,
            t,
            "joy" if t > 50.48 else "ok",
            -7 + 6 * cos(t * 4),
            (-111, 58),
            (111, 38),
        )
        ticket(bx + 117, by + 99, 0.82, 8 * sin(t * 3))
        rect(574, 704, 519, 162, SEA, 22, K, 8)
        rect(590, 724, 487, 123, K, 28, L, 6)
        brand(825, 776, 1.15)
        line(904, 712, 904 + 133 * q, 590, K, 22)
        line(904, 707, 904 + 133 * q, 591, Y, 9)
        dot(904 + 133 * q, 590, 27, RED, K, 6)
        rays(1019, 564, bump(t, 50.02, 0.68), -46, Y)


def machine(x, y, t):
    with g(x, y):
        rect(-331, -46, 662, 418, N, 39, K, 10)
        rect(-332, -80, 664, 263, JADE, 43, K, 9)
        line(-292, -60, 280, -60, MINT, 9)
        rect(-268, -114, 536, 75, L, 19, K, 7)
        rect(-236, -96, 473, 38, K, 13)
        rect(-234, -19, 468, 125, K, 27, SEA, 6)
        brand(0, 44, 1.28)
        for i in [-1, 1]:
            for j in range(6):
                line(265 * i, 5 + j * 17, 296 * i, 5 + j * 17, N, 7)
            for y0 in [-42, 145]:
                bolt(i * 294, y0, 9)
        for j in range(11):
            rect(
                -212 + 40 * j,
                124,
                28,
                30,
                (MINT if j < 8 else G) if j <= int((t * 7) % 14) else N,
                6,
                K,
                4,
            )
        rect(-263, 223, 526, 130, K, 23, L, 5)
        for j in range(15):
            size = 32 + 24 * sin(t * 8 + j * 0.71)
            line(
                -210 + 30 * j,
                288 - size,
                -210 + 30 * j,
                288 + size,
                SEA if j < 12 else G,
                10,
            )


def sorter(t):
    cx = k(
        t,
        (52.74, 551),
        (54.35, 717),
        (56.22, 846),
        (58.61, 889),
        (60, 782),
        (62.23, 787),
    )
    cy = k(t, (52.74, 421), (54.39, 376), (57.81, 438), (59.3, 420), (62.1, 417))
    z = k(
        t,
        (52.7, 1.22),
        (54.76, 1.1),
        (57.46, 1.04),
        (58.69, 1.13),
        (61.1, 1.36),
        (62.23, 1.51),
    )
    with cam(cx, cy, z):
        room(t, (cx - 800) * 0.32)
        table(768)
        robot(
            1318,
            411 + 20 * sin(t * 4),
            1.22,
            t,
            "ok" if t < 58.4 else "joy",
            7 * sin(t * 3),
            (-112, 5),
            (92, 41),
        )
        person(
            246,
            457,
            1.25,
            t,
            "think" if t < 56.97 else "happy",
            1,
            (-93, 215),
            (136, 144 + 21 * cos(5 * t)),
            sin(4 * t) * 4,
        )
        machine(805, 607, t)
        if t < 58.46:
            # the case is filled with project rules first, under a physical size limit
            p = 1 - e(t, 57.71, 58.38)
            case(805, 420, 1, 0, p)
            for j in range(3):
                begin = 53.03 + j * 1.18
                u = e(t, begin, begin + 0.66)
                v = e(t, begin + 0.72, begin + 1.54)
                if not u:
                    continue
                x = mix(412, 554, u) + v * (174 + 77 * j)
                y = mix(379, 197, u) + v * 161 - 74 * sin(pi * v) + 154 * (1 - p)
                with g():
                    clip(216, -110, 1108, 575)
                    paper(
                        x,
                        y,
                        (1.2 - 0.45 * v) * pop(t, begin),
                        -12 + j * 8 + 9 * sin(t * 3) * (1 - v),
                        [4, 0, 1][j],
                    )
                    spark(x, y, t, begin + 0.35, 151, 0.6, WH)
            # remask front of suitcase to catch the pages
            with g():
                clip(607, 427 - 82 * (1 - p), 397, 117 + 82 * (1 - p))
                case(805, 420, 1, 0, p)
            with g(1119, 374):
                rect(-37, -140, 72, 299, K, 23, L, 5)
                for j in range(3):
                    rect(
                        -23,
                        59 - j * 86,
                        44,
                        76,
                        MINT if t > 54.24 + j * 1.18 else N,
                        11,
                    )
                line(-51, -117, 51, -117, Y, 7)
                if t > 57.05:
                    check(0, -172, pop(t, 57.07), Y)
        else:
            y = 420 - 110 * e(t, 58.45, 59.42) + 13 * sin((t - 58.43) * 3.8)
            s = 1 + 0.45 * pop(t, 58.48, 0.95)
            glow(805, y, 412, Y, 0.37)
            case(805, y, s, 3 * sin(t * 3.8), 0, (), False, 8)
            spark(806, y, t, 58.42, 280, 1.12, Y, 12)
            if t > 59.25:
                for j in range(3):
                    p = pop(t, 59.26 + j * 0.36)
                    if p > 0.01:
                        dx = 805 + (j - 1) * 124
                        dy = y - 191 + 34 * abs(j - 1)
                        dot(dx, dy, 54 * p, W, K, 5)
                        glyph(dx, dy, 0.73 * p, [4, 0, 1][j])


def loupe(x, y, r=85, ang=139):
    with g(x, y, r / 70, ang):
        line(67, 0, 146, 0, K, 24)
        line(82, 0, 144, 0, G, 13)
        dot(0, 0, 70, al(WH, 0.15), K, 17)
        dot(0, 0, 70, None, G, 8)
        curve([(-51, 6), (-59, -27, -32, -45)], WH, 7)


def audit(t):
    q = e(t, 62.21, 64.74)
    u = e(t, 64.43, 66.46)
    cx = 754 + 103 * q - 65 * u
    cy = 527 - 123 * q
    with cam(cx, cy, 1.07 + 0.11 * e(t, 63.47, 66.19), 0.77 * sin(2 * t)):
        room(t, (cx - 790) * 0.25)
        machine(908, 802, t)
        height = sum(117 * e(t, 62.02 + j * 0.49, 62.32 + j * 0.49) for j in range(4))
        by = 735 - height - 62
        with g():
            clip(561, 0, 789, 726)
            with g(906, by, 1, 0.56 * sin(t * 5)):
                rect(-282, 4, 567, 555, K, 6, K, 8)
                rect(-293, 0, 568, 548, W, 6, K, 6)
                for j in range(18):
                    for a in [-1, 1]:
                        dot(-9 + a * 261, 14 + 31 * j, 6, T)
                text(-15, 52, "contextd explain", 42, K, 1)
                for j in range(15):
                    line(-238 + j * 32, 99, -220 + j * 32, 99, B, 5)
                for j, kind in enumerate([0, 3, 7]):
                    v = 166 + 121 * j
                    if j == 2:
                        rect(-227, v - 49, 430, 98, "FFE0A2", 14)
                    paper(-183, v, 0.53, -4, kind)
                    if j == 0:
                        text(-8, v, "rules.md", 32, K, 1)
                    elif j == 1:
                        rect(-92, v - 19, 191, 11, B, 5)
                        rect(-92, v + 6, 157, 11, T, 5)
                        line(-90, v + 21, 97, v - 29, RED, 5)
                    else:
                        for h in range(6):
                            line(-98 + h * 34, v, -81 + h * 34, v, B, 5)
                    if j == 0:
                        dot(159, v, 33, SEA)
                        check(159, v, 0.77, WH)
                    if j == 1:
                        line(139, v - 20, 179, v + 20, R, 10)
                        line(139, v + 20, 179, v - 20, R, 10)
                    if j == 2:
                        glyph(159, v, 0.74, 3)
        gx = k(
            t,
            (61.71, 544),
            (62.61, 707),
            (63.68, 872),
            (64.38, 723),
            (64.89, 852),
            (65.76, 717),
            (66.58, 780),
        )
        gy = k(
            t,
            (61.88, 589),
            (62.75, 582),
            (63.55, by + 169),
            (64.11, by + 169),
            (64.63, by + 287),
            (65.02, by + 291),
            (65.82, by + 408),
            (67.16, by + 414),
        )
        x = 386 + 34 * sin(2 * t)
        y = 418 + 21 * sin(t * 3)
        person(
            x,
            y,
            1.42,
            t,
            "think" if t < 65.34 else "lost",
            1,
            (-94, 201),
            ((gx - 135 - x) / 1.42, (gy + 115 - y) / 1.42),
            6 * sin(t * 4),
        )
        loupe(gx, gy, 87, 140)
        hand(gx - 135, gy + 114, 1.64, 44)
        rect(-459, 803, 1023, 258, D, 0, K, 7)
        rect(-436, 788, 1005, 52, T, 13, K, 7)
        robot(
            1380,
            419 + 34 * sin(t * 4),
            1.03,
            t,
            "joy" if t < 64 else "ok" if t < 65.41 else "lost",
            -8 + 4 * sin(3 * t),
        )
        rays(1293, 561, 1.14 * bump(t, 65.67, 0.91), -48, G)


def relay(t):
    cx = k(t, (66.61, 624), (67.93, 663), (69.81, 972), (71.76, 941))
    z = 1.14 + 0.05 * sin(3 * t)
    with cam(cx, 444, z):
        room(t, (cx - 800) * 0.43)
        table(745)
        x1 = 389 - 88 * e(t, 68.3, 69.65)
        x2 = 1214 + 491 * (1 - e(t, 67.65, 69.01))
        y1 = 349 + 33 * sin(4 * t)
        y2 = 357 + 21 * cos(4 * t)
        u = e(t, 68.54, 69.85)
        robot(
            x1,
            y1,
            1.6,
            t,
            "joy" if t > 68.17 else "ok",
            7 * sin(t * 3.5),
            (-109, 48),
            (111, 51 - 41 * bump(t, 68.45, 1.4)),
        )
        robot(
            x2,
            y2,
            1.59,
            t,
            "joy" if t > 69.52 else "ok",
            -3 + 7 * cos(t * 4),
            (-101, 53),
            (108, 43),
            1,
        )
        x = 547 + 495 * u
        y = 569 - 246 * sin(pi * u) + 9 * sin(t * 5)
        ov(x, 729, 236 - 66 * sin(pi * u), 14, al(K, 0.27))
        case(x, y, 1.18, 3 + 7 * sin(t * 4), 0, (), True, None)
        spark(x, y, t, 69.53, 239, 0.72, Y)
        # same contents travel as one unit
        for i, kind in enumerate([4, 0, 1]):
            q = pop(t, 69.86 + i * 0.17, 0.46)
            if q > 0.01:
                xx = 690 + i * 104
                yy = 291 + 22 * sin(4 * t + i)
                dot(xx, yy, 51 * q, W, K, 6)
                glyph(xx, yy, 0.72 * q, kind)
        rays(x2 - 138, y2 - 146, bump(t, 69.83, 0.77), -137, Y)


def revision(t):
    cx = k(t, (71.1, 664), (73.34, 639), (75.28, 948), (76.94, 1013))
    cy = k(t, (71.3, 438), (73.34, 431), (75.17, 466), (76.74, 432))
    with cam(cx, cy, 1.11 + 0.075 * cos(t * 2.5)):
        room(t, (cx - 800) * 0.31)
        # underlying rule is edited once
        x = 685
        yy = 473
        with g(x, yy, 1, -4):
            rect(-179, -238, 362, 479, B, 27, K, 8)
            rect(-160, -217, 320, 428, WH, 9, K, 5)
            rect(-90, -253, 180, 69, L, 17, K, 6)
            rect(-57, -236, 114, 27, N, 10, K, 5)
            text(0, -128, "rules.md", 41, K, 1)
            line(-120, -79, 122, -79, T, 5)
            clock(0, 15, 1.58, 30 + 175 * e(t, 73.64, 74.62))
            for j in [0, 1]:
                rect(-122, 113 + 31 * j, 239 - j * 42, 17, T, 5)
            if t > 74.04:
                v = pop(t, 74.08, 0.6)
                dot(96, 118, 44 * v, SEA, K, 6)
                check(96, 117, 1.14 * v, WH)
        hx = k(
            t,
            (71, 367),
            (72.86, 591),
            (73.47, 724),
            (74.05, 587),
            (74.51, 773),
            (75.49, 403),
        )
        hy = k(t, (71.25, 609), (72.94, 465), (73.6, 472), (74.42, 618), (75.46, 651))
        person(
            257,
            383,
            1.36,
            t,
            "work" if t < 74.27 else "happy",
            1,
            (-76, 225),
            ((hx - 263) / 1.36, (hy - 384) / 1.36),
            5 * sin(t * 3),
        )
        pen(hx + 11, hy + 69, 1.31, -17 + 6 * sin(t * 13))
        hand(hx, hy, 1.47, 47)
        table(774)
        machine(1234, 757, t)
        p = gate(t, 73.48, 74.01, 75.41, 75.87)
        case(1236, 534, 1.07, 0, p, (), True, None)
        if t >= 74.1:
            u = e(t, 74.15, 75.28)
            if t < 75.82:
                paper(
                    704 + 525 * u,
                    495 - 290 * sin(pi * u) - 51 * u + 200 * e(t, 75.25, 75.82),
                    0.93 * pop(t, 74.1) * (1 - e(t, 75.38, 75.82)),
                    22 * sin(t * 4),
                    0,
                )
            with g():
                clip(1042, 551 - 101 * (1 - p), 384, 240)
                case(1236, 534, 1.07, 0, p, (), True, None)
            spark(1236, 515, t, 75.64, 236, 0.89, Y)
            if t > 75.78:
                v = pop(t, 75.76)
                dot(1235, 307, 64 * v, W, K, 7)
                clock(1235, 307, 0.93 * v, 205)
