"""A small original suite for the two railway requests. No samples or soundfonts."""

import json
import math
import re
import subprocess
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

ROOT = Path.cwd()
TIMES = ROOT / "times.json"
score = json.loads(TIMES.read_text(encoding="utf-8"))
dur = score["duration"]
R = 24000
N = round(dur * R)
mix = np.zeros((N, 2), np.float32)
rng = np.random.default_rng(83392)
pi = np.pi
rand = rng.random
uniform = rng.uniform


def angle(t):
    return np.sin(2 * pi * t)


def tarr(d):
    return np.arange(round(d * R), dtype=np.float32) / R


def env(t, attack, gate, rel):
    return (1 - np.exp(-t / attack)) * np.exp(-np.maximum(0, t - gate) / rel)


def noise(t, low, high, N=2):
    z = signal.sosfilt(
        signal.butter(N, [low, high], fs=R, btype="bandpass", output="sos"),
        rng.normal(size=len(t)),
    )
    return (z / max(0.001, z.std())).astype("f")


def hz(n):
    return 440 * 2 ** ((n - 69) / 12)


def midi(s):
    if type(s) != str:
        return s
    return (
        12 * (int(s[-1]) + 1)
        + dict(zip("CDEFGAB", [0, 2, 4, 5, 7, 9, 11]))[s[0]]
        + s.count("#")
        - s.count("b")
    )


def emit(at, y, v, pan=0):
    ix = int(at * R)
    if ix < 0:
        y = y[-ix:]
        ix = 0
    if ix >= N:
        return
    y = y[: N - ix] * v
    # Micro-fades and an interaural delay keep the attacks soft.
    n = min(len(y), int(R * 0.015))
    y[-n:] *= np.linspace(1, 0, n)
    for c, direction in enumerate([-1, 1]):
        i0 = ix + max(0, int(-direction * pan * R * 0.00052))
        p = pan * direction
        if i0 < N:
            y0 = y[: N - i0]
            mix[i0 : i0 + len(y0), c] += y0 * math.sqrt(0.5 * (1 + p))


def piano(f, g, v):
    t = tarr(g + 0.39)
    y = t * 0.0
    # Slightly inharmonic felt strings and a quieter, detuned second course.
    for k, level in enumerate(
        (1, 0.445, 0.22, 0.118, 0.053, 0.055, 0.032, 0.017, 0.011), 1
    ):
        if f * k > 10500:
            break
        phase = f * k * (1 + 0.000085 * k * k) * t
        ph = uniform(-0.05, 0.05)
        tau = (1.39 / (1 + 0.24 * (k - 1))) * (284 / f) ** 0.33
        a = level * (0.7 + v * 0.34) ** (k * 0.46)
        signal_pair = 0.66 * angle(phase + ph) + 0.34 * angle(
            phase * 1.00178 + ph + 0.012 * k
        )
        y += a * signal_pair * np.exp(-t / tau)
    y += 0.085 * noise(t, 235, 2190) * np.exp(-92 * t)
    y += 0.044 * angle(205 * t + 0.1) * np.exp(-18 * t)
    return y * env(t, 0.006, g, 0.069)


def mallet(f, g, v):
    t = tarr(g + 0.55)
    y = t * 0.0
    # Tuned bars with a short fourth partial strike, filtered yarn attack.
    for ratio, amp, sec in [
        (1, 0.95, 0.407),
        (3.99, 0.155, 0.078),
        (9.975, 0.049, 0.045),
        (2.026, 0.081, 0.11),
        (1.012, 0.095, 0.26),
    ]:
        if f * ratio < 9900:
            y += amp * angle(ratio * f * t) * np.exp(-t / (sec * (400 / f) ** 0.54))
    y += 0.052 * noise(t, 200, 2400) * np.exp(-t / 0.01)
    return y * env(t, 0.0037, g, 0.077)


def pizz(f, g, v):
    t = tarr(g + 0.34)
    y = t * 0.0
    for k in range(1, 12):
        if k * f >= 10300:
            break
        a = np.sin(pi * k * 0.224) / (k**1.33)
        p = k * f * (1 + 0.00012 * k * k) * t + 0.009 * k * (1 - np.exp(-t / 0.012))
        y += a * angle(p + 0.067 * k) * np.exp(-t * (3.51 + 0.85 * k))
    y += 0.092 * noise(t, 910, 4400) * np.exp(-t / 0.018)
    # Hollow sound board
    y += 0.141 * (angle(391 * t) + 0.45 * angle(209 * t)) * np.exp(-t / 0.041)
    return y * env(t, 0.0027, g, 0.044)


def bass(f, g, v):
    t = tarr(g + 0.32)
    y = t * 0.0
    for k, level in enumerate(
        [
            0.67,
            0.94,
            0.41,
            0.165,
            0.195,
            0.058,
            0.046,
            0.035,
            0.025,
            0.027,
            0.014,
            0.014,
        ],
        1,
    ):
        slip = 0.019 * k * (1 - np.exp(-t / 0.033))
        y += (
            angle(k * f * t * (1 + 0.000049 * k * k) + slip + 0.039 * k)
            * level
            * np.exp(-t * (1.08 + k * 0.32))
        )
    y += 0.099 * noise(t, 142, 1944) * np.exp(-t / 0.019) + 0.22 * angle(
        124 * t
    ) * np.exp(-25 * t)
    return y * env(t, 0.005, g, 0.055)


def reed(f, g, v):
    t = tarr(g + 0.41)
    p = (
        f * t
        + 0.024 * angle(t * 5.06) * (1 - np.exp(-t / 0.23))
        - 0.039 * (1 - np.exp(-t / 0.067))
    )
    y = (
        0.83 * angle(p)
        + 0.105 * angle(2 * p)
        + 0.277 * angle(3 * p)
        + 0.032 * angle(5 * p)
        + 0.019 * noise(t, 510, 2700)
    )
    return y * (1 - 0.1 * angle(1.47 * t)) * env(t, 0.037, g, 0.066)


def pad(f, g, v):
    t = tarr(g + 1.08)
    y = t * 0.0
    for cents in [-6, 1, 5]:
        p = (
            f * t * 2 ** (cents / 1200)
            + rand()
            + 0.036 * angle(t * uniform(3, 5) + rand())
        )
        y += (
            0.41 * angle(p)
            + 0.145 * angle(2 * p)
            + 0.065 * angle(3 * p)
            + 0.042 * angle(4 * p)
        )
    return y * env(t, 0.24, g, 0.27)


def bell(f, g, v):
    t = tarr(g + 0.98)
    y = t * 0.0
    for ratio, amp, tau in [
        (1, 0.74, 0.57),
        (1.995, 0.1, 0.44),
        (2.812, 0.106, 0.25),
        (5.168, 0.064, 0.11),
        (1.003, 0.32, 0.49),
    ]:
        if ratio * f < 10800:
            y += amp * angle(f * ratio * t) * np.exp(-t / tau)
    return y * env(t, 0.004, g, 0.19)


levels = {
    "p": (piano, 0.69, -0.19),
    "m": (mallet, 0.74, 0.12),
    "s": (pizz, 0.67, 0.27),
    "b": (bass, 0.59, -0.06),
    "r": (reed, 0.312, -0.16),
    "h": (pad, 0.283, 0.18),
    "g": (bell, 0.28, 0.33),
}
# A compact 33-measure cue in F, with a brief, questioning dominant and two returning themes.
changes = {
    "F": ("F2", "C3", "A3 C4 F4 G4"),
    "C/E": ("E2", "G2", "G3 C4 E4 G4"),
    "Dm": ("D2", "A2", "A3 C4 D4 F4"),
    "Am": ("A2", "E3", "G3 C4 E4 A4"),
    "Bb": ("Bb1", "F2", "F3 Bb3 D4 A4"),
    "Bbm": ("Bb1", "F2", "Ab3 Db4 F4 G4"),
    "Gm": ("G2", "D3", "Bb3 D4 F4 A4"),
    "C7": ("C2", "G2", "G3 Bb3 E4 G4"),
    "A7": ("A2", "E3", "A3 C#4 E4 G4"),
    "F/A": ("A2", "C3", "A3 C4 F4 A4"),
    "Abdim": ("Ab2", "B2", "Ab3 B3 D4 F4"),
    "G": ("G2", "D3", "B3 D4 F4 G4"),
    "F6": ("F2", "C3", "A3 C4 D4 F4"),
    "Bb6": ("Bb1", "F2", "Bb3 D4 F4 G4"),
}
harmony = "F C/E Dm Am Bb F/A Gm C7 Dm A7 Dm Am Bb F/A Gm C7 Bb6 F/A Abs Gm Dm G Gm C7 F C/E Dm Am Bb Bbm F6 F6".replace(
    "Abs", "Abdim"
).split()
# Phrases are written in eighth notes. Silence is an intentional part of each answer.
melody = [
    "m 0:A4:2 2:C5:1 3:D5:2 6:C5:2",
    "p 1:G4:2 4:E4:2",
    "m 0:F4:1 1:A4:1 3:C5:2 5:A4:2",
    "p 0:G4:2 3:E4:1",
    "s 0:D4:2 3:F4:1 5:Bb4:2",
    "p 0:A4:3 6:F4:2",
    "m 0:G4:2 3:Bb4:1 4:A4:2",
    "p 2:G4:2 4:E4:2",
    "s 0:D4:1 2:F4:1 3:A4:2 6:F4:1",
    "m 1:E4:1 3:C#4:2 6:E4:1",
    "p 0:D4:2 2:A3:2 5:F4:2",
    "s 3:E4:1 5:G4:1 7:A4:1",
    "r 0:Bb4:3 4:A4:1.5 6:F4:1.7",
    "p 1:C5:1 3:A4:2",
    "s 0:Bb4:2 2:A4:1 3:G4:2 6:D4:1",
    "m 0:E4:2 3:G4:1 4:C5:3",
    "p 0:D5:2 3:Bb4:2 6:F4:1",
    "r 0:A4:2 3:C5:1.7 6:G4:1.5",
    "m 0:F4:1 2:D4:1 4:B3:1 5:D4:1",
    "p 1:G4:3 6:F4:1",
    "s 0:A4:1 2:D5:2 5:A4:1",
    "m 0:B4:2 4:G4:2",
    "p 0:F4:1 1:G4:1 3:Bb4:2 6:D5:1",
    "r 0:C5:2.8 4:G4:1.65 6:E4:1.4",
    "m 0:A4:2 2:C5:1 3:D5:2 6:C5:2",
    "p 1:G4:3 5:E4:1",
    "m 0:D4:1 1:F4:1 3:A4:1 4:C5:2 6:D5:2",
    "r 0:C5:2.7 4:A4:1.67 6:G4:1.44",
    "p 0:F4:2 3:Bb4:2 6:D5:2",
    "m 0:Db5:2 3:Bb4:2 6:G4:1",
    "p 0:A4:2 2:C5:1 3:D5:2 6:C5:1 7:A4:1",
    "m 0:F4:5",
]
# The morning request stays in the major key. Drop into its relative minor
# on the second charge. A short dominant sets up the train's final departure.
harmony = (
    harmony[:8]
    + ["F6"]
    + harmony[12:16]
    + harmony[8:12]
    + harmony[16:18]
    + harmony[19:30]
    + ["C7"]
    + harmony[30:]
)
melody = (
    melody[:8]
    + ["p 0:A4:2 3:C5:1 5:A4:1 7:F4:1"]
    + melody[12:16]
    + melody[8:12]
    + melody[16:18]
    + melody[19:30]
    + ["r 0:C5:3 4:G4:2 6:E4:1.5"]
    + melody[30:]
)
bars0 = np.array(
    [
        0.11,
        2.69,
        5.30,
        7.87,
        10.43,
        13.0,
        15.45,
        17.94,
        20.45,
        22.82,
        25.42,
        28.00,
        30.58,
        33.20,
        35.60,
        38.03,
        40.39,
        42.85,
        45.42,
        47.95,
        50.45,
        53.12,
        55.66,
        58.28,
        61.97,
        64.55,
        67.10,
        69.33,
        71.56,
        74.12,
        76.65,
        79.39,
        82.45,
        85.63,
    ]
)
bars = 0.11 + (bars0 - 0.11) * (dur - 2.06) / (82.45 - 0.11)
durations = np.diff(bars)


def at(bar, eighth):
    # Rail swing. Forward on the offbeat, slight pull into each cadence.
    return bars[bar] + (eighth + (0.136 if eighth % 2 == 1 else 0)) * durations[bar] / 8


def tone(k, n, bar, eighth, d=1, v=0.9, pan=None, delay=0):
    fn, level, pan0 = levels[k]
    f = hz(midi(n)) * 2 ** (uniform(-1.9, 1.9) / 1200)
    gate = d * durations[bar] / 8
    amp = v * uniform(0.93, 1.04)
    p = pan0 + uniform(-0.08, 0.08) if pan is None else pan
    y = fn(f, gate, amp)
    emit(at(bar, eighth) + delay + uniform(-0.01, 0.01), y, level * amp, p)


def kit(kind, bar, e, v, p=0):
    t = tarr(0.42)
    if kind == "rail":
        y = (
            noise(t, 1600, 7250) * np.exp(-t / 0.038) * 0.39
            + angle(t * 903) * np.exp(-t / 0.016) * 0.31
        )
    if kind == "sweep":
        y = noise(t, 800, 6450) * np.sin(pi * np.minimum(t / 0.37, 1)) ** 2 * 0.173
    if kind == "snare":
        y = noise(t, 820, 6470) * np.exp(-t / 0.065) * 0.4 + 0.18 * angle(
            t * 180
        ) * np.exp(-t / 0.078)
    if kind == "stick":
        y = (
            0.63 * angle(t * 531) + 0.3 * angle(t * 1034) + noise(t, 1500, 5700) * 0.25
        ) * np.exp(-t / 0.031)
    if kind == "kick":
        y = 0.7 * angle(62 * t + 1.21 * (1 - np.exp(-t / 0.017))) * np.exp(
            -t / 0.093
        ) + noise(t, 290, 2600) * 0.094 * np.exp(-t / 0.012)
    emit(
        at(bar, e) + uniform(-0.009, 0.009),
        y * env(t, 0.0019, 0.31, 0.025),
        v * uniform(0.88, 1.08),
        p,
    )


for j, name in enumerate(harmony):
    root, fifth, voicing = changes[name]
    T = voicing.split()
    k, *notes = melody[j].split()
    w = [
        0.91,
        0.86,
        0.77,
        0.73,
        0.84,
        0.83,
        0.82,
        0.68,
        0.73,
        0.69,
        0.73,
        0.73,
        0.87,
        0.84,
        0.85,
        0.78,
        0.77,
        0.75,
        0.69,
        0.77,
        0.83,
        0.8,
        0.83,
        0.79,
        0.91,
        0.82,
        0.84,
        0.9,
        0.83,
        0.76,
        0.81,
        0.92,
        1.0,
    ][j]
    for pos, token in enumerate(notes):
        e, n, d = token.split(":")
        e = int(e)
        d = float(d)
        level = 1 if pos == 0 else 0.76 + 0.13 * rand()
        tone(k, n, j, e, d * 1.06, w * level)
        if j in (0, 6, 8, 12, 17, 22, 24, 28, 31, 32) and pos in (0, 2):
            tone("g", midi(n) + 12, j, e, d + 0.4, w * 0.64, delay=0.025)
    # piano or pizz chord impulses with individual string delays
    if j < 32:
        rhythm = (
            [(2, 0.42), (5, 0.34)]
            if j % 4 in (0, 1)
            else [(1, 0.33), (4, 0.46), (7, 0.22)]
        )
        if j in (0, 1, 7, 12, 16, 23, 29, 30):
            rhythm = [(2, 0.32), (5, 0.26)]
        if j in (7, 12, 16, 23):
            rhythm = [(2, 0.34)]
        instrumental = (
            "s" if j in [0, 1, 5, 6, 8, 9, 10, 11, 16, 17, 22, 24, 25, 27, 28] else "p"
        )
        for e, level in rhythm:
            for i, n in enumerate(T[:3]):
                tone(
                    instrumental,
                    n,
                    j,
                    e,
                    (1.7 if e <= 4 else 1.16),
                    level * 0.87 * w,
                    pan=(-0.41 + 0.15 * i),
                    delay=0.013 * i,
                )
    if j in [
        0,
        2,
        4,
        6,
        8,
        9,
        10,
        11,
        12,
        13,
        15,
        16,
        17,
        18,
        19,
        20,
        21,
        22,
        23,
        24,
        26,
        27,
        28,
        29,
        30,
        31,
        32,
    ]:
        for i, n in enumerate(T[0:3]):
            tone("h", n, j, 0, 7.4, 0.51 if j < 24 else 0.61, pan=-0.47 + 0.44 * i)
    # fingered acoustic bass, with a varied pickup toward the next chord
    if j == 0:
        pattern = [(0, root, 4, 0.75)]
    elif j in (7, 12, 16, 23):
        pattern = [(0, root, 3, 0.87), (3, fifth, 1.8, 0.71)]
    elif j in (3, 14, 19, 27, 28):
        pattern = [
            (0, root, 2, 0.82),
            (3, fifth, 1.35, 0.57),
            (5, root, 1.96, 0.68),
            (7, midi(changes[harmony[j + 1]][0]) + 1, 1, 0.55),
        ]
    elif j in (29, 32):
        pattern = [(0, root, 6, 0.87)]
    else:
        pattern = [(0, root, 3, 0.9), (4, fifth, 2.64, 0.68)]
    for e, n, d, v in pattern:
        tone("b", n, j, e, d, v * w)
    # brushed wheel rhythm, loosening on the half cadences
    if 1 <= j < 32:
        short = j in (7, 12, 16, 23, 29, 30, 31)
        ks = 0.56 if j in [1, 2, 8, 13, 16, 17, 29, 30, 31] else 0.77
        for e in (0, 4):
            if short and e >= 4:
                continue
            kit("kick", j, e, 0.47 * ks)
            kit("sweep", j, e + 0.45, 0.26 * ks, -0.37)
        for e in (2, 6):
            if short and e >= 6:
                continue
            kit("snare", j, e, 0.27 * ks, -0.21)
        for e in (0, 1, 3, 4, 5, 7):
            if short and e >= 4:
                continue
            kit(
                "rail",
                j,
                e,
                ks * (0.235 if e in (0, 4) else 0.122),
                0.35 if e % 2 else -0.31,
            )
        if j % 4 == 2 or j in [9, 11, 21, 27]:
            kit("stick", j, 7, 0.21 * ks, 0.24)
        if j in [3, 12, 14, 20, 22, 25, 27]:
            kit("stick", j, 3, 0.16 * ks, -0.32)
# playful replies from a second player
for j, e, n in [
    (1, 6, "C4"),
    (3, 5, "C4"),
    (3, 6, "E4"),
    (5, 3, "F4"),
    (7, 7, "G3"),
    (14, 7, "G4"),
    (16, 0, "C4"),
    (10, 6, "C4"),
    (12, 6, "G3"),
    (19, 4, "D4"),
    (21, 6, "D4"),
    (25, 3, "C4"),
    (27, 2, "E4"),
    (29, 2, "F4"),
]:
    tone("s", n, j, e, 0.9, 0.49, pan=0.4)
for j in [4, 9, 17, 24, 28]:
    for a, n in enumerate(changes[harmony[j]][2].split()[:3]):
        tone("p", n, j, 0, 3.6, 0.2, pan=0.11 * a, delay=a * 0.027)
for i, n in enumerate(["F3", "A3", "C4", "F4", "G4", "C5"]):
    tone("p", n, 32, 0, 6.1, 0.41 - i * 0.024, pan=-0.36 + 0.13 * i, delay=0.034 * i)
tone("g", "F5", 32, 0, 4.2, 0.69, pan=0.18, delay=0.153)
# Stereo room, short early reflections and a softened diffuse tail.
y = mix.copy()
for c in range(2):
    for d, lv in [
        (0.014, 0.087),
        (0.029, 0.071),
        (0.043, 0.082),
        (0.06, 0.05),
        (0.093, 0.036),
    ]:
        ix = round(R * (d + uniform(-0.003, 0.003)))
        y[ix:, c] += mix[:-ix, 1 - c] * lv
    t = tarr(1.34)
    ir = noise(t, 169, 5200) * np.exp(-t / 0.216) * np.minimum(1, t / 0.046)
    ir = ir / np.linalg.norm(ir) * 0.139
    y[:, c] += signal.fftconvolve(mix[:, c] * 0.81 + mix[:, 1 - c] * 0.32, ir)[:N]
y = signal.sosfilt(signal.butter(2, 36, "highpass", fs=R, output="sos"), y, axis=0)
# Slightly emphasize the little openings between narration fragments.
if score["clips"]:
    t = np.arange(N) / R
    e = np.zeros(N)
    for c in score["clips"]:
        left, right = c["start"], c["end"]
        lo, hi = max(0, round((left - 0.3) * R)), min(N, round((right + 0.3) * R))
        a = t[lo:hi]
        e[lo:hi] = np.maximum(
            e[lo:hi],
            np.minimum(1, np.minimum((a - left + 0.3) / 0.3, (right + 0.3 - a) / 0.3)),
        )
    y *= 10 ** (-1.24 * e[:, None] / 20)
y[-int(0.86 * R) :] *= np.cos(np.linspace(0, pi / 2, int(0.86 * R)))[:, None] ** 2
y[: int(0.032 * R)] *= np.linspace(0, 1, int(0.032 * R))[:, None]
y = signal.resample_poly(y, 2, 1, axis=0)
size = round(dur * 48000)
if len(y) < size:
    y = np.pad(y, ((0, size - len(y)), (0, 0)))
y = y[:size]
y /= max(abs(y.min()), abs(y.max()))
y = np.tanh(y * 0.98) * 0.9


def loud(sig):
    r = subprocess.run(
        [
            "ffmpeg",
            "-nostats",
            "-hide_banner",
            "-f",
            "f32le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-i",
            "pipe:0",
            "-af",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ],
        input=sig.astype("f").tobytes(),
        capture_output=True,
        check=True,
    )
    txt = r.stderr.decode().split("Summary:")[-1]
    return float(re.search(r"I:\s+(-?\d+\.\d+) LUFS", txt)[1]), txt


l, _ = loud(y)
y *= 10 ** ((-22.0 - l) / 20)
if np.abs(y).max() > 0.9:
    y *= 0.9 / np.abs(y).max()
wavfile.write(ROOT / "music.wav", 48000, np.round(y * 2147483647).astype("int32"))
print(
    "duration",
    dur,
    "first downbeat",
    bars[0],
    "final downbeat",
    bars[-2],
    "bpm",
    round(240 / np.mean(durations), 2),
    "narration clips",
    len(score["clips"]),
)
print("bars", bars.round(2))
print(loud(y)[1])
