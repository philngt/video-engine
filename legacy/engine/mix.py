"""Blend the 48 kHz dialogue with the score and Foley in the output folder."""

import json
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

RATE = 48000


def read(path):
    data, rate = sf.read(path)
    if rate != RATE or not np.isfinite(data).all():
        raise ValueError(f"Expected finite 48 kHz audio in {path}")
    return data


def mix(folder: Path, timeline: dict):
    count = round(timeline["duration"] * RATE)
    voice = np.zeros(count)
    for i, clip in enumerate(timeline["clips"]):
        a, b = round(clip["start"] * RATE), round(clip["end"] * RATE)
        y = read(folder / f"voice/{i:02d}.wav")[: b - a]
        if y.ndim != 1 or len(y) != b - a or len(y) < 2700 or not np.any(y):
            raise ValueError(f"Missing or invalid narration for clip {i}")
        y = signal.sosfilt(signal.butter(2, 69, "highpass", fs=RATE, output="sos"), y)
        y += 0.1 * signal.sosfilt(
            signal.butter(1, [2050, 4350], "band", fs=RATE, output="sos"), y
        )
        y *= 0.122 / np.sqrt(np.mean(y * y))
        y[:240] *= np.linspace(0, 1, 240)
        y[-2700:] *= np.linspace(1, 0, 2700)
        voice[a:b] += 0.825 * np.tanh(y / 0.825)
    stereo = np.column_stack([voice, voice])
    # Four short, low-level reflections add a little space without smearing consonants.
    for j, (a, b) in enumerate([(533, 729), (993, 1197), (1636, 1219), (2489, 2233)]):
        for c, m in enumerate([a, b]):
            stereo[m:, c] += voice[:-m] * 0.031 * (0.68**j)
    env = np.sqrt(
        np.mean(np.pad(voice, (0, -count % 480)).reshape(-1, 480) ** 2, axis=1)
    )
    activity = gaussian_filter1d(maximum_filter1d(np.minimum(env * 33, 1), 29), 7)
    duck = np.interp(np.arange(count) / 480, np.arange(len(activity)), activity)[
        :, None
    ]
    if timeline.get("soundtrack") == "voice-only":
        out = stereo
    else:
        score = read(folder / "music.wav")
        fx = read(folder / "foley.wav")
        if not score.shape == fx.shape == stereo.shape:
            raise ValueError("Rebuild the stereo score and effects for this timeline")
        out = stereo + score * (0.421 - 0.136 * duck) + fx * (1.05 - 0.16 * duck)
    out[:1500] *= np.linspace(0, 1, 1500)[:, None]
    fade = min(14400, len(out))
    out[-fade:] *= np.linspace(1, 0, fade)[:, None]
    peak = np.max(np.abs(out))
    if not 0 < peak < 0.98:
        raise ValueError(f"Check mix levels before export (peak {peak})")
    sf.write(folder / "mix.wav", out, RATE, subtype="PCM_24")


if __name__ == "__main__":
    mix(Path.cwd(), json.loads(Path("times.json").read_text(encoding="utf-8")))
