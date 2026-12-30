"""Install the pinned VieNeu Rust CPU release and Q8 weights before rendering."""

import argparse
import os
import shutil
import sys
import tarfile
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Under python -I only import the adapter next to this installer.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from vieneu_tts import RUST_DIR, RUST_MODELS, fetch, rust_platform, rust_takes, verify_rust


RELEASE = "https://github.com/vuisme/VieNeu-TTS-Rust/releases/download/v0.2.8"
ARCHIVES = {
    "vieneu-linux-x86_64": "1388cd14ff746dd03c66ecc4c476dfe82ece663bac98a085bf3e64e357c6e9b0",
    "vieneu-linux-arm64": "8ef62e2daf77f5139ab1fd66a20347827ae634af3768cdca79c414889d80d241",
    "vieneu-macos-x86_64": "8a7a3c345bd61aaf1d4e90129efab9a9d4277ab6084730c21cdac445d0b4fc89",
    "vieneu-macos-arm64": "3b3bfd1f91216053a8e8fc42df4d4283537ec5fc56fd5cd152c68b287b3ba000",
    "vieneu-windows-x86_64": "423584f9bcc2980082a29f7d098656a8e3cd611370a0b3bd26f3bf688db1f360",
}


def unpack(archive: Path, platform: str, home: Path) -> None:
    # Candle Q8 needs no ONNX runtime. Never extract links or archive-supplied paths.
    voices = "assets/voices_v3_turbo.json"
    (home / "assets").mkdir()
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as package:
            for name in ("vieneu.exe", voices, "LICENSE"):
                (home / name).write_bytes(package.read(name))
    else:
        with tarfile.open(archive, "r:gz") as package:
            for name in ("vieneu", voices, "LICENSE"):
                member = package.getmember(f"{platform}/{name}")
                if not member.isfile():
                    raise ValueError(f"Expected a regular file for {name}")
                with package.extractfile(member) as src, (home / name).open("xb") as dst:
                    shutil.copyfileobj(src, dst)
        (home / "vieneu").chmod(0o755)
    # Prepopulate the preset cache, as in 'vieneu download', for read-only jobs.
    (home / "models").mkdir()
    shutil.copyfile(home / voices, home / "models/voices_v3_turbo.json")


def install(root: Path) -> Path:
    platform = rust_platform()
    target = root / RUST_DIR
    if target.is_symlink():
        raise ValueError(f"Refusing to install over a symlink at {target}")
    if target.exists():
        verify_rust(target)
        return target

    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root, prefix=".setup-vieneu-") as tmp:
        archive = Path(tmp) / (platform + (".zip" if platform.startswith("vieneu-windows-") else ".tar.gz"))
        fetch(archive, f"{RELEASE}/{archive.name}", ARCHIVES[platform], offline=False)
        home = Path(tmp) / RUST_DIR
        home.mkdir()
        unpack(archive, platform, home)
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(fetch, home / path, url, digest, False)
                    for path, (url, digest) in RUST_MODELS.items()]
            for job in jobs:
                job.result()
        # Verify hashes and run the actual worker before auto can see the new
        # directory. If the CPU or host runtime is incompatible, keep ONNX active.
        rust_takes(home, [0], ["Xin chào."], Path(tmp).resolve())
        home.rename(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, default=os.getenv("VIDEO_ENGINE_MODELS", "~/.cache/video-engine"))
    args = parser.parse_args()
    try:
        print(install(args.models.expanduser().resolve()))
    except (OSError, ValueError, RuntimeError, KeyError, tarfile.TarError, zipfile.BadZipFile) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
