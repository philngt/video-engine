"""The project adapter for video.py. Author story and animation in the adjacent files."""

from pathlib import Path

from engine import storyboard

from . import scenes

ROOT = Path(__file__).resolve().parent
TITLE, REFERENCE = storyboard.load(ROOT / "storyboard.json", scenes.SCENES)
COMMENT = "Phim hoạt hình minh họa"


def draw(canvas, seconds):
    scene, progress = storyboard.pose(REFERENCE, seconds)
    scenes.draw(canvas, seconds, scene, progress)
