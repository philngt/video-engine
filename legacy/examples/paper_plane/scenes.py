"""A short film in three beats. Keep draw() and SCENES when changing the story.

Each function draws a complete frame. Use p (0…1) for action tied to a line
and t (continuous storyboard seconds) for wind, blinking and other idle motion.
"""

from math import cos, pi, sin

from examples.railway import movie as m


def landscape(t, pan):
    """Distant layers drift less than the foreground as the camera follows the plane."""
    m.rect(
        -500, -1400, 5400, 2400, m.grad(0, -680, 0, 650, "3F98CA", "99DEED", "FFE3A6")
    )
    m.glow(1180 + pan * 0.9, 166, 305, m.Y, 0.64)
    m.dot(1180 + pan * 0.9, 166, 109, "FFF9C6")
    for i in range(15):
        x = i * 236 + pan * 0.77 - 12 * t
        y = -480 + (i * 263 + i * i * 9) % 829
        for j in (-1, 0, 1):
            m.ov(x + j * 62, y + abs(j) * 14, 66, 35 - abs(j) * 14, "FFFAE6")
    for j, color in enumerate(("68B1BC", "318790")):
        for i in range(-1, 9):
            x = i * 510 + (0.64 - j * 0.21) * pan - 180 * j
            y = 415 + 63 * sin(4 * i) + j * 138
            m.poly(
                [
                    (x - 670, 930),
                    (x - 96, y + 49, x, y),
                    (x + 67, y + 63),
                    (x + 120, y + 48),
                    (x + 570, 930),
                ],
                color,
            )
    m.rect(-500, 685, 5200, 225, "6EC8C7")
    for i in range(32):
        x = i * 147 + pan * 0.25
        y = 704 + (i * 73) % 160
        m.line(x, y, x + 44 + 18 * sin(t * 3 + i), y, m.al(m.W, 0.58), 4)
    m.poly([(-340, 840), (490, 658, 1050, 775, 1810, 1010), (-340, 1010)], "52974E")
    m.poly(
        [(-340, 840), (490, 658, 1050, 775, 1810, 1010), (600, 791, -340, 900)],
        "ADD95F",
    )
    for i in range(42):
        x = i * 37
        y = 825 + (x - 475) ** 2 / 5300 + 31 * sin(9 * i)
        with m.g(x, y, 0.84 + 0.22 * cos(i), 13 * sin(t * 3 + i)):
            m.curve([(0, 0), (-3, -11), (-9, -21)], "236C54", 4)
            m.dot(-9, -21, 7, m.Y if i % 2 else m.WH)


def flock(t, x, y, scale=1):
    for i, (dx, dy) in enumerate(
        [(0, 0), (-110, -37), (-202, -89), (-100, 60), (-202, 118)]
    ):
        with m.g(x + dx * scale, y + dy * scale + 9 * sin(3 * t + i), scale, -9):
            flap = 32 * sin(7 * t + i)
            m.curve([(-39, flap), (-17, -11, 0, 5), (15, -13, 39, flap)], m.N, 7)


def paper(p):
    """Fold two triangular corners into the centre, then raise the wing creases."""
    nose = (146, 0)
    wing = m.e(p, 0.58, 0.84)
    for side, start in ((-1, 0.1), (1, 0.36)):
        u = m.e(p, start, start + 0.2)
        edge = (-128 + 20 * wing, side * 92 - 7 * wing)
        hinge = (-128 + (54 + 18 * side) * wing, (5 + 18 * side) * wing)
        corner = (54, side * 92)
        outline = [hinge, edge, corner, nose] if u < 1 else [hinge, edge, nose]
        m.poly(outline, m.WH if side == 1 else "D4EDF4", m.K, 5)
        if u < 1:
            tip = (146 - 92 * u, side * 92 * (1 - u))
            m.poly([corner, tip, nose], m.WH if u < 0.5 else "B8D9E4", m.K, 4)
            m.line(54, 0, 146, 0, "73AAB9", 3)
        if wing:
            keel = (-128 + 76 * wing, 67 * wing)
            m.poly([hinge, keel, nose], "78A6B7" if side == -1 else "538493", m.K, 4)
    m.star(-68 + 22 * wing, -40, 16, m.RED, 8)


def nam(t, x, y, tilt, left, right, mood, nod, lean, fold=0, released=False):
    """Both the hands and the paper are positioned relative to Nam's head."""
    m.ov(520, 789, 119, 17, m.al(m.K, 0.25))
    with m.g(520, 430):
        m.person(0, 0, 1, t, mood, h1=left, h2=right, nod=nod, lean=lean, hat=0)
        if not released:
            with m.g(x, y, 1, tilt):
                paper(fold)
            # Redraw the outstretched forearm over the paper, clear of the scarf.
            with m.g():
                m.clip(52, -50, 350, 365)
                m.line(lean * 0.68, 100 + 3 * sin(t * 4), *right, m.K, 16)
            m.hand(*right, 1, 16)
            if left[0] > 4:
                m.hand(*left, 1, -30)


def watch(t, p):
    idea = m.e(p, 0.56, 0.93)
    with m.cam(763 - 118 * idea, 434 + 21 * idea, 1.0 + 0.45 * m.e(p, 0.16, 1)):
        landscape(t, 0)
        flock(t, 1020 + 226 * p, 225 - 59 * p)
        left = (m.mix(-82, 70, idea), 191 - 55 * idea)
        nam(
            t,
            201,
            202 - 51 * idea,
            -13 + 13 * idea,
            left,
            (134, 248 - 42 * idea),
            "happy" if p > 0.64 else "think",
            -18 + 38 * idea,
            27 * idea,
        )
        m.rays(461, 344, 1.1 * m.bump(p, 0.6, 0.32), -138, m.G)


def fold(t, p):
    zoom = m.gate(p, 0, 0.24, 0.74, 1)
    with m.cam(645 + 74 * zoom, 455 + 120 * zoom, 1.45 + 1.57 * zoom):
        landscape(t, 0)
        flock(t, 1246 + 432 * p, 166 - 180 * p)
        lift = m.e(p, 0.8, 1)
        left = (
            70 + 28 * m.bump(p, 0.07, 0.21) - 160 * lift,
            136 + 24 * m.bump(p, 0.58, 0.21) + 71 * lift,
        )
        right = (
            m.k(
                p,
                (0, 134),
                (0.11, 319),
                (0.28, 250),
                (0.38, 319),
                (0.55, 245),
                (0.73, 166),
                (1, 190),
            ),
            m.k(
                p,
                (0, 206),
                (0.11, 80),
                (0.28, 152),
                (0.38, 222),
                (0.55, 154),
                (0.75, 206),
                (1, 137),
            ),
        )
        nam(
            t,
            201 + 24 * lift,
            151 - 57 * lift,
            -11 * lift,
            left,
            right,
            "happy" if p < 0.06 or p > 0.8 else "work",
            20 - 31 * lift,
            27 - 14 * lift,
            p,
        )
        m.spark(849, 556, p, 0.73, 74, 0.24, m.WH)


def fly(t, p):
    windup = m.bump(p, 0, 0.27)
    throw = m.e(p, 0.18, 0.29)
    follow = 0.65 * m.e(p, 0.29, 0.94) + 0.35 * m.f(p, 0.29, 1)
    with m.cam(
        645 + 2320 * follow, 455 - 546 * follow, 1.45 - 0.47 * m.bump(p, 0.12, 0.78)
    ):
        landscape(t, 2280 * follow)
        flock(t, 1678 + 1680 * p, -14 - 90 * p, 1 + follow * 0.14)
        x = 225 - 59 * windup + 53 * throw
        y = 94 - 43 * windup - 82 * throw
        left = (-90 - 25 * windup, 207 - 48 * throw)
        right = (x - 35 - 65 * follow, y + 43 + 136 * follow)
        nam(
            t,
            x,
            y,
            -11 - 20 * throw,
            left,
            right,
            "joy" if throw == 1 else "happy",
            -11 - 8 * throw,
            13 - 77 * windup + 46 * throw,
            1,
            p >= 0.29,
        )
        if p >= 0.29:
            u = m.f(p, 0.29, 1)
            px = 798 + 2021 * u
            py = 442 - 580 * u - 107 * sin(2 * pi * u) + 10 * sin(4 * t) * follow
            angle = (
                -16
                - 15 * cos(2 * pi * u)
                + 13 * m.e(u, 0.82, 1)
                + 3 * cos(t * 4) * follow
            )
            with m.g(px, py, 1 + 0.23 * sin(pi * u), angle):
                for j in (-1, 0, 1):
                    start = -140 - 19 * sin(39 * p + j)
                    m.line(
                        start,
                        j * 38,
                        start - 120 * sin(pi * u),
                        j * 38,
                        m.al(m.WH, 0.85 * sin(pi * u)),
                        7,
                    )
                paper(1)


SCENES = {"watch": watch, "fold": fold, "fly": fly}


def draw(canvas, seconds, scene, progress):
    m.C = canvas
    canvas.clear(m.col(m.SKY))
    SCENES[scene](seconds, progress)
