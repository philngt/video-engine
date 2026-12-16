"""Checks for agent-created projects. No network or voice model needed."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from engine import projects, render, storyboard, timeline
from examples import paper_plane as short


class ProjectTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_unique_project_and_brief(self):
        request = "Làm phim về một quầy bánh."
        dest = projects.create("banh-mi", request, self.root)
        self.assertEqual(
            json.loads((dest / "context.json").read_text(encoding="utf-8"))["request"],
            request,
        )
        self.assertEqual(
            {f.name for f in dest.iterdir()},
            {"context.json", "story.json", "production.json", "storyboard.json"},
        )
        with self.assertRaises(ValueError):
            projects.create("banh-mi", "Overwrite", self.root)
        self.assertEqual(
            json.loads((dest / "context.json").read_text(encoding="utf-8"))["request"],
            request,
        )
        (self.root / "build/older").mkdir(parents=True)
        for slug in [
            "",
            "../../out",
            "a/b",
            "voice",
            "stills",
            "older",
            "nul",
            "42",
            "a.b",
        ]:
            with self.subTest(slug=slug), self.assertRaises(ValueError):
                projects.create(slug, root=self.root)

    def test_invalid_storyboards(self):
        data = json.loads((short.ROOT / "storyboard.json").read_text(encoding="utf-8"))
        doc = self.root / "storyboard.json"
        sample = data["shots"][0]
        for change in [
            {"seconds": 0},
            {"pause": 0},
            {"line": "a\nb"},
            {"visual": ""},
            {"scene": "missing"},
            {"sound": "bang"},
            {"at": 2},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                doc.write_text(
                    json.dumps(dict(data, shots=[sample | change])), encoding="utf-8"
                )
                storyboard.load(doc, short.scenes.SCENES)

    def test_poses_and_preview_motion(self):
        ref = short.REFERENCE
        first, second = ref["clips"][:2]
        self.assertEqual(storyboard.pose(ref, 0), (first["scene"], 0))
        self.assertEqual(storyboard.pose(ref, first["end"]), (first["scene"], 1))
        self.assertEqual(storyboard.pose(ref, second["start"]), (second["scene"], 0))
        image, canvas = render.surface(320)
        for clip in ref["clips"]:
            short.draw(canvas, clip["start"])
            a = image.makeImageSnapshot().tobytes()
            short.draw(canvas, clip["end"])
            self.assertNotEqual(a, image.makeImageSnapshot().tobytes())

    def test_reuse_tracks_each_line(self):
        path = self.root / "lines.txt"
        path.write_text("one\ntwo\n", encoding="utf-8")
        folder = self.root / "voice"
        folder.mkdir()
        for i, line in enumerate(["one", "two"]):
            (folder / f"{i:02d}.wav").touch()
            (folder / f"{i:02d}.txt").write_text(line, encoding="utf-8")
        self.assertEqual(projects.stale_voice(self.root), [])
        path.write_text("one\nnew\nthree\n", encoding="utf-8")
        self.assertEqual(projects.stale_voice(self.root), [1, 2])

    def test_isolated_cli_build_one_shot(self):
        # Exercise a clean repo layout, a hyphenated ID, and spawned worker imports.
        root = self.root
        for name in (
            "engine",
            "projects",
            "examples",
            "templates",
            "assets",
            "contracts",
        ):
            dest = root / name
            if name == "projects":
                dest.mkdir()
                shutil.copyfile(
                    projects.ROOT / name / "__init__.py", dest / "__init__.py"
                )
            else:
                shutil.copytree(
                    projects.ROOT / name,
                    dest,
                    ignore=shutil.ignore_patterns("__pycache__"),
                )
        shutil.copyfile(projects.ROOT / "video.py", root / "video.py")
        cli = [sys.executable, "video.py"]
        subprocess.run(
            [*cli, "new", "test-film", "--from-example", "sorting"],
            cwd=root,
            check=True,
        )
        doc = root / "projects/test-film/storyboard.json"
        data = json.loads(doc.read_text(encoding="utf-8"))
        shot = data["shots"][0]
        shot["pause"] = 0.25
        story = doc.with_name("story.json")
        narrative = json.loads(story.read_text(encoding="utf-8"))
        beat = narrative["beats"][0]
        narrative["beats"] = [beat]
        story.write_text(json.dumps(narrative), encoding="utf-8")
        doc.write_text(json.dumps(dict(data, shots=[shot])), encoding="utf-8")
        out = root / "build/test-film"
        voice = out / "voice"
        voice.mkdir(parents=True)
        (voice / "00.txt").write_text(beat["line"], encoding="utf-8")
        (voice / "00.voice").write_text("Adam", encoding="utf-8")
        sf.write(
            voice / "00.wav",
            0.1 * np.sin(2 * np.pi * 220 * np.arange(24000) / timeline.RATE),
            timeline.RATE,
        )
        subprocess.run(
            [
                *cli,
                "--project",
                "test-film",
                "build",
                "--reuse-voice",
                "--width",
                "320",
            ],
            cwd=root,
            check=True,
        )
        runtime = json.loads((out / "times.json").read_text(encoding="utf-8"))
        self.assertEqual(runtime["clips"][0]["sound"], shot["sound"])
        self.assertAlmostEqual(runtime["duration"], 1.1)
        for name in ["test-film.mp4", "mix.wav", "contact-sheet.jpg"]:
            self.assertGreater((out / name).stat().st_size, 0)
        self.assertFalse((root / "build/lines.txt").exists())
        self.assertFalse(list(doc.parent.rglob("*.py")))
        self.assertEqual(
            json.loads((out / "plan.json").read_text(encoding="utf-8"))["extensions"],
            [],
        )
        beat["line"] = "Câu mới."
        story.write_text(json.dumps(narrative), encoding="utf-8")
        bad = subprocess.run(
            [*cli, "build", "--project", "test-film", "--reuse-voice"],
            cwd=root,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn("outdated narration", bad.stderr)
