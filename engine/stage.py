"""Reusable vector art in object-local coordinates. No project or scene state."""

from math import cos, pi, sin

import skia as sk

INK = 0xFF172D42
CREAM = 0xFFFFFCF1
WHITE = 0xFFFFFFFF


def _color(value):
    return 0xFF000000 | int(value[1:], 16)


def _paint(color, width=0):
    paint = sk.Paint(AntiAlias=True, Color=color)
    if width:
        paint.setStyle(sk.Paint.kStroke_Style)
        paint.setStrokeWidth(width)
        paint.setStrokeCap(sk.Paint.kRound_Cap)
        paint.setStrokeJoin(sk.Paint.kRound_Join)
    return paint


class _Pen:
    def __init__(self, canvas):
        self.canvas = canvas

    def oval(self, x, y, rx, ry, color, border=0):
        bounds = sk.Rect.MakeLTRB(x - rx, y - ry, x + rx, y + ry)
        self.canvas.drawOval(bounds, _paint(color))
        if border:
            self.canvas.drawOval(bounds, _paint(INK, border))

    def rect(self, x, y, w, h, r, color, border=0):
        bounds = sk.Rect.MakeXYWH(x, y, w, h)
        self.canvas.drawRoundRect(bounds, r, r, _paint(color))
        if border:
            self.canvas.drawRoundRect(bounds, r, r, _paint(INK, border))

    def path(self, *points, fill=None, stroke=INK, width=5):
        """Pairs are vertices. Four coordinates add a quadratic segment."""
        path = sk.Path().moveTo(*points[0])
        for point in points[1:]:
            if len(point) == 2:
                path.lineTo(*point)
            else:
                path.quadTo(*point)
        if fill is not None:
            path.close()
            self.canvas.drawPath(path, _paint(fill))
        if width:
            self.canvas.drawPath(path, _paint(stroke, width))


def _piece(default):
    def bind(draw):
        def paint(canvas, seconds, progress, params):
            with sk.AutoCanvasRestore(canvas):
                if params.get("flip", False):
                    canvas.scale(-1, 1)
                draw(
                    _Pen(canvas),
                    seconds,
                    progress,
                    _color(params.get("color", default)),
                    params,
                )

        paint.__name__ = draw.__name__
        paint.__doc__ = draw.__doc__
        return paint

    return bind


def backdrop(canvas, seconds, background):
    """A soft horizon on a 1600 by 900 stage, with a barely shifting far ridge."""
    canvas.drawColor(_color(background))
    canvas.drawPaint(
        sk.Paint(
            Shader=sk.GradientShader.MakeLinear(
                [(0, 0), (0, 900)], [0x09172D42, 0x28FFFFFF, 0x57FFF3D0]
            )
        )
    )
    pen = _Pen(canvas)
    x = 16 * sin(0.22 * seconds)
    pen.path(
        (-20, 540),
        (320 + x, 410, 740 + x, 610),
        (1450 + x, 365, 1620, 535),
        (1620, 900),
        (-20, 900),
        fill=0x10005172,
        width=0,
    )
    pen.path(
        (-20, 588),
        (530, 505, 1070, 625),
        (1490, 512, 1620, 580),
        (1620, 900),
        (-20, 900),
        fill=0x0F005666,
        width=0,
    )
    pen.path(
        (-20, 643),
        (810, 592, 1620, 643),
        (1620, 900),
        (-20, 900),
        fill=0x55FFFBE6,
        width=0,
    )


def _blink(seconds):
    return min(1, 0.1 + abs((seconds + 1) % 3.6 - 1.8) * 11)


@_piece("#F15D51")
def draw_person(p, t, progress, color, params):
    """The hips drive the stride. Keep the supporting foot on the ground."""
    pose = params.get("pose", "idle")
    stride = 4 * pi * progress + pi / 2
    walk = pose == "walk"
    swing = sin(stride) if walk else 0
    u = min(progress / 0.6, 1)
    lift = u * u * (3 - 2 * u)
    reach = lift if pose == "reach" else 0
    cheer = lift if pose == "cheer" else 0
    think = lift if pose == "think" else 0
    bob = 2 * sin(t * 3) - 6 * swing**2 - 6 * cheer
    lean = 10 * reach + 5 * think + 5 * walk
    p.oval(0, 150, 74, 9, 0x23112C41)
    for side in (-1, 1):
        foot = side * (44 * swing if walk else 33)
        y = 141 - (26 * max(0, side * cos(stride)) if walk else 0)
        p.path((0, 57 + bob), (foot * 0.42 + (141 - y) * 0.85, 106, foot, y), width=12)
        p.rect(foot - 8, y - 5, 26, 12, 6, INK)
    p.canvas.translate(lean, bob)
    p.path((0, -37), (-lean, 58), width=16)
    tail = 5 * sin(4 * t) - 9 * walk
    p.path(
        (0, -34),
        (-38, -20, -78, -38 + tail),
        (-69, -24 + tail),
        (-83, -15 + tail),
        (-48, 1, 0, -18),
        fill=color,
        width=4,
    )
    for side in (-1, 1):
        end_x = -side * 55 * swing if walk else side * (42 + 29 * cheer)
        end_y = 51 - 139 * cheer - 15 * swing**2
        if side == 1:
            end_x += 74 * reach - 33 * think
            end_y -= 69 * reach + 84 * think
        elbow = end_x * 0.6 - 20 if walk else side * 48 + 15 * reach
        p.path((0, -12), (elbow, 17 - 56 * cheer, end_x, end_y), width=10)
        if side == -1 or not think:
            p.oval(end_x, end_y, 9, 9, CREAM, 4)
    p.rect(-25, -42, 50, 21, 10, color, 4)
    p.canvas.save()
    p.canvas.translate(5, -91)
    p.canvas.rotate(11 * think - 8 * cheer + 1.5 * sin(t * 2))
    p.oval(0, 0, 55, 55, CREAM, 6)
    p.path((-3, -54), (-15, -69, -27, -59), width=4)
    p.path((-3, -54), (4, -67, 10, -64), width=4)
    for x in (-9, 31):
        p.oval(x, 0, 4, 7 * _blink(t), INK)
        p.oval(x - 3, 14, 8, 4, 0x6BFF957F)
    p.path((4, 20), (12, 28 + 7 * cheer - 10 * think, 21, 19), width=4)
    if think:
        p.path((-18, -13), (-10, -13 - 7 * think, -5, -13), width=3)
    p.canvas.restore()
    if think:
        p.oval(end_x, end_y, 9, 9, CREAM, 4)


@_piece("#32BBA2")
def draw_robot(p, t, progress, color, params):
    p.oval(0, 112, 77, 9, 0x23112C41)
    p.canvas.translate(0, 5 * sin(3 * t))
    p.path((0, -59), (4, -90), width=7)
    p.oval(4, -94, 10, 10, color, 4)
    for side in (-1, 1):
        p.rect(side * 80 - 13, -34, 26, 38, 12, color, 5)
        p.oval(side * 67, 51 + 5 * sin(t * 4 + side), 14, 20, CREAM, 5)
    p.rect(-43, 15, 86, 72, 29, CREAM, 6)
    p.rect(-18, 47, 36, 13, 6, INK)
    p.rect(-14, 51, 28, 5, 2, color)
    p.rect(-79, -69, 158, 105, 36, CREAM, 6)
    p.rect(-57, -53, 125, 73, 26, INK)
    for x in (-18, 36):
        p.oval(x, -20, 7, 12 * _blink(t + 0.43), color)
    p.path((2, -2), (10, 6, 19, -2), stroke=WHITE, width=4)


@_piece("#318FA8")
def draw_paper(p, t, progress, color, params):
    p.path((-49, -64), (19, -64), (49, -34), (49, 64), (-49, 64), fill=WHITE)
    p.path((19, -64), (19, -34), (49, -34), fill=color, width=4)
    p.rect(-34, -47, 39, 25, 4, color)
    p.rect(-34, -10, 68, 14, 4, color)
    for y, w in [(17, 63), (33, 49)]:
        p.rect(-34, y, w, 6, 3, 0x6F27435B)


@_piece("#FFB354")
def draw_box(p, t, progress, color, params):
    p.path((-61, -38), (0, -63), (61, -38), (61, 37), (0, 63), (-61, 37), fill=color)
    p.path((-58, -38), (0, -60), (58, -38), (0, -14), fill=0x47FFFFFF, width=0)
    p.path((0, -13), (58, -36), (58, 35), (0, 60), fill=0x291F121B, width=0)
    p.path(
        (-44, -8),
        (-44, -30),
        (19, -54),
        (39, -46),
        (-23, -22),
        (-23, 1),
        fill=CREAM,
        width=3,
    )
    p.path((-61, -38), (0, -13), (61, -38), width=4)
    p.path((0, -13), (0, 62), width=4)


@_piece("#FFD35A")
def draw_bulb(p, t, progress, color, params):
    for i in range(5):
        a = pi * (1 + i / 4)
        r = 65 + 3 * sin(t * 4)
        p.path(
            (54 * cos(a), -10 + 54 * sin(a)),
            (r * cos(a), -10 + r * sin(a)),
            stroke=color,
            width=7,
        )
    p.path(
        (-19, 35),
        (-19, 15, -41, 17),
        (-58, -41, 0, -53),
        (58, -41, 41, 17),
        (19, 15, 19, 35),
        fill=color,
    )
    p.path((-19, 35), (-18, 64, 0, 64), (18, 64, 19, 35), fill=CREAM)
    p.path((-9, 34), (-16, -3), (0, 6), (16, -3), (9, 34), width=4)
    p.rect(-24, 29, 48, 18, 8, CREAM, 5)
    p.path((-28, -17), (-26, -30, -14, -34), stroke=WHITE, width=6)


@_piece("#4CBFBC")
def draw_circle(p, t, progress, color, params):
    p.oval(0, 0, 62, 62, color, 5)


@_piece("#FFC653")
def draw_star(p, t, progress, color, params):
    points = []
    for i in range(10):
        a = pi * (i / 5 - 0.5)
        r = 31 if i % 2 else 68
        points.append((r * cos(a), r * sin(a)))
    p.path(*points, fill=color)


@_piece("#EE6557")
def draw_arrow(p, t, progress, color, params):
    p.path(
        (-66, -18), (5, -18), (5, -49), (67, 0), (5, 49), (5, 18), (-66, 18), fill=color
    )


ART = {
    "person": draw_person,
    "robot": draw_robot,
    "paper": draw_paper,
    "box": draw_box,
    "bulb": draw_bulb,
    "circle": draw_circle,
    "star": draw_star,
    "arrow": draw_arrow,
}
