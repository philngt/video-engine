"""Storybook railway effects. Set event offsets in the cue list and run this file."""

import json
import re
import subprocess
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

root = Path.cwd()
timeline = json.loads((root / "times.json").read_text(encoding="utf-8"))
S = np.array([i["start"] for i in timeline["clips"]])
E = np.array([i["end"] for i in timeline["clips"]])
R = 48000
N = round(R * timeline["duration"])
master = np.zeros((N, 2))
rg = np.random.default_rng(3025)
rand = rg.uniform
TAU = np.pi * 2


def clock(d):
    return np.arange(round(R * d)) / R


def hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def tone(t, f, phi=0):
    return np.sin(TAU * f * t + phi)


def osc(freq):
    return np.sin(np.cumsum(freq) * TAU / R)


def env(t, a=0.005, d=0.045, hold=0):
    return (1.0 - np.exp(-t / a)) * np.exp(-np.maximum(0, t - hold) / d)


def band(t, l, h, order=2):
    out = signal.sosfilt(
        signal.butter(order, [l, h], btype="band", fs=R, output="sos"),
        rg.standard_normal(len(t)),
    )
    return out / max(0.00001, out.std())


def spice(t, level=0.06, rate=60):
    pts = np.linspace(0, t[-1], max(3, int(t[-1] * rate)))
    return 1 + level * np.interp(t, pts, rg.normal(size=len(pts)))


def hit(at, v, db, pan=0):
    # db sets the on-axis peak, pan ranges from -1 to +1
    y = v * (10 ** (db / 20)) / max(0.00001, np.max(abs(v)))
    y[:32] *= np.linspace(0, 1, 32)
    m = min(len(y), int(0.014 * R))
    y[-m:] *= np.linspace(1, 0, m)
    if isinstance(pan, tuple):
        pan = np.linspace(*pan, len(y))
    i = round(R * at)
    a = max(0, -i)
    b = min(len(y), N - i)
    if a >= b:
        return
    for c, z in enumerate((-1, 1)):
        master[i + a : i + b, c] += (y * np.sqrt(1 + z * pan))[a:b]


def snap(at, db=-18, pan=0, f=400, metal=0.3, tail=0.023):
    t = clock(tail * 7.5)
    y = band(t, 700, 4600) * env(t, 0.0008, 0.007) * 0.45
    y += band(t, 125, 1500) * env(t, 0.001, 0.012) * 0.25
    y += (tone(t, f) * 0.8 + tone(t, 1.58 * f) * 0.44 + tone(t, 1.97 * f) * 0.24) * env(
        t, 0.001, tail
    )
    y += (
        (tone(t, 1595 + f) + tone(t, 2230 + f) * 0.31)
        * env(t, 0.003, tail * 1.45)
        * metal
    )
    hit(at, y, db, pan)


def thud(at, db=-20, pan=0):
    t = clock(0.37)
    y = (osc(93 + 181 * np.exp(-34 * t)) + 0.35 * band(t, 65, 490)) * env(
        t, 0.0021, 0.055
    )
    hit(at, y, db, pan)


def latch(at, db=-16, pan=0):
    snap(at - 0.068, db - 6, pan, 698, 0.31, 0.013)
    snap(at - 0.047, db - 9, pan, 502, 0.54, 0.015)
    snap(at, db, pan, 320, 0.23, 0.024)
    thud(at + 0.003, db - 4, pan)
    snap(at + 0.038, db - 3.5, pan, 1150, 0.55, 0.026)
    snap(at + 0.056, db - 9, pan, 864, 0.25, 0.011)


def ping(at, n, db=-22, pan=0, tau=0.13, coin=False):
    f = hz(n)
    t = clock(tau * 6)
    y = 0.0
    for b, a in [
        (1, 1),
        (1.003, 0.35),
        (2.02 if not coin else 1.601, 0.35),
        (2.46, 0.18),
        (3.055, 0.075),
    ]:
        y += tone(t, f * b, rand(-2, 2)) * a * env(t, 0.0026, tau / b)
    y += band(t, 570, 4150) * env(t, 0.001, 0.004) * 0.31
    hit(at, y, db, pan)
    if coin:
        snap(at + 0.013, db - 1.8, pan, 900, 0.31, 0.009)
        snap(at + 0.056, db - 5.6, pan, 1605, 0.54, 0.013)
        snap(at + 0.117, db - 9, pan, 1470, 0.23, 0.008)


def chirp(at, m, d, db=-22, pan=0):
    t = clock(d)
    f = hz(np.interp(t, np.linspace(0, d, len(m)), m))
    y = (osc(f) + 0.13 * osc(2 * f) + 0.035 * osc(3 * f)) * np.sin(
        np.pi * t / d
    ) ** 0.83
    hit(at, y, db, pan)


def whistle(at, db=-22, pan=0, d=0.62):
    t = clock(d + 0.62)
    slide = (
        1
        - 0.067 * np.exp(-37 * t)
        + 0.004 * tone(t, 4.25)
        - 0.017 * t
        - 0.074 * np.maximum(0, (t - d) / 0.16)
    )
    air = band(t, 420, 2440)
    y = 0.0
    for m, g, delay in [(65, 0.72, 0.0), (72, 1, 0.024), (77, 0.23, 0.077)]:
        pitch = hz(m) * slide * spice(t, 0.0014, 30)
        q = osc(pitch) + 0.12 * osc(pitch * 2) + 0.052 * osc(pitch * 3.001)
        y += g * q * env(np.maximum(0, t - delay), 0.055, 0.088, d) * spice(t, 0.05, 35)
    y += 0.15 * air * env(t, 0.045, 0.18, d)
    y += 0.21 * band(t, 280, 590) * env(t, 0.062, 0.15, d)
    hit(at, y, db, pan)
    hit(at + 0.183, y, db - 13, -0.38)
    hit(at + 0.285, y, db - 17, 0.54)


def roll(at, d, db=-31, p1=-0.36, p2=0.54):
    t = clock(d)
    mod = np.sin(np.pi * t / d) ** 0.62
    y = band(t, 59, 149) + 0.31 * band(t, 150, 740) + 0.18 * band(t, 580, 1840)
    y = y * (0.73 + 0.08 * tone(t, 4.75) + 0.06 * tone(t, 9.5)) + 0.26 * tone(t, 89)
    hit(at, y * mod, db + 3, (p1, p2))
    for i, x in enumerate(np.arange(0.12, d - 0.18, 0.384)):
        pan = p1 + (p2 - p1) * x / d
        z = db + 4 + 20 * np.log10(0.014 + np.sin(np.pi * x / d) ** 0.74)
        for a, f in [(0, 182), (0.119, 221)]:
            snap(at + x + a, z, pan, rand(f - 15, f + 15), 0.06, 0.024)
            thud(at + x + a + 0.021, z - 4, pan)
        tt = clock(0.38)
        puff = (
            (band(tt, 195, 818) + 0.3 * band(tt, 800, 4000))
            * spice(tt, 0.1)
            * env(tt, 0.04, 0.083)
        )
        hit(at + x - 0.045, puff, z - 2, pan)


def woosh(at, d, db=-29, p1=-0.54, p2=0.58, bright=False):
    t = clock(d)
    g = t / d
    y = band(t, 128, 660) * 0.74 + band(t, 730, 2650) * (0.51 if bright else 0.18)
    y += osc(108 + 156 * (1 - g) ** 2) * 0.28
    hit(at - d * 0.49, y * np.sin(g * np.pi) ** 3.8, db, (p1, p2))


def paper(at, d=0.25, db=-23, pan=0):
    t = clock(d)
    u = t / d
    k = 3.32 * u - 1.4 * u * u
    y = (
        0.36 * band(t, 1180, 5400) * spice(t, 0.32, 158)
        + 0.69 * band(t, 375, 1540)
        + 0.34 * band(t, 240, 500)
    )
    y *= 0.31 + 0.59 * (0.5 + 0.5 * np.cos(TAU * (k * 2.24))) ** 1.8
    hit(at, y * np.sin(np.pi * u) ** 1.1, db, pan)


def place(at, db=-18, pan=0):
    paper(at - 0.284, 0.29, db - 3, pan)
    snap(at, db, pan, 468, 0.046, 0.014)
    t = clock(0.23)
    y = (band(t, 500, 2100) + 0.35 * band(t, 1400, 5300)) * env(t, 0.002, 0.035)
    hit(at + 0.004, y, db - 2, pan)
    paper(at + 0.073, 0.143, db - 6, pan)


def pencil(at, d, pan, db=-24, eraser=False):
    t = clock(d)
    x = np.cumsum(spice(t, 0.26, 25)) / R
    phase = x * rand(2.6, 5.2) if not eraser else x * 3
    pressure = (0.5 + 0.5 * np.sin(TAU * phase)) ** 1.2
    y = (
        band(t, 510, 1420) * 0.46
        + band(t, 1750, 4610) * 0.39
        + band(t, 3200, 6800) * (0.12 if eraser else 0.32)
    )
    if eraser:
        y += band(t, 195, 600) * 0.6
    else:
        y += 0.09 * osc(1880 + 220 * pressure)
    y *= np.sin(np.pi * t / d) ** 0.5 * spice(t, 0.26, 170) * (0.09 + pressure)
    hit(at, y, db, pan)


def spool(at, d, db=-24, pan=0):
    t = clock(d)
    f = 139 + 33 * env(t, 0.14, 0.8) + 105 * (np.sin(2 * np.pi * t * 2.25) ** 6)
    fl = osc(f) * 0.44 + osc(2 * f) * 0.29 + osc(4 * f) * 0.15
    y = (
        (fl + 0.53 * band(t, 273, 1274) + 0.32 * band(t, 1160, 2280))
        * (0.76 + 0.25 * tone(t, 24))
        * np.sin(np.pi * t / d) ** 0.42
    )
    hit(at, y, db, pan)
    for tt in np.arange(0.08, d - 0.08, 0.142):
        snap(at + tt, db - 4, pan, rand(463, 507), 0.05, 0.018)


# Cue list
# 00. Station and the case
roll(0.012, 3.52, -35, -0.51, 0.5)
whistle(S[0] - 0.48, -20, -0.23, 0.52)
latch(S[0] + 1.33, -16, 0.18)
# 01. Question, then 02. typing
chirp(S[1] + 0.21, [69, 67, 74], 0.21, -20.2, 0.19)
chirp(S[1] + 0.47, [74, 77], 0.12, -23.2, 0.22)
for j in (0.12, 0.254, 0.33, 0.456, 0.652, 1.22, 1.31, 1.485, 1.675, 1.81):
    snap(S[2] + j, rand(-21, -17.5), rand(-0.35, 0.26), rand(293, 499), 0.1, 0.015)
    snap(S[2] + j + 0.056, -26, 0.12, rand(638, 743), 0.08, 0.009)
# 03. Paper cascade
woosh(S[3] + 0.76, 1.3, -27, 0.5, -0.3, True)
for j in range(23):
    f = rand(0.01, 1.64)
    paper(S[3] + f, rand(0.19, 0.37), rand(-31, -24), rand(-0.65, 0.58))
for j in range(8):
    tt = rand(0.56, 1.59)
    snap(S[3] + tt, rand(-26, -20), rand(-0.49, 0.5), rand(241, 567), 0.044, 0.018)
thud(S[3] + 1.63, -15, 0.08)
place(S[3] + 1.64, -20, -0.12)
paper(S[3] + 1.94, 0.27, -26, -0.34)
# 04. Single message
chirp(S[4] + 0.4, [50, 67, 74], 0.11, -19, -0.35)
chirp(S[4] + 1.91, [74, 70, 68], 0.2, -23, 0.21)
chirp(S[4] + 2.18, [68, 68, 76], 0.27, -21, 0.29)
# 05. contextd cue (C7)
for j, n in enumerate([67, 72, 76]):
    ping(S[5] - 0.14 + j * 0.172, n, -21 + j * 0.6, (j - 1) * 0.22, 0.146)
# 06. Pass a train, 07. notification
woosh(S[6] - 0.16, 1.2, -21, 0.7, -0.69)
roll(S[6] - 0.61, 1.93, -34, 0.7, -0.69)
ping(S[7] + 0.16, 76, -20, -0.16, 0.126)
ping(S[7] + 0.29, 81, -21, 0.14, 0.147)
# 08. Two pages, 09. duplicate charge
place(S[8] + 0.57, -18, -0.22)
place(S[8] + 2.04, -18, 0.21)
for j, d in enumerate([0.99, 0.50]):
    ping(E[9] - d, 76, -19.7, -0.19 + j * 0.38, 0.104, True)
# 10. Ledger and procedure
snap(S[10] + 1.94, -19, 0.23, 342, 0.12, 0.026)
spool(S[10] + 1.998, 0.3, -25, 0.18)
place(S[10] + 2.46, -19, 0.27)
paper(S[10] + 3.47, 0.34, -23, -0.25)
# 11. Case opens, 12. group writing
latch(S[11] + 0.71, -16, -0.1)
for tt, d, p in [
    (0.08, 0.49, -0.45),
    (0.62, 0.52, -0.22),
    (1.07, 0.55, 0.12),
    (1.59, 0.67, 0.38),
]:
    pencil(S[12] + tt, d, p, -20.7)
# 13. Switch and sliding shelves
latch(S[13] + 1.4, -17, 0.31)
spool(S[13] + 1.54, 0.86, -24, -0.15)
woosh(S[13] + 2.01, 1.02, -26, -0.1, -0.41)
thud(S[13] + 2.48, -19, -0.42)
snap(S[13] + 2.489, -22, -0.43, 244, 0.08, 0.021)
# 14. Sorting
for tt, p in [(0.23, -0.4), (1.36, 0.17), (2.08, -0.12), (3.48, 0.36)]:
    paper(S[14] + tt, 0.37, -21, p)
    snap(S[14] + tt + 0.322, -19, p, 437, 0.084, 0.016)
    snap(S[14] + tt + 0.366, -24, p, 717, 0.084, 0.016)
    spool(S[14] + tt + 0.069, 0.194, -28, p)
# 15. Case ready
latch(S[15] + 0.32, -17.1, 0.13)
ping(S[15] + 0.417, 79, -22, 0.19, 0.16)
ping(S[15] + 0.529, 82, -23, 0.28, 0.17)
# 16. Receipt
spool(S[16] + 0.11, 0.81, -22, -0.32)
spool(S[16] + 1.034, 0.405, -22, -0.24)
paper(S[16] + 1.332, 0.24, -23, -0.12)
for j, (tt, n) in enumerate([(1.63, 72), (2.64, 79), (3.78, 76)]):
    ping(S[16] + tt, n, -21, 0.19 * j - 0.22, 0.107)
# 17. Handoff
chirp(S[17] + 0.15, [69, 74], 0.112, -21, -0.33)
chirp(S[17] + 0.29, [74, 76], 0.157, -22, -0.33)
woosh(S[17] + 1.56, 0.683, -26, -0.41, 0.39)
chirp(S[17] + 2.52, [76, 72], 0.11, -21, 0.35)
chirp(S[17] + 2.67, [72, 67], 0.205, -21, 0.35)
# 18. Revise original
pencil(S[18] + 0.94, 0.54, -0.19, -21, True)
pencil(S[18] + 2.21, 0.74, 0.06, -22)
snap(S[18] + 3.497, -19, 0.13, 385, 0.04, 0.019)
thud(S[18] + 3.51, -17, 0.16)
snap(S[18] + 3.602, -23, 0.14, 565, 0.27, 0.018)
# 19. Sendoff
roll(S[19] + 0.24, timeline["duration"] - S[19] - 0.37, -32, -0.56, 0.51)
whistle(E[19] + 0.05, -20, 0.22, 0.77)
# Finishing. Predelay and reflections on opposite sides of the carriage.
for c, z in enumerate([-1, 1]):
    for ms, g in [(13, 0.056), (31, 0.043), (64, 0.028), (97, 0.016)]:
        m = round((ms + z * 3.47) * 0.001 * R)
        master[m:, c] += master[:-m, 1 - c] * g
master = signal.sosfilt(
    signal.butter(2, [48, 9250], btype="band", fs=R, output="sos"), master, axis=0
)
master[-int(0.41 * R) :] *= np.linspace(1, 0, int(0.41 * R))[:, None]


def render(signal):
    wavfile.write(
        root / "foley.wav", R, np.clip(signal * 32767, -32767, 32767).astype("int16")
    )
    diag = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            str(root / "foley.wav"),
            "-af",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stderr.split("Summary:")[-1]
    return [
        float(re.search(m, diag)[1])
        for m in [
            r"I:\s*(-?[\d.]+) LUFS",
            r"Peak:\s*(-?[\d.]+) dBFS",
            r"LRA:\s*(-?[\d.]+) LU",
        ]
    ]


stats = render(master)
print("raw", stats, "abs", abs(master).max())
gain = min(-32 - stats[0], -10 - stats[1])
master *= 10 ** (gain / 20)
print("gain", gain, "final LUFS dBTP LRA", render(master))
print("peaks by shot:")
for i, begin in enumerate(S):
    left = int(R * (begin - 0.2)) if i else 0
    right = int(R * (S[i + 1] - 0.2)) if i < 19 else N
    print(i, round(20 * np.log10(np.max(np.abs(master[left:right]))), 2))
