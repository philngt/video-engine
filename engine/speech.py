"""Render one 48 kHz WAV per line of lines.txt using a VieNeu voice preset."""

import argparse
import hashlib
import os
import shutil
import tempfile
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen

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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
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
        "clips", type=int, nargs="*", help="Zero-based clip numbers. Default: all"
    )
    args = parser.parse_args()
    if not args.voice.strip() or len(args.voice.splitlines()) != 1:
        parser.error("--voice must be a nonempty preset name")
    lines = Path("lines.txt").read_text(encoding="utf-8-sig").splitlines()
    if not lines or any(not line.strip() for line in lines):
        parser.error("lines.txt must have one nonempty sentence per line")
    if any(i < 0 or i >= len(lines) for i in args.clips):
        parser.error(f"Clip numbers must be in 0..{len(lines) - 1}")

    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["OMP_NUM_THREADS"] = "1"
    import numpy as np
    import soundfile as sf

    root = args.models.expanduser()
    prepare(root, args.offline)
    model = load_model(root)
    try:
        preset = model.get_preset_voice(args.voice)
    except ValueError as error:
        parser.error(str(error))
    out = Path("voice")
    out.mkdir(exist_ok=True)
    for i in args.clips or range(len(lines)):
        np.random.seed(229 + i)
        y = model.infer(
            text=lines[i], voice=preset, temperature=0.64, top_k=20, top_p=0.91
        )
        if not y.size or not np.isfinite(y).all() or not np.any(y):
            raise ValueError(f"Invalid speech in clip {i}")
        path = out / f"{i:02d}.wav"
        # Mark a recording reusable only after the new WAV is complete.
        transcript = path.with_suffix(".txt")
        voice = path.with_suffix(".voice")
        transcript.unlink(missing_ok=True)
        voice.unlink(missing_ok=True)
        sf.write(path, y, model.sample_rate, subtype="PCM_16")
        voice.write_text(args.voice, encoding="utf-8")
        transcript.write_text(lines[i], encoding="utf-8")
        print(f"{path}  {len(y) / model.sample_rate:.2f}s  {lines[i]}", flush=True)


if __name__ == "__main__":
    main()
