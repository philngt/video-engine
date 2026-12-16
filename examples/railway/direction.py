"""Scene changes and transitions on the reference timeline."""

from math import cos, pi, sin

import skia as sk

from . import movie as m
from .movie import (
    RED,
    SEA,
    SKY,
    B,
    G,
    K,
    L,
    N,
    W,
    al,
    bolt,
    clip,
    crossing,
    dot,
    e,
    f,
    g,
    line,
    mark,
    mix,
    railicon,
    rect,
    scene_platform,
)


def endstation(t):
    scene_platform(t, True)


def ending(t):
    crossing(t, 1)


def join(t, j, p, old, new):
    q = e(p)
    if j in [1, 4, 8, 11]:
        x, y = {1: (1022, 533), 4: (794, 413), 8: (873, 555), 11: (836, 404)}[j]
        r = 1295 * q
        old(t)
        if r < 1:
            return
        with g():
            c = sk.Path()
            c.addCircle(x, y, r)
            m.C.clipPath(c, True)
            new(t)
        w = sin(pi * p)
        dot(x, y, r, None, K, 70 * w)
        dot(x, y, r, None, G, 47 * w)
        dot(x, y, r + 8 * w, None, W, 9 * w)
        return
    old(t)
    sign = -1 if j in [3, 7, 10, 13] else 1
    theta = -10 if j % 3 == 1 else 0 if j % 3 == 0 else 9
    u = mix(1330, -1330, q) * sign
    x = 800 + u * cos(theta * pi / 180)
    y = 450 + u * sin(theta * pi / 180)
    with g():
        m.C.translate(x, y)
        m.C.rotate(theta)
        clip(-3 if sign == 1 else -4002, -2000, 4005, 4000)
        m.C.rotate(-theta)
        m.C.translate(-x, -y)
        new(t)
    with g(x, y, 1, theta):
        if j in [2, 5, 7, 10, 12]:
            rect(-154, -1646, 308, 3200, G, 4, K, 16)
            rect(-133, -1601, 266, 3202, W, 3, K, 7)
            for i in range(-4, 6):
                with g(0, i * 294, 1, 0):
                    if j == 2 or j == 12:
                        railicon(0, 0, 1.73)
                    else:
                        mark(0, 0, 2.6, RED)
                    for k1 in range(9):
                        line(-124 + k1 * 31, 147, -110 + k1 * 31, 147, B, 6)
        else:
            rect(-99, -1699, 198, 3400, N, 3, K, 13)
            rect(-73, -1796, 34, 3489, SEA, 3)
            for k1 in range(-5, 6):
                rect(-114, k1 * 324, 228, 83, L, 9, K, 9)
                line(-106, k1 * 324 + 12, 105, k1 * 324 + 12, SKY, 5)
                for d in [-1, 1]:
                    bolt(62 * d, k1 * 324 + 44, 15, G)


cuts = [
    6.53,
    17.73,
    22.67,
    26.21,
    33.02,
    42.58,
    45.38,
    48.46,
    53.06,
    61.95,
    66.98,
    71.44,
    76.55,
    80.38,
]
acts = [
    "scene_platform",
    "overload",
    "title",
    "crossing",
    "firsttask",
    "secondtask",
    "question",
    "authors",
    "shelves",
    "sorter",
    "audit",
    "relay",
    "revision",
    endstation,
    ending,
]


def draw(t):
    def fn(j):
        return getattr(m, acts[j]) if isinstance(acts[j], str) else acts[j]

    for j, c in enumerate(cuts):
        d = 0.297 if j in [1, 4, 8, 11] else 0.205
        if t < c - d:
            fn(j)(t)
            break
        if t <= c + d:
            join(t, j, f(t, c - d, c + d), fn(j), fn(j + 1))
            break
    else:
        fn(-1)(t)
    rect(
        0,
        0,
        1600,
        900,
        sk.GradientShader.MakeRadial(
            (800, 442), 941, [al(K, 0), al(K, 0), al(K, 0.218)], [0, 0.57, 1]
        ),
    )
    if t > 83.64:
        rect(0, 0, 1600, 900, al(K, e(t, 83.64, 84.37)))
