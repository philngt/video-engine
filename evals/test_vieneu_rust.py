"""Exercise the VieNeu v0.2.8 worker protocol without models or network."""

import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

SCRIPTS = Path(__file__).resolve().parents[1] / "plugins/video-engine/skills/make-video/scripts"
sys.path.insert(0, str(SCRIPTS))
import vieneu_tts as tts


WORKER = r"""
import json, sys, wave
from pathlib import Path

assert sys.argv[1] == "worker" and "--auto-download" not in sys.argv
assert sys.argv[sys.argv.index("--model") + 1] == "q8"
root = Path(__file__).parent
mode = (root / "mode").read_text()
with (root / "requests").open("a", encoding="utf-8") as log:
    print("start", file=log)
    for index, line in enumerate(sys.stdin.buffer):
        req = json.loads(line)
        print(json.dumps(req), file=log)
        def emit(event, **data):
            print(json.dumps(dict(event=event, id=req["id"], **data)), flush=True)
        emit("loaded", backend="Candle / CPU / Q8_0 (GGUF)",
             model="pnnbao-ump/VieNeu-TTS-v3-Turbo", sampleRate=48000)
        if mode == "error":
            emit("error", message="Invalid narration")
            break
        scene, = req["scenes"]
        target = Path(req["directory"]) / "scene-0.wav"
        sample = 0 if mode == "silence" else len(scene["narration"])
        with wave.open(str(target), "wb") as out:
            out.setparams((1, 2, 24000 if mode == "rate" else 48000, 0, "NONE", ""))
            out.writeframes(sample.to_bytes(2, "little") * 4800)
        if mode == "truncated" and index == 1:
            target.write_bytes(target.read_bytes()[:-2])
        emit("scene", index=0, seconds=0.1)
        if mode == "incomplete":
            break
        emit("complete")
"""


@unittest.skipIf(os.name == "nt", "The fake executable uses a POSIX shebang")
class RustWorker(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory(prefix="voice test "))
        self.enterContext(contextlib.chdir(root))
        binary = Path(root) / "vieneu"
        binary.write_text(f"#!{sys.executable}\n" + WORKER, encoding="utf-8")
        binary.chmod(0o700)
        self.enterContext(patch.object(tts, "verify_rust", return_value=binary))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))

    def synthesize(self, lines, *args, mode="ok"):
        Path("lines.txt").write_text(lines, encoding="utf-8")
        Path("mode").write_text(mode)
        args = ["vieneu_tts.py", "--models", "models", "--backend", "rust",
                "--offline", "--voice", "Adam", "--language", "vi", *args]
        with patch.object(sys, "argv", args):
            tts.main()

    def requests(self):
        start, *lines = Path("requests").read_text().splitlines()
        self.assertEqual(start, "start")
        return [json.loads(line) for line in lines]

    def test_selected_clips_keep_source_indices_voice_and_normalized_words(self):
        self.synthesize("2 GW.\nBỏ qua.\nAI.", "2", "0")
        requests = self.requests()
        self.assertEqual([r["options"]["seed"] for r in requests], [231, 229])
        self.assertFalse(Path("voice/01.wav").exists())
        for request, index, original, spoken in zip(requests, ("02", "00"), ("AI.", "2 GW."),
                                                    ("ây ai.", "hai ghi ga oát.")):
            self.assertEqual(request["voice"].lower(), "adam")
            self.assertEqual(request["scenes"][0]["narration"], spoken)
            base = Path("voice") / index
            for ext, value in ((".txt", original), (".spoken.txt", spoken), (".voice", "Adam")):
                self.assertEqual(base.with_suffix(ext).read_text(encoding="utf-8"), value)
            with wave.open(str(base.with_suffix(".wav"))) as audio:
                self.assertEqual(audio.readframes(1), len(spoken).to_bytes(2, "little"))

    def test_over_sixty_clips_reuse_one_worker(self):
        self.synthesize("Xin chào.\n" * 61)
        self.assertEqual(len(self.requests()), 61)
        self.assertEqual(len(list(Path("voice").glob("*.wav"))), 61)

    def test_expanded_long_line_preserves_controls_and_merges_into_one_clip(self):
        original = ("17%. " * 36).strip()
        spoken = ("mười bảy phần trăm. " * 36).strip()
        self.synthesize(original, "--speed", "1.12", "--style", "doc_truyen", "--emotion", "vui")
        requests = self.requests()
        parts = [r["scenes"][0]["narration"] for r in requests]
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(0 < len(part) <= 600 for part in parts))
        self.assertEqual(" ".join(parts), spoken)
        for request in requests:
            opts = request["options"]
            self.assertEqual((opts["speed"], opts["style"], opts["emotion"]), (1.12, "doc_truyen", "vui"))
        self.assertEqual(Path("voice/00.txt").read_text(encoding="utf-8"), original)
        self.assertEqual(Path("voice/00.spoken.txt").read_text(encoding="utf-8"), spoken)
        self.assertEqual(list(Path("voice").glob("*.wav")), [Path("voice/00.wav")])
        with wave.open("voice/00.wav") as audio:
            self.assertEqual(audio.getnframes(), 4800 * len(parts))
            for part in parts:
                self.assertEqual(audio.readframes(4800), len(part).to_bytes(2, "little") * 4800)

    def test_truncated_second_wav_prevents_publishing_the_first(self):
        with self.assertRaises(ValueError):
            self.synthesize("Xin chào.\nTạm biệt.", mode="truncated")
        self.assertEqual(len(self.requests()), 2)
        self.assertEqual(list(Path("voice").iterdir()), [])

    def test_zero_exit_does_not_publish_failed_or_invalid_takes(self):
        for mode in ("error", "incomplete", "silence", "rate"):
            with self.subTest(mode=mode):
                with self.assertRaises((ValueError, RuntimeError)):
                    self.synthesize("Xin chào.", mode=mode)
                self.assertFalse(Path("voice/00.txt").exists())
                self.assertFalse(Path("voice/00.wav").exists())


if __name__ == "__main__":
    unittest.main()
