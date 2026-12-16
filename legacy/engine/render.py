"""Parallel Skia to H.264 renderer, with an isolated working directory per run."""

import importlib
import multiprocessing as mp
import subprocess
import tempfile
from pathlib import Path
from types import ModuleType

import numpy as np
import skia as sk

from .timeline import FPS, anchors

SEGMENT = 72


def chunks(frame_count):
    return [(i, min(i + SEGMENT, frame_count)) for i in range(0, frame_count, SEGMENT)]


def surface(width):
    if width < 160 or width % 32:
        raise ValueError("Use a 16:9 width divisible by 32, e.g. 640, 1280 or 1920")
    image = sk.Surface(width, width * 9 // 16)
    canvas = image.getCanvas()
    canvas.scale(width / 1600, width / 1600)
    return image, canvas


def preview(project, directory, times, width):
    image, canvas = surface(width)
    directory.mkdir(exist_ok=True, parents=True)
    for timestamp in times:
        project.draw(canvas, timestamp)
        path = directory / f"{timestamp:07.3f}.png"
        image.makeImageSnapshot().save(str(path), sk.kPNG)
        print(path)


def encode(args):
    project, work, width, index, first, stop, runtime, story = args
    if isinstance(project, str):
        project = importlib.import_module(project)
    image, canvas = surface(width)
    out = work / f"{index:04d}.mp4"
    command = [
        "ffmpeg",
        "-nostdin",
        "-loglevel",
        "error",
        "-y",
        "-threads",
        "1",
        "-filter_threads",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgra",
        "-s",
        f"{width}x{width * 9 // 16}",
        "-framerate",
        str(FPS),
        "-i",
        "-",
        "-vf",
        "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-tune",
        "animation",
        "-crf",
        "17",
        "-threads",
        "1",
        "-profile:v",
        "high",
        "-pix_fmt",
        "yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-g",
        "90",
        "-bf",
        "3",
        "-an",
        str(out),
    ]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for timestamp in np.interp(np.arange(first, stop) / FPS, runtime, story):
            project.draw(canvas, float(timestamp))
            encoder.stdin.write(image.makeImageSnapshot().tobytes())
    if encoder.returncode:
        raise subprocess.CalledProcessError(encoder.returncode, command)
    print(f"Rendered {first}..{stop - 1}", flush=True)


def render(project, dest: Path, timeline, width, jobs, sound=None, seconds=None):
    runtime = anchors(timeline)
    story = anchors(project.REFERENCE)
    if len(story) != len(runtime):
        raise ValueError("Narration and storyboard cue counts differ")
    if jobs < 1:
        raise ValueError("jobs must be positive")
    if seconds is None:
        seconds = timeline["duration"]
    if not 0 < seconds <= timeline["duration"] or round(seconds * FPS) < 1:
        raise ValueError("Duration is outside the timeline")
    parts = chunks(round(seconds * FPS))
    dest.parent.mkdir(exist_ok=True, parents=True)
    # Never reuse an old segment after source, width or animation timings change.
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        work = Path(tmp).resolve()
        # Classic Python films use an import name. Contract films use the validated data.
        source = project.__name__ if isinstance(project, ModuleType) else project
        tasks = [
            (source, work, width, j, a, b, runtime, story)
            for j, (a, b) in enumerate(parts)
        ]
        with mp.get_context("spawn").Pool(min(len(parts), jobs)) as pool:
            pool.map(encode, tasks, chunksize=1)
        manifest = work / "list.txt"
        manifest.write_text(
            "".join(
                f"file '{j:04d}.mp4'\nduration {(b - a) / FPS:.9f}\n"
                for j, (a, b) in enumerate(parts)
            ),
            encoding="ascii",
        )
        command = [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "1",
            "-i",
            str(manifest),
        ]
        if sound:
            command += [
                "-i",
                str(sound),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:a",
                "aac",
                "-ar",
                "48000",
                "-b:a",
                "192k",
                "-metadata:s:a:0",
                "language=vie",
            ]
        command += [
            "-c:v",
            "copy",
            "-movflags",
            "+faststart",
            "-metadata",
            f"title={project.TITLE}",
            "-metadata",
            f"comment={project.COMMENT}",
            str(work / "movie.mp4"),
        ]
        subprocess.run(command, check=True)
        (work / "movie.mp4").replace(dest)
    print(dest)
