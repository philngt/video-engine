"""Create, preview and render animated shorts. Omitting --project selects the railway example."""

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from engine import projects

for var in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[var] = "1"

ENGINE = Path(__file__).resolve().parent / "engine"


def run(output, script, *args):
    subprocess.run([sys.executable, str(script), *args], cwd=output, check=True)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", help="Project ID under projects/")
    cmd = parser.add_subparsers(dest="action", required=True)
    new = cmd.add_parser("new", help="Create an editable short from templates/short")
    new.add_argument("id")
    new.add_argument("--brief", help="Plain text request for the agent to develop")
    preview = cmd.add_parser("preview", help="Draw PNGs at storyboard times in seconds")
    preview.add_argument("times", type=float, nargs="*")
    preview.add_argument("--width", type=int, default=960)
    demo = cmd.add_parser("demo", help="Render a silent excerpt, no models required")
    demo.add_argument("--seconds", type=float)
    build = cmd.add_parser("build", help="Run speech, soundtrack, animation and checks")
    build.add_argument(
        "--reuse-voice",
        action="store_true",
        help="Require existing speech for every line",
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
    verify = cmd.add_parser(
        "verify", help="Validate the last complete MP4 and produce a contact sheet"
    )
    asr = cmd.add_parser("asr", help="Optional Vietnamese transcription and comparison")
    asr.add_argument(
        "--model", default="small", help="Whisper model name or local path"
    )
    for sub in (preview, demo, speech, build, verify, asr):
        sub.add_argument(
            "--project", default=argparse.SUPPRESS, help="Project ID under projects/"
        )
    args = parser.parse_args()
    if args.action == "new" and args.project is not None:
        parser.error("Use new <id> without --project")
    return args


def prepare_audio(args, project, out):
    from engine import timeline

    projects.write_script(project, out)
    reuse = getattr(args, "reuse_voice", False)
    clips = getattr(args, "clips", [])
    if args.project and args.action == "build":
        clips = projects.stale_voice(out)
        if reuse and clips:
            raise ValueError(
                f"Missing or outdated narration at {clips}. Run build without --reuse-voice."
            )
        reuse = not clips
    if not reuse:
        flags = []
        if args.models:
            flags.extend(["--models", str(args.models.expanduser().resolve())])
        if args.offline:
            flags.append("--offline")
        run(out, ENGINE / "speech.py", *flags, *map(str, clips))
    if args.action == "speech":
        if not args.project:
            return
        pending = projects.stale_voice(out)
        if pending:
            print(f"Still missing or outdated: {pending}. Run build to fill them.")
            return
    data = timeline.synchronize(out, project.REFERENCE)
    (out / "times.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Voice timeline: {data['duration']:.3f} seconds", flush=True)
    return data


def main():
    args = arguments()
    if args.action == "new":
        dest = projects.create(args.id, args.brief)
        print(f"Created {dest}\nEdit brief.md, storyboard.json and scenes.py.")
        print(f"Preview: python video.py --project {args.id} preview")
        return
    project, out, film = projects.select(args.project)
    out.mkdir(parents=True, exist_ok=True)
    if args.action == "asr":
        model = Path(args.model).expanduser()
        return run(
            out,
            ENGINE / "asr.py",
            "--model",
            str(model.resolve()) if model.is_dir() else args.model,
        )
    if args.action == "speech":
        prepare_audio(args, project, out)
        return
    from engine import render

    ref = project.REFERENCE
    if args.action == "preview":
        times = args.times or (
            [(cue["start"] + cue["end"]) / 2 for cue in ref["clips"]]
            if args.project
            else [3.7, 24, 31.3, 36.8, 57.4, 82]
        )
        if any(not 0 <= t < ref["duration"] for t in times):
            raise ValueError("Frame time is outside the reference timeline")
        return render.preview(project, out / "stills", times, args.width)
    for exe in ("ffmpeg", "ffprobe"):
        if not shutil.which(exe):
            raise ValueError(f"Install {exe} and make it available on PATH")
    if args.action == "demo":
        seconds = min(6, ref["duration"]) if args.seconds is None else args.seconds
        return render.render(
            project, out / "demo.mp4", ref, args.width, args.jobs, seconds=seconds
        )
    if args.action == "build":
        data = prepare_audio(args, project, out)
        if args.project:
            script = project.ROOT / "soundtrack.py"
            run(out, script if script.is_file() else ENGINE / "soundtrack.py")
        else:
            for script in ("score.py", "foley.py"):
                run(out, project.ROOT / script)
        run(out, ENGINE / "mix.py")
        render.render(project, film, data, args.width, args.jobs, sound=out / "mix.wav")
    run(out, ENGINE / "verify.py", str(film))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, FileNotFoundError) as error:
        sys.exit(str(error))
