"""Exercise release installation without network access or real weights."""

import hashlib
import io
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "plugins/video-engine/skills/make-video/scripts"
sys.path.insert(0, str(SCRIPTS))
import setup_vieneu_rust as setup
import vieneu_tts as tts


def release(platform):
    buffer = io.BytesIO()
    files = {"assets/voices_v3_turbo.json": b"voices", "LICENSE": b"license", "../unexpected": b"ignore"}
    if platform.startswith("vieneu-windows-"):
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("vieneu.exe", b"binary")
            for name, data in files.items():
                archive.writestr(name, data)
    else:
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            for name, data in {"vieneu": b"binary", **files}.items():
                member = tarfile.TarInfo(f"{platform}/{name}")
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
    return buffer.getvalue()


class RustInstaller(unittest.TestCase):
    def test_platforms_and_allowlisted_files(self):
        self.assertEqual(set(setup.ARCHIVES), set(tts.RUST_BINARIES))
        for platform in setup.ARCHIVES:
            with self.subTest(platform=platform), tempfile.TemporaryDirectory() as tmp:
                home = Path(tmp) / "home"
                home.mkdir()
                win = platform.startswith("vieneu-windows-")
                archive = Path(tmp) / ("test.zip" if win else "test.tar.gz")
                archive.write_bytes(release(platform))
                setup.unpack(archive, platform, home)
                binary = home / ("vieneu.exe" if win else "vieneu")
                self.assertEqual(binary.read_bytes(), b"binary")
                self.assertEqual((home / "models/voices_v3_turbo.json").read_bytes(), b"voices")
                self.assertEqual((home / "LICENSE").read_bytes(), b"license")
                self.assertFalse((home / "unexpected").exists())
                self.assertFalse((Path(tmp) / "unexpected").exists())

    def test_verify_before_publish_and_reuse(self):
        platform = "vieneu-linux-x86_64"
        payload = release(platform)
        data = {f"{setup.RELEASE}/{platform}.tar.gz": payload, "model": b"weights"}
        model = {"models/weights": ("model", hashlib.sha256(b"weights").hexdigest())}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(setup, "rust_platform", return_value=platform),
            patch.dict(setup.ARCHIVES, {platform: hashlib.sha256(payload).hexdigest()}),
            patch.object(setup, "RUST_MODELS", model),
            patch.object(tts, "urlopen", side_effect=lambda url, timeout: io.BytesIO(data[url])) as download,
            patch.object(setup, "verify_rust") as verify,
            patch.object(setup, "rust_takes") as smoke,
        ):
            root = Path(tmp)
            target = root / setup.RUST_DIR
            data["model"] = b"corrupt"
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                setup.install(root)
            self.assertEqual(list(root.iterdir()), [])
            smoke.assert_not_called()

            data["model"] = b"weights"
            smoke.side_effect = RuntimeError("incompatible CPU")
            with self.assertRaisesRegex(RuntimeError, "incompatible CPU"):
                setup.install(root)
            self.assertEqual(list(root.iterdir()), [])
            smoke.side_effect = None
            self.assertEqual(setup.install(root), target)
            self.assertEqual((target / "models/weights").read_bytes(), b"weights")
            download.reset_mock()
            smoke.reset_mock()
            self.assertEqual(setup.install(root), target)
            verify.assert_called_with(target)
            download.assert_not_called()
            smoke.assert_not_called()

    def test_unrecognized_existing_directory_is_untouched(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, "fetch") as fetch:
            root = Path(tmp)
            target = root / setup.RUST_DIR
            target.mkdir()
            (target / "keep").write_bytes(b"existing")
            with self.assertRaises((OSError, ValueError, RuntimeError)):
                setup.install(root)
            self.assertEqual((target / "keep").read_bytes(), b"existing")
            fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
