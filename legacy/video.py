"""Prepare a project from validated contracts and render it with Skia and VieNeu."""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from engine import contracts, projects

for var in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[var] = "1"

ENGINE = Path(__file__).resolve().parent / "engine"


def run(output, script, *args):
    subprocess.run([sys.executable, str(script), *args], cwd=output, check=True)


def selector(parser):
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--project", default=argparse.SUPPRESS, help="ID under projects/"
    )
    group.add_argument(
        "--example", default=argparse.SUPPRESS, help="ID under examples/"
    )


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    selector(parser)
    cmd = parser.add_subparsers(dest="action", required=True)
    new = cmd.add_parser("new", help="Start with data only")
    new.add_argument("id")
    new.add_argument("--brief", help="Save the request in context.json")
    source = new.add_mutually_exclusive_group()
    source.add_argument("--template", default="explainer", help="Data template ID")
    source.add_argument(
        "--from-example", help="Copy the four contracts of a completed example"
    )
    validate = cmd.add_parser(
        "validate", help="Validate inputs without running project code"
    )
    validate.add_argument("--through", choices=contracts.STAGES, default="storyboard")
    plan = cmd.add_parser(
        "plan", help="Resolve reusable layers, required code and timing"
    )
    scaffold = cmd.add_parser(
        "scaffold", help="Create only the missing extension stubs in a valid plan"
    )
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
    for sub, width in [(demo, 640), (build, None)]:
        sub.add_argument("--width", type=int, default=width)
        sub.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1))
    speech = cmd.add_parser("speech", help="Record narration and measure the timeline")
    speech.add_argument("clips", nargs="*", type=int, help="Zero-based clip indices")
    for sub in (speech, build):
        sub.add_argument("--models", type=Path, help="Local VieNeu model cache")
        sub.add_argument(
            "--offline", action="store_true", help="Require a local model cache"
        )
    verify = cmd.add_parser(
        "verify", help="Check the last MP4 and produce a contact sheet"
    )
    asr = cmd.add_parser("asr", help="Optional Vietnamese transcription and comparison")
    asr.add_argument(
        "--model", default="small", help="Whisper model name or local path"
    )
    for sub in (validate, plan, scaffold, preview, demo, speech, build, verify, asr):
        selector(sub)
    args = parser.parse_args()
    args.project = getattr(args, "project", None)
    args.example = getattr(args, "example", None)
    if args.action == "new":
        if args.project is not None or args.example is not None:
            parser.error("Use new <id> without --project or --example")
    elif (args.project is None) == (args.example is None):
        parser.error("Select --project <id> or --example <id> explicitly")
    if args.action == "scaffold" and args.example:
        parser.error("Use scaffold with a project instead of an example")
    return args


def prepare_audio(args, project, out, profile):
    from engine import timeline

    projects.write_script(project, out)
    preset = profile.get("voice")
    reuse = getattr(args, "reuse_voice", False)
    clips = getattr(args, "clips", [])
    if args.action == "build" and (profile or args.project):
        clips = projects.stale_voice(out, preset)
        if reuse and clips:
            raise ValueError(
                f"Missing or outdated narration at {clips}. Run build without --reuse-voice."
            )
        reuse = not clips
    if not reuse:
        flags = []
        if preset:
            flags.extend(["--voice", preset])
        if args.models:
            flags.extend(["--models", str(args.models.expanduser().resolve())])
        if args.offline:
            flags.append("--offline")
        run(out, ENGINE / "speech.py", *flags, *map(str, clips))
    if args.action == "speech":
        pending = projects.stale_voice(out, preset)
        if pending:
            print(f"Still missing or outdated: {pending}. Run build to fill them.")
            return
    data = timeline.synchronize(out, project.REFERENCE)
    if profile:
        data["soundtrack"] = profile["soundtrack"]
        target = project.plan["context"]["target_seconds"]
        print(
            f"Target: {target:g}s. Difference after speech: {data['duration'] - target:+.3f}s."
        )
    contracts.save(out / "times.json", data)
    print(f"Voice timeline: {data['duration']:.3f} seconds", flush=True)
    return data


def soundtrack(project, out, data):
    mode = data.get("soundtrack")
    if mode == "custom":
        from engine.composition import extension

        write = extension(project.ROOT / "extensions/soundtrack.py")["write"]
        with tempfile.TemporaryDirectory(dir=out) as temporary:
            tracks = Path(temporary)
            write(tracks, data)
            names = ("music.wav", "foley.wav")
            if not all((tracks / filename).is_file() for filename in names):
                raise ValueError("Custom soundtrack must write music.wav and foley.wav")
            for name in names:
                (tracks / name).replace(out / name)
    elif mode == "generated":
        run(out, ENGINE / "soundtrack.py")
    elif mode is None:
        # Original Python packages may have supplied their own audio scripts.
        if (project.ROOT / "score.py").is_file():
            for script in ("score.py", "foley.py"):
                run(out, project.ROOT / script)
        else:
            script = project.ROOT / "soundtrack.py"
            run(out, script if script.is_file() else ENGINE / "soundtrack.py")
    run(out, ENGINE / "mix.py")


def compile_project(args, folder, out):
    if args.action == "validate":
        docs = contracts.validate(folder, args.through)
        print("Validated:", ", ".join(docs))
        return
    if projects.legacy(folder):
        if args.action in ("plan", "scaffold"):
            raise ValueError("Planning requires a contract project. Use new <id>.")
        return projects.load_classic(folder)
    compiled = (
        contracts.scaffold(folder)
        if args.action == "scaffold"
        else contracts.plan(folder)
    )
    out.mkdir(parents=True, exist_ok=True)
    contracts.save(out / "plan.json", compiled)
    if args.action in ("plan", "scaffold"):
        print(out / "plan.json")
        print("Reuse:", ", ".join(compiled["reuse"]) or "none")
        print(
            f"Estimated duration: {compiled['reference']['duration']:.2f}s. Delta: {compiled['estimated_delta_seconds']:+.2f}s."
        )
        if not compiled["extensions"]:
            print("No project code needed.")
        for item in compiled["extensions"]:
            print(f"{item['status']} {item['file']} — {item['purpose']}")
        return
    if args.action in ("preview", "demo", "build"):
        contracts.require_ready(compiled, audio=args.action == "build")
    from engine.composition import Film

    return Film(folder, compiled)


def main():
    args = arguments()
    if args.action == "new":
        dest = projects.create(
            args.id, args.brief, template=args.template, example=args.from_example
        )
        print(f"Created {dest}\nStart with context.json and production.json.")
        print(
            f"Check: python video.py --project {args.id} validate --through production"
        )
        return
    folder, out, film = projects.locate(
        args.project or args.example, args.example is not None
    )
    if args.action == "asr":
        model = Path(args.model).expanduser()
        return run(
            out,
            ENGINE / "asr.py",
            "--model",
            str(model.resolve()) if model.is_dir() else args.model,
        )
    if args.action == "verify":
        return run(out, ENGINE / "verify.py", str(film))
    project = compile_project(args, folder, out)
    if project is None:
        return
    out.mkdir(parents=True, exist_ok=True)
    profile = getattr(project, "plan", {}).get("production", {})
    if args.action == "speech":
        prepare_audio(args, project, out, profile)
        return
    from engine import render

    ref = project.REFERENCE
    if args.action == "preview":
        times = args.times or [(cue["start"] + cue["end"]) / 2 for cue in ref["clips"]]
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
    width = args.width if args.width is not None else int(profile.get("width", 1920))
    if width < 160 or width % 32 or args.jobs < 1:
        raise ValueError("Use width >= 160 divisible by 32, and at least one job")
    data = prepare_audio(args, project, out, profile)
    soundtrack(project, out, data)
    render.render(project, film, data, width, args.jobs, sound=out / "mix.wav")
    run(out, ENGINE / "verify.py", str(film))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, FileNotFoundError) as error:
        sys.exit(str(error))
