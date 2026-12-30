"""Offline tests for the isolated VieNeu adapter. No model or network required."""

import contextlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unicodedata
import unittest
from unittest.mock import MagicMock, Mock, patch

SCRIPTS = Path(__file__).resolve().parents[1] / "plugins/video-engine/skills/make-video/scripts"
sys.path.insert(0, str(SCRIPTS))
import vieneu_tts as tts


class SpokenVietnamese(unittest.TestCase):
    def test_numbers_and_measurements(self):
        for raw, spoken in (
            ("180 GW, 17%, 30.000 đồng.", "một trăm tám mươi ghi ga oát, mười bảy phần trăm, ba mươi nghìn đồng."),
            ("Năm 2025", "Năm hai nghìn không trăm hai mươi lăm"),
            ("1.005 ₫, 21 VND", "một nghìn không trăm lẻ năm đồng, hai mươi mốt đồng"),
            ("1.234,50 MW", "một nghìn hai trăm ba mươi bốn phẩy năm không mê ga oát"),
            ("1,234.50 USD", "một nghìn hai trăm ba mươi bốn phẩy năm không đô la Mỹ"),
            ("2.000đ/kWh", "hai nghìn đồng trên ki lô oát giờ"),
            ("5,4 tỷ kWh", "năm phẩy bốn tỷ ki lô oát giờ"),
            ("$25", "hai mươi lăm đô la"),
            ("0.005 kWh", "không phẩy không không năm ki lô oát giờ"),
            ("−5°C, -2,5 °C", "âm năm độ xê, âm hai phẩy năm độ xê"),
            ("10–25%, 3-4 GW", "mười đến hai mươi lăm phần trăm, ba đến bốn ghi ga oát"),
            ("0 km/h, 6 m²", "không ki lô mét trên giờ, sáu mét vuông"),
            ("1 W, 1 Wh", "một oát, một oát giờ"),
            ("12 mW, 12 MW", "mười hai mi li oát, mười hai mê ga oát"),
            ("100 mWh", "một trăm mi li oát giờ"),
            ("230 kHz", "hai trăm ba mươi ki lô héc"),
            ("2 MV, 2 mV", "hai mê ga vôn, hai mi li vôn"),
            ("1 500 kWh", "một nghìn năm trăm ki lô oát giờ"),
            ("1\u202f500\u00a0000,5\u2009kW", "một triệu năm trăm nghìn phẩy năm ki lô oát"),
            ("1 500–2 000 kWh", "một nghìn năm trăm đến hai nghìn ki lô oát giờ"),
            ("-3 – -2°C", "âm ba đến âm hai độ xê"),
            ("15%–30%", "mười lăm phần trăm đến ba mươi phần trăm"),
            ("AI và OpenAI", "ây ai và OpenAI"),
        ):
            with self.subTest(raw=raw):
                self.assertEqual(tts.normalize_speech(raw, "vi"), spoken)
                self.assertEqual(tts.normalize_speech(spoken, "vi"), spoken)

    def test_calendar_and_clock(self):
        year = "hai nghìn không trăm hai mươi sáu"
        for raw, spoken in (
            ("Ngày 1/12/2026", f"Ngày một tháng mười hai năm {year}"),
            ("2026-12-01", f"ngày một tháng mười hai năm {year}"),
            ("tháng 05/2026", f"tháng năm năm {year}"),
            ("Ngày 3/4", "Ngày ba tháng bốn"),
            ("Ngày 3/4–5/4", "Ngày ba tháng bốn đến năm tháng bốn"),
            ("Phân số 3/4", "Phân số ba phần bốn"),
            ("3/4 kg", "ba phần bốn ki lô gam"),
            ("3/4 số hộ", "ba phần bốn số hộ"),
            ("3/4", "3/4"),
            ("07:00, 8h15, 19:02:03", "bảy giờ, tám giờ mười lăm phút, mười chín giờ hai phút ba giây"),
            ("8h30–10:00", "tám giờ ba mươi phút đến mười giờ"),
            ("31/02/2026, 25:15", "31/02/2026, 25:15"),
        ):
            with self.subTest(raw=raw):
                self.assertEqual(tts.normalize_speech(raw, "vi"), spoken)

    def test_ambiguous_values_are_never_sent_to_inference(self):
        with tempfile.TemporaryDirectory() as folder, contextlib.chdir(folder), \
                patch.object(tts, "prepare") as prepare, contextlib.redirect_stderr(io.StringIO()), \
                patch.object(sys, "argv", ["vieneu_tts.py", "--language", "vi"]):
            for text in ("3/4", "Ngày 31/2", "Phân số 3/0", "25:15", "31/02/2026"):
                with self.subTest(text=text), self.assertRaises(SystemExit):
                    Path("lines.txt").write_text(text, encoding="utf-8")
                    tts.main()
            prepare.assert_not_called()
            self.assertEqual(tts.spoken_lines(["Xem https://example.org/3/4."], "vi", strict=True),
                             ["Xem https://example.org/3/4."])

    def test_preserve_literals_and_identifiers(self):
        raw = ("Xem https://example.org/AI/2025?n=10 và www.test.org/20. "
               "GPT-4.1, v1.2, A100, 4K, user2@example.org, `x = 10`.")
        self.assertEqual(tts.normalize_speech(raw, "vi"), raw)

    def test_language_and_context(self):
        english = "AI needs 180 GW by 2026."
        lines = [unicodedata.normalize("NFD", "Đã có 1 GW."), "2 GW.", english]
        self.assertEqual(tts.spoken_lines(lines), ["Đã có một ghi ga oát.", "hai ghi ga oát.", english])
        self.assertEqual(tts.spoken_lines(lines, "en"), lines)
        self.assertEqual(tts.spoken_lines([english, "2 GW."]), [english, "2 GW."])

    def test_preview_without_site_packages_files_or_model(self):
        with tempfile.TemporaryDirectory() as folder:
            result = subprocess.run(
                [sys.executable, "-I", "-B", "-S", str(SCRIPTS / "vieneu_tts.py"),
                 "--normalize-only", "--language", "vi"],
                cwd=folder, input="\ufeff10%\r\n1 GW\r\n".encode(), capture_output=True, check=True,
            )
            self.assertEqual(result.stdout.decode(), "mười phần trăm\nmột ghi ga oát\n")
            self.assertEqual(list(Path(folder).iterdir()), [])

    def test_disables_telemetry_before_model_construction(self):
        runtime = Mock()
        wrapper = Mock()
        wrapper.V3TurboVieNeuTTS.side_effect = lambda **kwargs: runtime.disable_telemetry_events.assert_called_once_with()
        with patch.dict(os.environ), patch.dict(sys.modules, {
            "onnxruntime": runtime,
            "vieneu._v3_turbo_engine": Mock(),
            "vieneu.v3turbo": wrapper,
        }):
            tts.load_model(Path("local-model"))
            wrapper.V3TurboVieNeuTTS.assert_called_once()

    def test_selected_clip_uses_preview_text_and_keeps_source(self):
        for flags, expected in (([], "hai ghi ga oát."), (["--verbatim"], "2 GW.")):
            model = Mock(sample_rate=48000)
            model.infer.return_value = MagicMock(size=4)
            with (
                self.subTest(flags=flags),
                tempfile.TemporaryDirectory() as folder,
                contextlib.chdir(folder),
                contextlib.redirect_stdout(io.StringIO()),
                patch.dict(os.environ),
                patch.dict(sys.modules, {"numpy": Mock(), "soundfile": Mock()}),
                patch.object(sys, "argv", ["vieneu_tts.py", "--backend", "python", "--offline", *flags, "1"]),
                patch.object(tts, "prepare"),
                patch.object(tts, "load_model", return_value=model),
            ):
                Path("lines.txt").write_text("Dự báo.\n2 GW.\n", encoding="utf-8")
                tts.main()
                model.get_preset_voice.assert_called_once_with("Adam")
                self.assertEqual(model.infer.call_args.kwargs["text"], expected)
                self.assertEqual(Path("voice/01.spoken.txt").read_text(encoding="utf-8"), expected)
                self.assertEqual(Path("voice/01.txt").read_text(encoding="utf-8"), "2 GW.")
                self.assertEqual(Path("voice/01.voice").read_text(encoding="utf-8"), "Adam")
                self.assertFalse(Path("voice/00.txt").exists())


if __name__ == "__main__":
    unittest.main()
