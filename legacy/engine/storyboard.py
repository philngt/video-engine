"""Author shots in reference time. The renderer stretches them to the recorded voice."""

import json
import math
from bisect import bisect_right
from pathlib import Path


def text(value, name):
    if not isinstance(value, str) or not value.strip() or len(value.splitlines()) != 1:
        raise ValueError(f"{name} must be one nonempty line")
    return value.strip()


def number(value, name, low, high):
    if (
        type(value) not in (float, int)
        or not math.isfinite(value)
        or not low <= value <= high
    ):
        raise ValueError(f"{name} must be a number from {low} to {high}")
    return value


def load(path: Path, scenes):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("shots"), list)
        or not data["shots"]
    ):
        raise ValueError(f"Expected a nonempty shots array in {path}")
    title = text(data.get("title"), "title")
    start = number(data.get("lead", 0.35), "lead", 0.05, 60)
    clips = []
    for i, shot in enumerate(data["shots"]):
        name = f"shots[{i}]"
        if not isinstance(shot, dict) or not shot:
            raise ValueError(
                f"Invalid storyboard at {name}, expected a nonempty object"
            )
        scene = text(shot.get("scene"), f"{name}.scene")
        if scene not in scenes:
            raise ValueError(
                f"Unknown scene {scene} at {name}. Register it in scenes.py."
            )
        sound = shot.get("sound", "none")
        if sound not in ("none", "tap", "chime", "swoosh"):
            raise ValueError(f"Unknown sound at {name}")
        length = number(shot.get("seconds"), f"{name}.seconds", 0.1, 300)
        end = round(start + length, 6)
        clips.append(
            {
                "start": start,
                "end": end,
                "scene": scene,
                "text": text(shot.get("line"), f"{name}.line"),
                "visual": text(shot.get("visual"), f"{name}.visual"),
                "sound": sound,
                "at": number(shot.get("at", 0.5), f"{name}.at", 0, 1),
            }
        )
        default_pause = 0.85 if i == len(data["shots"]) - 1 else 0.28
        pause = number(shot.get("pause", default_pause), f"{name}.pause", 0.05, 60)
        start = round(end + pause, 6)
    return title, {"duration": start, "clips": clips}


def pose(reference, seconds):
    """Hold the previous shot over each pause. Shots can also animate using seconds."""
    clips = reference["clips"]
    i = max(0, bisect_right(clips, seconds, key=lambda c: c["start"]) - 1)
    clip = clips[i]
    progress = (seconds - clip["start"]) / (clip["end"] - clip["start"])
    return clip["scene"], min(1.0, max(0.0, progress))
