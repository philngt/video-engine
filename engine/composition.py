"""Renderer for validated plans. Each frame is a pure sample of the shot tracks."""

import runpy
from bisect import bisect_right
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from . import stage

# Coordinate space shared with the Skia renderer.
CENTER = (800, 450)
DEFAULTS = {"x": 0, "y": 0, "scale": 1, "angle": 0, "opacity": 1}


def sample(keys, progress):
    """Smoothly interpolate normalized time, holding the first and last poses."""
    i = bisect_right(keys, progress, key=lambda key: key["at"])
    left, right = keys[max(0, i - 1)], keys[min(i, len(keys) - 1)]
    if left is right:
        return {k: left.get(k, default) for k, default in DEFAULTS.items()}
    f = (progress - left["at"]) / (right["at"] - left["at"])
    t = f * f * (3 - 2 * f)
    return {
        k: (1 - t) * left.get(k, default) + t * right.get(k, default)
        for k, default in DEFAULTS.items()
    }


@lru_cache
def extension(path):
    # Only paths resolved from the validated extension list reach the renderer.
    return runpy.run_path(str(path))


def draw_layer(canvas, layer, seconds, progress, root):
    state = sample(layer["keys"], progress)
    if state["opacity"] == 0:
        return
    kind = layer["kind"]
    if kind.startswith("custom:"):
        paint = extension(root / "extensions" / (kind.split(":")[1] + ".py"))["draw"]
    else:
        paint = stage.ART[kind]
    before = canvas.save()
    try:
        if state["opacity"] < 1:
            canvas.saveLayerAlpha(None, round(255 * state["opacity"]))
        canvas.translate(state["x"], state["y"])
        canvas.rotate(state["angle"])
        canvas.scale(state["scale"], state["scale"])
        paint(canvas, seconds, progress, layer.get("params", {}))
    finally:
        canvas.restoreToCount(before)


@dataclass
class Film:
    """The same data snapshot is passed to every spawned render worker."""

    ROOT: Path
    plan: dict
    COMMENT = ""

    @property
    def TITLE(self):
        return self.plan["title"]

    @property
    def REFERENCE(self):
        return self.plan["reference"]

    def draw(self, canvas, seconds):
        clips = self.REFERENCE["clips"]
        i = bisect_right(clips, seconds, key=lambda clip: clip["start"])
        clip = clips[max(0, i - 1)]
        fraction = (seconds - clip["start"]) / (clip["end"] - clip["start"])
        progress = max(0.0, min(1.0, fraction))
        before = canvas.save()
        try:
            if clip["backdrop"] == "landscape":
                stage.backdrop(canvas, seconds, clip["background"])
            else:
                canvas.clear(0xFF000000 | int(clip["background"][1:], 16))
            if clip["camera"]:
                camera = sample(clip["camera"], progress)
                canvas.translate(*CENTER)
                canvas.scale(camera["scale"], camera["scale"])
                canvas.rotate(-camera["angle"])
                canvas.translate(-camera["x"], -camera["y"])
            for layer in clip["layers"]:
                draw_layer(canvas, layer, seconds, progress, self.ROOT)
        finally:
            canvas.restoreToCount(before)
