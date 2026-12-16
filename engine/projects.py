"""Create isolated short projects and keep speech edits consistent across runs."""

import importlib
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "templates/short"


def check_id(slug):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,63}", slug) or re.fullmatch(
        r"voice|stills|con|prn|aux|nul|com[1-9]|lpt[1-9]", slug
    ):
        raise ValueError(
            "Use a unique lowercase project ID, e.g. paper-plane (1–64 letters, digits, - or _, starting with a letter)"
        )


def create(slug, brief=None, root=ROOT):
    check_id(slug)
    dest = root / "projects" / slug
    if dest.exists() or (root / "build" / slug).exists():
        raise ValueError(
            f"Project or output already exists for {slug}. Use --project {slug} or choose a new ID."
        )
    shutil.copytree(
        TEMPLATE, dest, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
    )
    if brief:
        path = dest / "brief.md"
        path.write_text(
            path.read_text(encoding="utf-8").replace(
                "# Ý tưởng", "# Ý tưởng\n\n" + brief, 1
            ),
            encoding="utf-8",
        )
    return dest


def select(slug):
    out = ROOT / "build"
    if slug is None:
        return (
            importlib.import_module("examples.railway"),
            out,
            out / "contextd-Chiec-va-li-cua-AI.mp4",
        )
    check_id(slug)
    if not (ROOT / "projects" / slug / "__init__.py").is_file():
        raise ValueError(
            f"Unknown project {slug}. Create it with: python video.py new {slug}"
        )
    out = out / slug
    return importlib.import_module(f"projects.{slug}"), out, out / f"{slug}.mp4"


def write_script(project, out):
    script = project.ROOT / "lines.txt"
    if (project.ROOT / "storyboard.json").is_file():
        lines = [cue["text"] for cue in project.REFERENCE["clips"]]
        (out / "lines.txt").write_text(
            "".join(s + "\n" for s in lines), encoding="utf-8"
        )
    else:
        shutil.copyfile(script, out / "lines.txt")


def stale_voice(folder):
    """A partial speech run must not accidentally approve other, outdated lines."""
    lines = (folder / "lines.txt").read_text(encoding="utf-8-sig").splitlines()
    stale = []
    for i, line in enumerate(lines):
        wav = folder / f"voice/{i:02d}.wav"
        saved = wav.with_suffix(".txt")
        if (
            not wav.is_file()
            or not saved.is_file()
            or saved.read_text(encoding="utf-8") != line
        ):
            stale.append(i)
    return stale
