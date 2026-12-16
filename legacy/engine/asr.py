"""Generate an advisory Vietnamese speech comparison. Check differences by ear."""

import argparse
import difflib
import json
import re
import unicodedata
from pathlib import Path

import soundfile as sf
from scipy.signal import resample_poly


def normalized(s):
    s = unicodedata.normalize(
        "NFD", s.lower().replace("đ", "d").replace("2", "hai").replace("1", "mot")
    )
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"context[ -]?d", "context d", s)
    s = re.sub(r"va[- ]?li", "va li", s)
    return re.findall("[a-z]+", s)


def compare(expect, actual):
    e = normalized(expect)
    a = normalized(actual)
    s = difflib.SequenceMatcher(None, e, a, autojunk=False)
    return [
        [tag, " ".join(e[i:j]), " ".join(a[k:l])]
        for tag, i, j, k, l in s.get_opcodes()
        if tag != "equal"
    ]


def main():
    from faster_whisper import WhisperModel

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default="small")
    args = parser.parse_args()
    lines = Path("lines.txt").read_text(encoding="utf-8-sig").splitlines()
    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=3)
    report = {}
    for idx, line in enumerate(lines):
        path = Path(f"voice/{idx:02}.wav")
        wav, sr = sf.read(path, dtype="float32")
        if sr != 16000:
            wav = resample_poly(wav, 16000, sr)
        segments, _ = model.transcribe(
            wav,
            language="vi",
            beam_size=4,
            condition_on_previous_text=False,
            word_timestamps=True,
        )
        segments = list(segments)
        actual = " ".join(s.text for s in segments).strip()
        diff = compare(line, actual)
        report[idx] = {
            "expected": line,
            "actual": actual,
            "diff": diff,
            "speech": [
                {
                    "text": w.word,
                    "start": w.start,
                    "end": w.end,
                    "p": round(w.probability, 2),
                }
                for s in segments
                for w in (s.words or [])
            ],
        }
        print(f"{idx:02d}", actual, diff, flush=True)
    Path("qa.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
