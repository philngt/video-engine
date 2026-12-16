"""Small offline checks, including a real render across a segment boundary."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from engine import render, timeline
from engine.asr import compare
from engine.speech import prepare
from examples import railway


class ProductionTests(unittest.TestCase):
    def test_script_and_reference(self):
        lines = (railway.ROOT / "lines.txt").read_text(encoding="utf-8").splitlines()
        self.assertEqual(lines, [clip["text"] for clip in railway.REFERENCE["clips"]])
        self.assertEqual(timeline.anchors(railway.REFERENCE)[-1], 84.4)
        self.assertEqual(len(railway.direction.acts), len(railway.direction.cuts) + 1)

    def test_parallel_chunks_cover_every_frame(self):
        parts = render.chunks(2532)
        self.assertEqual(parts[-1], (2520, 2532))
        self.assertEqual([x for a, b in parts for x in range(a, b)], list(range(2532)))

    def test_scene_changes(self):
        image, canvas = render.surface(320)
        for t in [0, *railway.direction.cuts, 82]:
            with self.subTest(t=t):
                railway.draw(canvas, t)
                self.assertGreater(
                    np.asarray(image.makeImageSnapshot())[:, :, :3].std(), 10
                )

    def test_short_real_mp4(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "demo.mp4"
            render.render(railway, out, railway.REFERENCE, 320, 2, seconds=2.5)
            data = json.loads(
                subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-count_frames",
                        "-show_streams",
                        "-of",
                        "json",
                        str(out),
                    ]
                )
            )
            self.assertEqual(int(data["streams"][0]["nb_read_frames"]), 75)
            self.assertEqual(data["streams"][0]["avg_frame_rate"], "30/1")

    def test_synced_timing_preserves_breaks(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            (p / "lines.txt").write_text("one\ntwo\n", encoding="utf-8")
            (p / "voice").mkdir()
            for n in range(2):
                sf.write(p / f"voice/{n:02d}.wav", np.full(24000, 0.1), 48000)
            source = {
                "duration": 4,
                "clips": [{"start": 0.5, "end": 1.5}, {"start": 2, "end": 3}],
            }
            data = timeline.synchronize(p, source)
            self.assertEqual(timeline.anchors(data), [0, 0.5, 1, 1.5, 2, 3])

    def test_bad_cues_and_silent_audio(self):
        with self.assertRaises(ValueError):
            timeline.anchors({"duration": 1, "clips": [{"start": 0.5, "end": 0.1}]})
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "silent.wav"
            sf.write(wav, np.zeros(4800), 48000)
            with self.assertRaises(ValueError):
                timeline.measure(wav)

    def test_missing_cache_fails_offline(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(FileNotFoundError):
            prepare(Path(tmp), offline=True)

    def test_comparison_ignores_case_and_punctuation(self):
        self.assertEqual(compare("Context D, va li!", "contextd vali"), [])
        self.assertTrue(compare("quy tắc", "trợ lý"))
