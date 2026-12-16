"""Build the contextd railway short, or inspect it without downloading models."""

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

for var in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[var] = "1"

from engine import render, timeline
from examples import railway as project

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "build"
FILM = OUTPUT / "contextd-Chiec-va-li-cua-AI.mp4"


def run(script, *args):
    subprocess.run([sys.executable, str(script), *args], cwd=OUTPUT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(dest="action", required=True)
    preview = cmd.add_parser("preview", help="Draw PNGs at storyboard times in seconds")
    preview.add_argument(
        "times", type=float, nargs="*", default=[3.7, 24, 31.3, 36.8, 57.4, 82]
    )
    preview.add_argument("--width", type=int, default=960)
    demo = cmd.add_parser("demo", help="Render a silent excerpt, no models required")
    demo.add_argument("--seconds", type=float, default=6)
    build = cmd.add_parser("build", help="Run speech, soundtrack, animation and checks")
    build.add_argument(
        "--reuse-voice", action="store_true", help="Use existing build/voice/*.wav"
    )
    for sub, width in [(demo, 640), (build, 1920)]:
        sub.add_argument("--width", type=int, default=width)
        sub.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1))
    speech = cmd.add_parser("speech", help="Generate the Adam WAVs only")
    speech.add_argument("clips", nargs="*", type=int, help="Zero-based clip indices")
    for sub in (speech, build):
        sub.add_argument("--models", type=Path, help="Local VieNeu model cache")
        sub.add_argument(
            "--offline", action="store_true", help="Require all TTS models in cache"
        )
    cmd.add_parser(
        "verify", help="Validate the last complete MP4 and produce a contact sheet"
    )
    asr = cmd.add_parser("asr", help="Optional Vietnamese transcription and comparison")
    asr.add_argument(
        "--model", default="small", help="Whisper model name or local path"
    )
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True)
    if args.action == "preview":
        if any(not 0 <= t < project.REFERENCE["duration"] for t in args.times):
            parser.error("Frame time is outside the reference timeline")
        return render.preview(project, OUTPUT / "stills", args.times, args.width)
    if args.action == "asr":
        model = Path(args.model).expanduser()
        return run(
            ROOT / "engine/asr.py",
            "--model",
            str(model.resolve()) if model.is_dir() else args.model,
        )
    if args.action != "speech":
        for exe in ("ffmpeg", "ffprobe"):
            if not shutil.which(exe):
                parser.error(f"Install {exe} and make it available on PATH")
    if args.action == "demo":
        return render.render(
            project,
            OUTPUT / "demo.mp4",
            project.REFERENCE,
            args.width,
            args.jobs,
            seconds=args.seconds,
        )
    if args.action != "verify":
        shutil.copyfile(project.ROOT / "lines.txt", OUTPUT / "lines.txt")
        if not getattr(args, "reuse_voice", False):
            flags = []
            if args.models:
                flags.extend(["--models", str(args.models.expanduser().resolve())])
            if args.offline:
                flags.append("--offline")
            run(
                ROOT / "engine/speech.py", *flags, *map(str, getattr(args, "clips", []))
            )
        if args.action == "speech":
            return
        data = timeline.synchronize(OUTPUT, project.REFERENCE)
        (OUTPUT / "times.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        for script in ("score.py", "foley.py"):
            run(project.ROOT / script)
        run(ROOT / "engine/mix.py")
        render.render(
            project, FILM, data, args.width, args.jobs, sound=OUTPUT / "mix.wav"
        )
    run(ROOT / "engine/verify.py", str(FILM))


if __name__ == "__main__":
    main()
