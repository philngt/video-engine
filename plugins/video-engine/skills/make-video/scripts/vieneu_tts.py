"""Render one 48 kHz WAV per line of lines.txt using a VieNeu voice preset."""

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import wave
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import partial
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen

# Keep this script self-contained. The diagnostic runs an isolated copy under
# python -I. The original text remains available for captions and source review.
_DIGITS = "không một hai ba bốn năm sáu bảy tám chín".split()
_SCALES = ("", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ")


def _integer(n: int) -> str:
    if not n:
        return _DIGITS[0]
    groups = []
    while n:
        n, group = divmod(n, 1000)
        groups.append(group)
    words = []
    for i in reversed(range(len(groups))):
        if not groups[i]:
            continue
        hundreds, rest = divmod(groups[i], 100)
        tens, ones = divmod(rest, 10)
        if hundreds or words:
            words.extend((_DIGITS[hundreds], "trăm"))
        if tens >= 2:
            words.extend((_DIGITS[tens], "mươi"))
        elif tens:
            words.append("mười")
        elif ones and words:
            words.append("lẻ")
        if ones:
            if ones == 1 and tens > 1:
                words.append("mốt")
            elif ones == 5 and tens:
                words.append("lăm")
            else:
                words.append(_DIGITS[ones])
        if i:
            words.append(_SCALES[i])
    return " ".join(words)


def _number(raw: str) -> str | None:
    # Vietnamese 1.234,56 and unambiguous 1,234.56. Keep decimal zeros.
    raw = re.sub(r"[ \u00a0\u2009\u202f]", "", raw)
    if re.fullmatch(r"[1-9][0-9]{0,2}(?:\.[0-9]{3})+(?:,[0-9]+)?", raw):
        raw = raw.replace(".", "")
    elif re.fullmatch(r"[1-9][0-9]{0,2}(?:,[0-9]{3})+(?:\.[0-9]+)?", raw) and (
        raw.count(",") > 1 or "." in raw
    ):
        raw = raw.replace(",", "")
    whole, _, fraction = raw.replace(",", ".").partition(".")
    if len(whole) > 18 or "." in fraction:
        return None
    if len(whole) > 1 and whole.startswith("0"):
        result = " ".join(_DIGITS[int(d)] for d in whole)
    else:
        result = _integer(int(whole))
    if fraction:
        result += " phẩy " + " ".join(_DIGITS[int(d)] for d in fraction)
    return result


# Case matters for power, energy, data and mass. Match the longest symbol first.
_UNITS = {
    "%": "phần trăm", "‰": "phần nghìn", "đ": "đồng", "₫": "đồng",
    "VND": "đồng", "VNĐ": "đồng", "USD": "đô la Mỹ", "EUR": "ơ rô",
    "°C": "độ xê", "°F": "độ ép", "°": "độ",
    "g": "gam", "kg": "ki lô gam", "mg": "mi li gam",
    "mm": "mi li mét", "cm": "xen ti mét", "m": "mét", "km": "ki lô mét",
    "m²": "mét vuông", "km²": "ki lô mét vuông", "m³": "mét khối",
    "m2": "mét vuông", "km2": "ki lô mét vuông", "m3": "mét khối",
    "km/h": "ki lô mét trên giờ", "m/s": "mét trên giây",
    "s": "giây", "ms": "mi li giây", "h": "giờ",
    "mAh": "mi li am pe giờ", "Ah": "am pe giờ",
    "KB": "ki lô bai", "MB": "mê ga bai", "GB": "ghi ga bai", "TB": "tê ra bai",
    "Mbps": "mê ga bít trên giây", "Gbps": "ghi ga bít trên giây",
}
for _prefix, _spoken in (("", ""), ("m", "mi li "), ("k", "ki lô "), ("M", "mê ga "),
                         ("G", "ghi ga "), ("T", "tê ra "), ("µ", "mi crô "), ("μ", "mi crô ")):
    for _symbol, _name in (("W", "oát"), ("Wh", "oát giờ"), ("V", "vôn"), ("Hz", "héc"), ("A", "am pe")):
        _UNITS[_prefix + _symbol] = _spoken + _name
_SYMBOL = "|".join(map(re.escape, sorted(_UNITS, key=len, reverse=True)))
_CURRENCY = {"₫": "đồng", "$": "đô la", "€": "ơ rô"}
_TOKEN = re.compile(
    # Do not partially rewrite inline code, links, emails, model IDs or versions.
    r"(?P<literal>\x60[^\x60]*\x60|(?i:https?://|www\.)\S+|\b[\w.+-]+@[\w.-]+|"
    r"\b[A-Za-z_][\w.-]*-[0-9][\w.-]*|(?<!\w)v[0-9][\d.]*)"
    r"|(?<![\w./])(?:"
    r"(?P<date>[0-9]{1,2}(?P<sep>[/.-])[0-9]{1,2}(?P=sep)[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2})(?![\w/])"
    r"|(?P<month>[0-9]{1,2}/[0-9]{4})(?![\w/])"
    rf"|(?P<slash>[0-9]{{1,3}}/[0-9]{{1,3}})(?:[ \t\u00a0\u2009\u202f]*(?P<funit>{_SYMBOL}))?(?![\w/])"
    r"|(?P<clock>[0-9]{1,2}[:h][0-9]{2}(?::[0-9]{2})?)(?![\w:])"
    r"|(?P<sign>[-−+]?)(?:(?P<currency>[₫$€])[ \t]*)?"
    r"(?P<number>[1-9][0-9]{0,2}(?:[ \u00a0\u2009\u202f][0-9]{3})+(?:[.,][0-9]+)?|[0-9]+(?:[.,][0-9]+)*)"
    r"(?:[ \t\u00a0\u2009\u202f]+(?P<scale>nghìn|triệu|tỷ|tỉ))?"
    rf"(?:[ \t\u00a0\u2009\u202f]*(?P<unit>{_SYMBOL}))?"
    rf"(?:/(?P<per>{_SYMBOL}|giây|phút|giờ|ngày|tuần|tháng|năm))?(?![\w/]|[.,][0-9])"
    r")(?P<range>[ \t]*[-–—][ \t]*(?=[−-]?[₫$€]?[0-9]))?"
    r"|\b(?P<ai>AI)\b(?![-.]\w)"
)
_VI = re.compile(r"[ăđơưạ-ỹ]|\b(?:giá|có|là|và|năm|lúc|giờ|hơn|đến|tăng|giảm|máy|ngày|tháng)\b", re.I)
_FRACTION_OF = re.compile(r"\s+(?:số|tổng|diện tích|quãng đường|dân số)(?!\w)", re.I)


def _expand(match: re.Match) -> str:
    if match["literal"]:
        return match.group()
    if match["ai"]:
        return "ây ai"
    tail = " đến " if match["range"] else ""
    if match["slash"]:
        left, right = map(int, match["slash"].split("/"))
        prior = match.string[max(0, match.start() - 40):match.start()].lower().rstrip()
        if not match["funit"] and re.search(r"\bngày(?:\s+\d+/\d+\s*[-–—])?$", prior):
            try:
                date(2000, right, left)  # Allow leap day for dates without a year.
            except ValueError:
                return match.group()
            return _integer(left) + " tháng " + _integer(right) + tail
        if right and (match["funit"] or re.search(r"\bphân số$", prior) or
                      _FRACTION_OF.match(match.string, match.end("slash"))):
            unit = " " + _UNITS[match["funit"]] if match["funit"] else ""
            return _integer(left) + " phần " + _integer(right) + unit + tail
        return match.group()  # Bare 3/4 can be a date, a ratio or an identifier.
    if match["date"] or match["month"]:
        raw = match["date"] or match["month"]
        fields = list(map(int, re.split(r"[/.-]", raw)))
        if match["month"]:
            month, year = fields
            day = 1
        elif re.match(r"[0-9]{4}-", raw):
            year, month, day = fields
        else:
            day, month, year = fields
        try:
            date(year, month, day)
        except ValueError:
            return match.group()
        prior = match.string[max(0, match.start() - 10):match.start()].lower().rstrip()
        prefix = "ngày " + _integer(day) + " " if match["date"] else ""
        said = prefix + "tháng " + _integer(month) + " năm " + _integer(year) + tail
        return said.partition(" ")[2] if prior.endswith(said.partition(" ")[0]) else said
    if match["clock"]:
        hour, minute, *seconds = map(int, re.split("[:h]", match["clock"]))
        if hour > 23 or minute > 59 or (seconds and seconds[0] > 59):
            return match.group()
        said = _integer(hour) + " giờ"
        if minute:
            said += " " + _integer(minute) + " phút"
        if seconds and seconds[0]:
            said += " " + _integer(seconds[0]) + " giây"
        return said + tail
    number = _number(match["number"])
    if number is None:
        return match.group()
    sign = match["sign"]
    spoken = ("cộng " if sign == "+" else "âm " if sign else "") + number
    if match["scale"]:
        spoken += " " + match["scale"]
    if match["unit"]:
        spoken += " " + _UNITS[match["unit"]]
    elif match["currency"]:
        spoken += " " + _CURRENCY[match["currency"]]
    if match["per"]:
        spoken += " trên " + _UNITS.get(match["per"], match["per"])
    return spoken + tail


def spoken_lines(lines: list[str], language: str = "auto", *, strict: bool = False) -> list[str]:
    """A numbered cut may have only a measurement in an otherwise Vietnamese script."""
    if language == "en":
        return list(lines)
    if language not in ("vi", "auto"):
        raise ValueError("Expected vi, en or auto")
    original = [unicodedata.normalize("NFC", line) for line in lines]
    vi = [bool(_VI.search(line)) for line in original]
    in_vietnamese = any(vi)
    output = []
    for i, (line, normalized, detected) in enumerate(zip(lines, original, vi)):
        if language == "vi" or detected or (
            in_vietnamese and not re.search(r"[a-zA-Z]", _TOKEN.sub("", normalized))
        ):
            speech = _TOKEN.sub(_expand, normalized)
            if strict and any(not m["literal"] and not m["ai"] for m in _TOKEN.finditer(speech)):
                raise ValueError(f"Dòng {i + 1} còn số hoặc ngày chưa rõ. Viết rõ ngày, phân số hoặc cách đọc.")
            output.append(speech)
        else:
            output.append(line)
    return output


def normalize_speech(text: str, language: str = "auto") -> str:
    return spoken_lines([text], language)[0]


# The installer and isolated offline runner share one pinned Q8 distribution.
RUST_DIR = "vieneu-rust-v0.2.8"
RUST_BINARIES = {
    "vieneu-linux-x86_64": "e667888c6a38d9546742de1829a1ca07817300c5d89ce68ff19bb6c5d86bb838",
    "vieneu-linux-arm64": "b6f275a26afc7e4d8a76f86db9f88721e4d752d998172ff9f3cf70070f69575d",
    "vieneu-macos-arm64": "9b3fa290671b08ee5820500d94165a878f200021315826a9e6cd592bd8cfcbc9",
    "vieneu-macos-x86_64": "3a0da98ce8b903200fdc1c50930eb18266dbca3a91c13b1e13be400a4d50049e",
    "vieneu-windows-x86_64": "4d13ca3177699b7363979802bfa9e049a57564a88dc85e26c672da92039b3d38",
}
RUST_MODELS = {
    "models/sea_g2p.bin": (
        "https://github.com/pnnbao97/sea-g2p/releases/download/v0.11.0/sea_g2p.bin",
        "4346e690d0711ebc5231e7a42c5c88aaf6e40377e894b4617c018fd81c6f4096",
    ),
    "models/vieneu-tts-v3-turbo/gguf/vieneu-v3-turbo-q8_0.gguf": (
        "https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo/resolve/"
        "a9a4e58c1158925688a593360252baa8c0dbc391/gguf/vieneu-v3-turbo-q8_0.gguf",
        "a60569e5d7dd6f24cbb7bb2e7c472bb988ad19563a4e78f0cc67cc53fd189bb4",
    ),
}


def rust_platform() -> str:
    system = {"Darwin": "macos", "Linux": "linux", "Windows": "windows"}.get(platform.system())
    machine = platform.machine().lower()
    arch = {"amd64": "x86_64", "aarch64": "arm64"}.get(machine, machine)
    name = f"vieneu-{system}-{arch}"
    if name not in RUST_BINARIES:
        raise ValueError(f"No VieNeu Rust release for {platform.system()} {machine}")
    return name


def verify_rust(home: Path) -> Path:
    binary = home / ("vieneu.exe" if os.name == "nt" else "vieneu")
    files = {binary: RUST_BINARIES[rust_platform()]}
    for folder in ("assets", "models"):
        files[home / folder / "voices_v3_turbo.json"] = "c3afd69af5602cee29f9c29e6b45088aae96a47148139dbc4fcd1f9e1d09a79e"
    for name, (_, digest) in RUST_MODELS.items():
        files[home / name] = digest
    for path, expected in files.items():
        if not path.is_file():
            raise FileNotFoundError(f"Missing {path}. Run setup_vieneu_rust.py --models {home.parent}")
        verify(path, expected)
    return binary.resolve()


# Fixed Hugging Face revisions and SHA-256 values for preset inference.
# Include the windowed decoder used by VieNeu for the original recording.
MODELS = {
    "Turbo": (
        "pnnbao-ump/VieNeu-TTS-v3-Turbo",
        "b5daee790bf7f94da74232259b4d8388dd2b80a7",
        {
            "onnx_int8/config.json": "a9f8d9c4b4736448ab355d1a98cfe48f5e39aecf2916c37b0806c228612e9a2d",
            "onnx_int8/tokenizer.json": "6cc6bcbe380b8c37bd9f2514e37c5dfa3e00e122c6e3125dae5c4afe48e39158",
            "onnx_int8/vieneu_acoustic_cached.onnx": "f631e3387c788c3d8b9a5ac5df94952af5bc4c4d1049ff8a751e76a246fff2d4",
            "onnx_int8/vieneu_backbone_shared.data": "bb683925f7c8d826fadca4f8a0252ae4d5fc5b7837c14f6857e18f4c6666588d",
            "onnx_int8/vieneu_decode_step.onnx": "2c5b30bd8ccb751c58d651f44c074df10c4113efd08719adaa8e3dec6a6ce2ca",
            "onnx_int8/vieneu_prefill.onnx": "c6a80dabf67c820de798f8deb7d4e0f37d81b5d76e33fbe20ab5a67f2d371f4e",
            "onnx_int8/vieneu_v3_heads.npz": "fb22484baa424bbb775133a6e5f0d00d6299b2b256fbe3312a864b85b9aed01e",
        },
    ),
    "codec": (
        "OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX",
        "ceff0d0749bfb3fa2d61149794ec6feef0d1e1ae",
        {
            "codec_browser_onnx_meta.json": "3e291c883bb7d11ff2fe8e964e3e495519760358859f35c951254c7741592731",
            "moss_audio_tokenizer_decode_step.onnx": "9527c86a29e1837edec1f74db57d5eeaadb3a715af3382703566460afed25855",
            "moss_audio_tokenizer_decode_full.onnx": "0fbbafe3fd4afa2a019af5c5ced204af6e2d1db044fa40f021525d2aee95b4ac",
            "moss_audio_tokenizer_decode_shared.data": "e69d52e0f4e84ca27850557ee54face46632d3a5a16c89bd246c7c408466dcad",
        },
    ),
}


def verify(path: Path, expected: str) -> None:
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != expected:
        raise ValueError(
            f"SHA-256 mismatch for {path}. Check or move the file and retry."
        )


def fetch(path: Path, url: str, expected: str, offline: bool) -> None:
    if path.is_file():
        verify(path, expected)
        return
    if offline:
        raise FileNotFoundError(f"Missing {path}. Run once without --offline.")
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"Fetching {path.name}", flush=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        target = Path(tmp) / path.name
        with urlopen(url, timeout=180) as src, target.open("wb") as dst:
            shutil.copyfileobj(src, dst)
        verify(target, expected)
        target.replace(path)


def prepare(root: Path, offline: bool) -> None:
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = []
        for folder, (repo, revision, files) in MODELS.items():
            for name, digest in files.items():
                url = f"https://huggingface.co/{repo}/resolve/{revision}/{name}"
                jobs.append(
                    pool.submit(fetch, root / folder / name, url, digest, offline)
                )
        for job in jobs:
            job.result()


def load_model(root: Path):
    # Only the pinned files above may trigger downloads.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    from vieneu._v3_turbo_engine import onnx_runtime_lite
    from vieneu.v3turbo import V3TurboVieNeuTTS

    # VieNeu 3.8.7 accepts codec_dir on the engine but omits it on the wrapper.
    # Inject it only during construction so the normal preset API still works.
    engine = partial(onnx_runtime_lite.OnnxV3LiteEngine, codec_dir=str(root / "codec"))
    with patch.object(onnx_runtime_lite, "OnnxV3LiteEngine", engine):
        return V3TurboVieNeuTTS(
            backbone_repo=str(root / "Turbo"),
            onnx_dir=str(root / "Turbo" / "onnx_int8"),
            device="cpu",
            backend="onnx",
            precision="int8",
            threads=3,
        )


def rust_parts(text: str):
    # The worker accepts up to 600 characters per scene, including expansions.
    # Keep one published clip per input line even for long documentary narration.
    if "<|" in text or "|>" in text:
        raise ValueError("Reserved token in VieNeu Rust narration")
    while len(text) > 600:
        end = max(text.rfind(stop, 0, 601) for stop in (". ", "! ", "? ")) + 1
        if end < 300:
            end = text.rfind(" ", 0, 601)
        if end < 1:
            raise ValueError("VieNeu Rust needs a word boundary within 600 characters")
        yield text[:end]
        text = text[end:].lstrip()
    if text:
        yield text


def read_pcm(path: Path) -> bytes:
    try:
        with wave.open(str(path), "rb") as wav:
            frames = wav.getnframes()
            if wav.getparams()[:3] != (1, 2, 48000) or not frames:
                raise ValueError("Expected 48 kHz mono PCM16 from VieNeu Rust")
            data = wav.readframes(frames)
            if len(data) != frames * 2 or not any(data):
                raise ValueError("Truncated or silent VieNeu Rust audio")
            return data
    except (OSError, EOFError, wave.Error) as error:
        raise ValueError("Missing or invalid VieNeu Rust audio") from error


def rust_takes(home: Path, clips: list[int], speech: list[str], stage: Path, *,
               voice="Adam", speed=1.0, style="auto", emotion="neutral") -> dict[int, tuple[Path, float]]:
    binary = verify_rust(home)
    voice = unicodedata.normalize("NFC", voice)
    if not re.fullmatch(r"[\w -]+", voice):
        raise ValueError("VieNeu Rust requires a preset name")
    command = [str(binary), "worker", "--home", str(home), "--model", "q8",
               "--backend", "candle", "--cpu", "--threads", "3"]
    requests, parts = [], {}
    for i in clips:
        parts[i] = []
        for j, text in enumerate(rust_parts(speech[i])):
            folder = stage / f"{i}-{j}"
            folder.mkdir()
            parts[i].append(folder / "scene-0.wav")
            # One request per part keeps the seed stable for selective retakes.
            requests.append(json.dumps({
                "id": folder.name, "directory": str(folder), "voice": voice,
                "scenes": [{"narration": text}],
                "options": {"seed": 229 + i + j, "temperature": 0.64, "topK": 20, "topP": 0.91,
                            "speed": speed, "style": style, "emotion": emotion},
            }, ensure_ascii=False))

    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "LANG", "TMPDIR", "TEMP") if k in os.environ}
    try:
        result = subprocess.run(command, input="\n".join(requests) + "\n", stdout=subprocess.PIPE,
                                encoding="utf-8", env=env, timeout=60 + 300 * len(requests), check=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise RuntimeError("VieNeu Rust worker failed") from error
    # A failed request can still have process exit status 0.
    expected = {path.parent.name for group in parts.values() for path in group}
    for line in result.stdout.splitlines():
        event = json.loads(line)
        if event["event"] == "error":
            raise RuntimeError(f"VieNeu Rust worker: {event.get('message', 'unknown error')}")
        if event["event"] == "complete":
            if event["id"] not in expected:
                raise RuntimeError("Unexpected VieNeu Rust completion")
            expected.remove(event["id"])
    if expected:
        raise RuntimeError("Incomplete VieNeu Rust response")

    takes = {}
    for i, paths in parts.items():
        target = stage / f"{i}.wav"
        with wave.open(str(target), "wb") as wav:
            wav.setparams((1, 2, 48000, 0, "NONE", ""))
            for part in paths:
                wav.writeframesraw(read_pcm(part))
                part.unlink()
            takes[i] = (target, wav.getnframes() / 48000)
    return takes


def publish(path, line, speech, preset, seconds, write_wav):
    # The source transcript marks a complete, reusable take.
    transcript = path.with_suffix(".txt")
    spoken = path.with_suffix(".spoken.txt")
    voice = path.with_suffix(".voice")
    for file in (transcript, spoken, voice):
        file.unlink(missing_ok=True)
    write_wav(path)
    spoken.write_text(speech, encoding="utf-8")
    voice.write_text(preset, encoding="utf-8")
    transcript.write_text(line, encoding="utf-8")
    print(f"{path}  {seconds:.2f}s  {line}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend", choices=("auto", "rust", "python"),
                        default=os.getenv("VIDEO_ENGINE_TTS_BACKEND") or "auto",
                        help="Prefer the installed Rust Q8 worker, or pin an inference engine")
    parser.add_argument("--speed", type=float, default=1.0, help="Rust playback rate, 0.5–2")
    parser.add_argument("--style", choices=("auto", "tu_nhien", "tin_tuc", "doc_truyen"), default="auto")
    parser.add_argument("--emotion", default="neutral", choices=(
        "neutral", "vui", "buon", "gian", "gap_gap", "thi_tham", "ke_chuyen", "kinh_di", "trang_trong"))
    parser.add_argument(
        "--models",
        type=Path,
        default=os.getenv("VIDEO_ENGINE_MODELS", "~/.cache/video-engine"),
    )
    parser.add_argument(
        "--offline", action="store_true", help="Require a verified local cache"
    )
    parser.add_argument(
        "--voice", default="Adam", help="VieNeu preset name (default Adam)"
    )
    parser.add_argument(
        "--language", choices=("auto", "vi", "en"), default="auto",
        help="Expand Vietnamese measurements for speech. Preserve English as written.",
    )
    parser.add_argument(
        "--verbatim", action="store_true", help="Pass pre-written speech to VieNeu unchanged."
    )
    parser.add_argument(
        "--normalize-only", action="store_true",
        help="Read UTF-8 narration from stdin and write spoken lines to stdout without inference.",
    )
    parser.add_argument(
        "clips", type=int, nargs="*", help="Zero-based clip numbers. Default: all"
    )
    args = parser.parse_args()
    if not args.voice.strip() or len(args.voice.splitlines()) != 1:
        parser.error("--voice must be a nonempty preset name")
    script = (sys.stdin.buffer.read().decode("utf-8-sig") if args.normalize_only
              else Path("lines.txt").read_text(encoding="utf-8-sig"))
    lines = script.splitlines()
    if not lines or any(not line.strip() for line in lines):
        parser.error("lines.txt must have one nonempty sentence per line")
    if any(i < 0 or i >= len(lines) for i in args.clips):
        parser.error(f"Clip numbers must be in 0..{len(lines) - 1}")
    try:
        speech = lines if args.verbatim else spoken_lines(lines, args.language, strict=not args.normalize_only)
    except ValueError as error:
        parser.error(str(error))
    if args.normalize_only:
        sys.stdout.buffer.write(("\n".join(speech) + "\n").encode("utf-8"))
        return

    root = args.models.expanduser().resolve()
    home = root / RUST_DIR
    if args.backend == "auto":
        args.backend = "rust" if home.exists() else "python"
    if args.backend not in ("rust", "python"):
        parser.error("VIDEO_ENGINE_TTS_BACKEND must be auto, rust or python")
    if not 0.5 <= args.speed <= 2:
        parser.error("--speed must be between 0.5 and 2")
    clips = list(dict.fromkeys(args.clips or range(len(lines))))
    out = Path("voice")
    out.mkdir(exist_ok=True)
    if args.backend == "rust":
        with tempfile.TemporaryDirectory(dir=out) as tmp:
            takes = rust_takes(home, clips, speech, Path(tmp).resolve(), voice=args.voice,
                               speed=args.speed, style=args.style, emotion=args.emotion)
            for i, (path, seconds) in takes.items():
                publish(out / f"{i:02d}.wav", lines[i], speech[i], args.voice, seconds, path.replace)
        return
    if args.speed != 1 or args.style != "auto" or args.emotion != "neutral":
        parser.error("--speed, --style and --emotion require --backend rust")

    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["OMP_NUM_THREADS"] = "1"
    import numpy as np
    import soundfile as sf

    prepare(root, args.offline)
    model = load_model(root)
    try:
        preset = model.get_preset_voice(args.voice)
    except ValueError as error:
        parser.error(str(error))
    for i in clips:
        np.random.seed(229 + i)
        y = model.infer(
            text=speech[i], voice=preset, temperature=0.64, top_k=20, top_p=0.91
        )
        if not y.size or not np.isfinite(y).all() or not np.any(y):
            raise ValueError(f"Invalid speech in clip {i}")
        publish(out / f"{i:02d}.wav", lines[i], speech[i], args.voice, len(y) / model.sample_rate,
                lambda path: sf.write(path, y, model.sample_rate, subtype="PCM_16"))


if __name__ == "__main__":
    main()
