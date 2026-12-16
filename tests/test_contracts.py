"""Validate data and planning separately from authoring and running rendering code."""

import tempfile
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from engine import contracts, projects, render, stage
from engine.composition import Film, sample
from video import soundtrack


class ContractTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.folder = projects.create("test", root=self.root, example="sorting")

    def edit(self, stage_name, change):
        path = self.folder / (stage_name + ".json")
        data = contracts.read(path)
        change(data)
        contracts.save(path, data)

    def test_schema_and_runtime_agree(self):
        for name in contracts.STAGES:
            Draft202012Validator.check_schema(contracts.validator(name).schema)
        schema = contracts.validator("storyboard").schema
        self.assertEqual(
            set(schema["$defs"]["layer"]["then"]["properties"]["kind"]["enum"]),
            set(stage.ART),
        )

    def test_draft_cannot_create_code_or_render(self):
        folder = projects.create("draft", "Kể một câu chuyện.", self.root)
        with self.assertRaisesRegex(ValueError, "context.json.audience"):
            contracts.scaffold(folder)
        self.assertFalse(list(folder.rglob("*.py")))
        self.assertFalse((self.root / "build").exists())

    def test_stage_checks_do_not_read_future_data(self):
        (self.folder / "storyboard.json").write_text("{", encoding="utf-8")
        self.assertIn("story", contracts.validate(self.folder, "story"))
        with self.assertRaisesRegex(ValueError, "storyboard.json"):
            contracts.plan(self.folder)

    def test_duplicate_bad_version_typo_and_nonfinite(self):
        path = self.folder / "context.json"
        original = path.read_bytes()
        for text in [
            '{"version":1,"version":1}',
            '{"request":1e400}',
            '{"number":NaN}',
            '{"version":2}',
        ]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                path.write_text(text, encoding="utf-8")
                contracts.validate(self.folder, "context")
        path.write_bytes(original)
        self.edit("production", lambda d: d.update(voices="Adam"))
        with self.assertRaisesRegex(ValueError, "voices"):
            contracts.validate(self.folder)

    def test_evidence_and_reference_integrity(self):
        self.edit("story", lambda d: d["beats"][0].update(evidence=["source"]))
        with self.assertRaisesRegex(ValueError, "unknown source"):
            contracts.validate(self.folder, "story")
        entry = {
            "id": "source",
            "ref": "notes.md",
            "summary": "Thông tin người dùng gửi.",
        }
        self.edit("context", lambda d: d.update(sources=[entry]))
        p = contracts.plan(self.folder)
        self.assertEqual(p["reference"]["clips"][0]["evidence"], ["source"])
        self.edit("context", lambda d: d["sources"].append(entry))
        with self.assertRaisesRegex(ValueError, "duplicate ID"):
            contracts.plan(self.folder)

    def test_shot_order(self):
        self.edit("storyboard", lambda d: d["shots"].reverse())
        with self.assertRaisesRegex(ValueError, "order"):
            contracts.scaffold(self.folder)

    def test_invalid_tracks_and_builtin_names(self):
        self.edit(
            "storyboard",
            lambda d: d["shots"][0]["layers"][0].update(
                keys=[{"at": 0.1, "x": 1, "y": 2}] * 2
            ),
        )
        with self.assertRaisesRegex(ValueError, "increase"):
            contracts.plan(self.folder)
        for kind in ["unregistered", "custom:../escape"]:
            self.edit(
                "storyboard",
                lambda d, k=kind: d["shots"][0]["layers"][0].update(kind=k),
            )
            with self.assertRaisesRegex(ValueError, "kind"):
                contracts.plan(self.folder)

    def test_no_code_project_never_imports_neighbor_python(self):
        for name in ["__init__.py", "scenes.py", "soundtrack.py"]:
            (self.folder / name).write_text(
                'raise AssertionError("unexpected import")', encoding="utf-8"
            )
        self.assertFalse(projects.legacy(self.folder))
        plan = contracts.scaffold(self.folder)
        self.assertEqual(plan["extensions"], [])
        self.assertFalse((self.folder / "extensions").exists())
        self.assertEqual(plan, contracts.plan(self.folder))
        image, canvas = render.surface(320)
        project = Film(self.folder, plan)
        project.draw(canvas, 0.1)
        start = image.makeImageSnapshot().tobytes()
        project.draw(canvas, 1.8)
        self.assertNotEqual(start, image.makeImageSnapshot().tobytes())
        project.draw(canvas, 0.1)
        self.assertEqual(start, image.makeImageSnapshot().tobytes())

    def test_only_required_extensions_created_after_validation(self):
        def custom(doc):
            doc["shots"][0]["layers"][0]["kind"] = "custom:parcel"

        self.edit("storyboard", custom)
        with self.assertRaisesRegex(ValueError, "missing"):
            contracts.scaffold(self.folder)
        self.assertFalse((self.folder / "extensions").exists())
        self.edit(
            "storyboard",
            lambda d: d.update(extensions={"parcel": "Vẽ kiện hàng đã bị móp."}),
        )
        self.assertEqual(
            contracts.plan(self.folder)["extensions"][0]["status"], "missing"
        )
        self.assertFalse((self.folder / "extensions").exists())
        compiled = contracts.scaffold(self.folder)
        with self.assertRaisesRegex(ValueError, "parcel.py"):
            contracts.require_ready(compiled)
        path = self.folder / "extensions/parcel.py"
        self.assertEqual(list(self.folder.rglob("*.py")), [path])
        code = (
            "def draw(canvas, seconds, progress, params):\n    canvas.translate(5, 2)\n"
        )
        path.write_text(code, encoding="utf-8")
        compiled = contracts.scaffold(self.folder)
        contracts.require_ready(compiled)
        self.assertEqual(path.read_text(encoding="utf-8"), code)
        _image, canvas = render.surface(320)
        Film(self.folder, compiled).draw(canvas, 1)
        self.assertEqual(canvas.getSaveCount(), 1)

    def test_audio_extension_only_blocks_build(self):
        self.edit("production", lambda d: d.update(soundtrack="custom"))
        p = contracts.scaffold(self.folder)
        self.assertEqual(p["extensions"][0]["file"], "extensions/soundtrack.py")
        contracts.require_ready(p)
        with self.assertRaisesRegex(ValueError, "soundtrack.py"):
            contracts.require_ready(p, audio=True)

    def test_voice_change_requires_new_take(self):
        for path, value in {
            "lines.txt": "X",
            "voice/00.txt": "X",
            "voice/00.voice": "Adam",
            "voice/00.wav": "recorded",
        }.items():
            f = self.root / path
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(value, encoding="utf-8")
        self.assertEqual(projects.stale_voice(self.root, "Adam"), [])
        self.assertEqual(projects.stale_voice(self.root, "Thiện Minh"), [0])
        self.edit("production", lambda d: d.update(voice="Thiện Minh"))
        self.assertEqual(
            contracts.plan(self.folder)["production"]["voice"], "Thiện Minh"
        )

    def test_interpolation_holds_endpoints(self):
        track = [{"at": 0.2, "x": 0, "y": 0}, {"at": 0.8, "x": 10, "y": 10, "scale": 2}]
        self.assertEqual(sample(track, 0)["x"], 0)
        self.assertAlmostEqual(sample(track, 0.5)["scale"], 1.5)
        self.assertEqual(sample(track, 1)["y"], 10)

    def test_placeholder_code_and_incomplete_music(self):
        self.edit("production", lambda d: d.update(soundtrack="custom"))
        contracts.scaffold(self.folder)
        path = self.folder / "extensions/soundtrack.py"
        for body in ["pass", "...", "return None", "raise NotImplementedError"]:
            with (
                self.subTest(body=body),
                self.assertRaisesRegex(ValueError, "soundtrack"),
            ):
                path.write_text(
                    "def write(folder, timeline): " + body, encoding="utf-8"
                )
                contracts.require_ready(contracts.plan(self.folder), audio=True)
        path.write_text(
            "def write(folder, timeline): (folder/'music.wav').touch()",
            encoding="utf-8",
        )
        out = self.root / "build"
        out.mkdir()
        for name in ("music.wav", "foley.wav"):
            (out / name).write_bytes(b"previous audio")
        with self.assertRaisesRegex(ValueError, "foley.wav"):
            soundtrack(
                Film(self.folder, contracts.plan(self.folder)),
                out,
                {"soundtrack": "custom"},
            )
        self.assertEqual((out / "music.wav").read_bytes(), b"previous audio")

    def test_validate_rejects_conflicting_extensions(self):
        self.edit("production", lambda d: d.update(soundtrack="custom"))

        def conflicting(doc):
            doc["extensions"] = {"soundtrack": "A visual layer"}
            doc["shots"][0]["layers"][0]["kind"] = "custom:soundtrack"

        self.edit("storyboard", conflicting)
        with self.assertRaisesRegex(ValueError, "soundtrack"):
            contracts.validate(self.folder)

    def test_alternate_template_contains_only_contracts(self):
        dest = projects.create("steps", root=self.root, template="walkthrough")
        self.assertEqual(
            {x.name for x in dest.iterdir()},
            {f"{key}.json" for key in contracts.STAGES},
        )
        self.assertFalse(contracts.read(dest / "story.json")["beats"])
        self.assertFalse(contracts.read(dest / "storyboard.json")["shots"])
        with self.assertRaises(ValueError):
            projects.create("bogus", root=self.root, template="../explainer")
