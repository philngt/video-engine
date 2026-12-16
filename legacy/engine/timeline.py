"""Derive a timeline from recorded audio and map it to storyboard time."""

import math
from pathlib import Path

import numpy as np
import soundfile as sf

FPS = 30
RATE = 48000


def measure(path: Path) -> float:
    audio, rate = sf.read(path)
    if (
        rate != RATE
        or audio.ndim != 1
        or len(audio) < RATE // 10
        or not np.isfinite(audio).all()
    ):
        raise ValueError(f"Expected mono 48 kHz speech in {path}")
    # Keep the complete last phoneme and 170 ms of room tone.
    block = RATE // 100
    padded = np.pad(audio, (0, -len(audio) % block))
    power = np.mean(padded.reshape(-1, block) ** 2, axis=1)
    active = np.flatnonzero(power > 0.005**2)
    if not len(active):
        raise ValueError(f"No audible speech in {path}")
    return min(len(audio) / RATE, (int(active[-1]) + 17) / 100)


def synchronize(folder: Path, reference: dict) -> dict:
    """Keep the authored lead-in, pauses and tail even if a line is re-recorded."""
    lines = (folder / "lines.txt").read_text(encoding="utf-8-sig").splitlines()
    ref = reference["clips"]
    if len(lines) != len(ref) or not all(line.strip() for line in lines):
        raise ValueError(f"Expected {len(ref)} non-empty lines to match the storyboard")
    result = []
    shift = 0.0
    for i, (line, cue) in enumerate(zip(lines, ref, strict=True)):
        start = round(cue["start"] + shift, 6)
        end = round(start + measure(folder / f"voice/{i:02d}.wav"), 6)
        result.append({**cue, "start": start, "end": end, "text": line})
        shift = end - cue["end"]
    frames = math.ceil(round((reference["duration"] + shift) * FPS, 6))
    return {"duration": round(frames / FPS, 7), "clips": result}


def anchors(data):
    points = [0.0]
    for clip in data["clips"]:
        points.extend((clip["start"], clip["end"]))
    points.append(data["duration"])
    if not np.isfinite(points).all() or not np.all(np.diff(points) > 0):
        raise ValueError("Cue times must be increasing and separated by pauses")
    return points
