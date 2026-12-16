"""Project I/O. Scaffolding never copies code or executes a project."""

import importlib
import re
import shutil
from pathlib import Path

from . import contracts

ROOT = Path(__file__).resolve().parents[1]


def check_id(slug):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,63}", slug) or re.fullmatch(
        r"voice|stills|con|prn|aux|nul|com[1-9]|lpt[1-9]", slug
    ):
        raise ValueError(
            "Use a unique lowercase ID starting with a letter, e.g. paper-plane"
        )


def create(slug, brief=None, root=ROOT, *, template="explainer", example=None):
    check_id(slug)
    check_id(example or template)
    source = ROOT / ("examples" if example else "templates") / (example or template)
    dest = root / "projects" / slug
    if dest.exists() or (root / "build" / slug).exists():
        raise ValueError(
            f"Project or output already exists for {slug}. Use --project {slug} or choose a new ID."
        )
    if not source.is_dir() or source.is_symlink():
        raise ValueError(f"Unknown template or example {source.name}")
    if example and brief:
        raise ValueError(
            "Use --brief for a new project or --from-example for a complete example."
        )
    docs = {name: contracts.read(source / f"{name}.json") for name in contracts.STAGES}
    if brief:
        docs["context"]["request"] = brief
    dest.mkdir(parents=True)
    for name, data in docs.items():
        contracts.save(dest / f"{name}.json", data)
    return dest


def locate(slug, example):
    check_id(slug)
    folder = ROOT / ("examples" if example else "projects") / slug
    if not folder.is_dir() or folder.is_symlink():
        raise ValueError(f"Unknown project or example {slug}")
    out = ROOT / "build" / (f"_examples/{slug}" if example else slug)
    return folder, out, out / f"{slug}.mp4"


def legacy(folder):
    # A partial contract project must never fall through to a Python initializer.
    return (folder / "__init__.py").is_file() and not any(
        (folder / f"{name}.json").exists()
        for name in ("context", "production", "story")
    )


def load_classic(folder):
    return importlib.import_module(f"{folder.parent.name}.{folder.name}")


def write_script(project, out):
    script = project.ROOT / "lines.txt"
    if script.is_file() and not hasattr(project, "plan"):
        shutil.copyfile(script, out / "lines.txt")
        return
    lines = [cue["text"] for cue in project.REFERENCE["clips"]]
    (out / "lines.txt").write_text("".join(s + "\n" for s in lines), encoding="utf-8")


def stale_voice(folder, preset=None):
    """Never use an old recording after the line or voice changes."""
    lines = (folder / "lines.txt").read_text(encoding="utf-8-sig").splitlines()
    stale = []
    for i, line in enumerate(lines):
        wav = folder / f"voice/{i:02d}.wav"
        saved = wav.with_suffix(".txt")
        voice = wav.with_suffix(".voice")
        if (
            not wav.is_file()
            or not saved.is_file()
            or saved.read_text(encoding="utf-8") != line
            or (
                preset
                and (not voice.is_file() or voice.read_text(encoding="utf-8") != preset)
            )
        ):
            stale.append(i)
    return stale
