"""Check every video frame and video timestamp, then emit a review sheet."""

import json
import re
import subprocess as sp
import sys
from pathlib import Path

import numpy as np


def verify(path: Path):
    duration = json.loads((path.parent / "times.json").read_text(encoding="utf-8"))[
        "duration"
    ]
    meta = json.loads(
        sp.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)]
        )
    )
    video, audio = meta["streams"]
    if (video["codec_name"], video["avg_frame_rate"], video["pix_fmt"]) != (
        "h264",
        "30/1",
        "yuv420p",
    ):
        raise ValueError("Unexpected video stream format")
    if (audio["codec_name"], audio["channels"], audio["sample_rate"]) != (
        "aac",
        2,
        "48000",
    ):
        raise ValueError("Expected stereo AAC at 48 kHz")
    if any(
        abs(float(stream["duration"]) - duration) > 1 / 30 for stream in (video, audio)
    ):
        raise ValueError("Duration differs from the narration timeline")
    count = round(duration * 30)
    pts = sp.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "packet=pts_time",
            "-of",
            "csv=p=0",
            str(path),
        ]
    )
    times = np.sort(np.fromstring(pts.decode(), sep="\n"))
    if len(times) != count or np.max(abs(times - np.arange(count) / 30)) > 0.0001:
        raise ValueError("Unexpected video frame count or presentation timestamps")
    raw = sp.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-threads",
            "4",
            "-i",
            str(path),
            "-an",
            "-vf",
            "scale=144:82,format=gray",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    frames = np.frombuffer(raw, np.uint8).reshape(-1, 82, 144)
    if len(frames) != count or np.any(frames[:-24].mean(axis=(1, 2)) < 24):
        raise ValueError("Unexpectedly dark or missing video frames")
    meter = sp.run(
        [
            "ffmpeg",
            "-nostdin",
            "-nostats",
            "-hide_banner",
            "-i",
            str(path),
            "-vn",
            "-af",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stderr.split("Summary:")[-1]
    match = re.search(r"Peak:\s*([-\d.]+) dBFS", meter)
    if not match or float(match[1]) >= 0:
        raise ValueError("Missing EBU R128 report or audio clipping")
    sp.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-threads",
            "4",
            "-i",
            str(path),
            "-an",
            "-vf",
            f"fps={42 / duration:.8f},scale=302:170,tile=6x7:padding=2:color=0x162b3b",
            "-frames:v",
            "1",
            "-q:v",
            "2",
            str(path.parent / "contact-sheet.jpg"),
        ],
        check=True,
    )
    print(meter)
    print(
        f"Verified {len(frames)} frames and {duration:.3f}s of stereo audio in {path}"
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
