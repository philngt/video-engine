"""Set up local rendering and Adam speech dependencies in .venv."""

import os
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    if sys.version_info < (3, 11):  # noqa: UP036 - runs before installing dependencies
        sys.exit("Use Python 3.12 to run bootstrap.py.")
    env = ROOT / ".venv"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.is_file():
        if env.exists() and any(env.iterdir()):
            sys.exit(
                "The existing .venv has no Python executable. Check it before installing."
            )
        venv.create(env, with_pip=True)
    pip = [str(python), "-m", "pip", "install"]
    subprocess.run(
        pip + ["-r", "requirements.txt", "-r", "requirements-voice.txt"],
        cwd=ROOT,
        check=True,
    )
    subprocess.run(pip + ["--no-deps", "vieneu==3.8.7"], cwd=ROOT, check=True)
    subprocess.run(
        [
            str(python),
            "-c",
            "import skia, numpy, scipy, soundfile, onnxruntime, vieneu.v3turbo",
        ],
        cwd=ROOT,
        check=True,
    )
    print(f"Python: {python}", flush=True)
    for executable in ("ffmpeg", "ffprobe"):
        if not shutil.which(executable):
            sys.exit(
                f"Missing {executable} on PATH. Install FFmpeg before rendering. PNG previews are available."
            )
    for option, names in [
        ("-encoders", ("libx264", "aac")),
        ("-filters", ("ebur128",)),
    ]:
        listing = subprocess.check_output(["ffmpeg", "-hide_banner", option], text=True)
        for name in names:
            if not any(row.split()[1:2] == [name] for row in listing.splitlines()):
                sys.exit(f"FFmpeg needs {name} support.")
    print("Ready. Speech models download on first use.")


if __name__ == "__main__":
    main()
