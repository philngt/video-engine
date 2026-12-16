"""The original 20-line contextd story in an illustrated railway station."""

import json
from pathlib import Path

from . import direction, movie

ROOT = Path(__file__).resolve().parent
REFERENCE = json.loads((ROOT / "reference.json").read_text(encoding="utf-8"))
TITLE = "contextd • Chiếc va li của AI"
COMMENT = "Phim minh họa với tình huống giả định. https://github.com/philngt/contextd/blob/main/docs/build-system-model.md"


def draw(canvas, seconds):
    movie.C = canvas
    canvas.clear(movie.col(movie.K))
    direction.draw(seconds)
