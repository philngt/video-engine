"""Validate production inputs in order. Never import project code during planning."""

import ast
import json
import math
from functools import lru_cache
from itertools import pairwise
from pathlib import Path

SCHEMAS = Path(__file__).resolve().parents[1] / "contracts/v1"
STAGES = ("context", "production", "story", "storyboard")


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate property {key!r}")
        result[key] = value
    return result


def _finite(s):
    value = float(s)
    if not math.isfinite(value):
        raise ValueError(f"Invalid number {s}")
    return value


def read(path):
    try:
        return json.loads(
            path.read_text(encoding="utf-8-sig"),
            object_pairs_hook=_unique,
            parse_constant=_finite,
            parse_float=_finite,
        )
    except (ValueError, FileNotFoundError) as exc:
        raise ValueError(f"{path.name}: {exc}") from exc


def save(path, data):
    path.write_text(
        json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
        encoding="utf-8",
    )


@lru_cache
def validator(stage):
    try:
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise ValueError(
            "Install requirements.txt in this Python environment to validate contracts."
        ) from exc
    return Draft202012Validator(read(SCHEMAS / f"{stage}.schema.json"))


def _ids(items, path):
    seen = set()
    for i, item in enumerate(items):
        key = item["id"]
        if key in seen:
            raise ValueError(f"{path}[{i}].id: duplicate ID {key!r}")
        seen.add(key)
    return seen


def _track(keys, path):
    if any(a["at"] >= b["at"] for a, b in pairwise(keys)):
        raise ValueError(f"{path}: keyframe times must increase strictly")


def _check_board(board, beats):
    if [shot["beat"] for shot in board["shots"]] != [beat["id"] for beat in beats]:
        raise ValueError(
            "storyboard.json.shots: expected one shot per beat, in story.json order"
        )
    used = set()
    for i, shot in enumerate(board["shots"]):
        path = f"storyboard.json.shots[{i}]"
        camera = shot.get("camera", [])
        _track(camera, path + ".camera")
        if any("opacity" in k for k in camera):
            raise ValueError(f"{path}.camera: opacity is for layers only")
        for j, layer in enumerate(shot["layers"]):
            tag = f"{path}.layers[{j}]"
            _track(layer["keys"], tag + ".keys")
            kind = layer["kind"]
            if kind.startswith("custom:"):
                used.add(kind.split(":")[1])
            elif kind != "person" and "pose" in layer.get("params", {}):
                raise ValueError(f"{tag}.params.pose: only a person has poses")
    declared = set(board.get("extensions", {}))
    if declared != used:
        raise ValueError(
            f"storyboard.json.extensions: missing {sorted(used - declared)}, unused {sorted(declared - used)}"
        )


def validate(folder: Path, through="storyboard"):
    """Read only the requested stages and their prerequisites."""
    if through not in STAGES:
        raise ValueError(f"Unknown stage {through}")
    docs = {}
    for stage in STAGES:
        doc = read(folder / f"{stage}.json")
        errors = list(validator(stage).iter_errors(doc))
        if errors:
            raise ValueError(
                "\n".join(
                    f"{stage}.json{e.json_path[1:]}: {e.message}" for e in errors[:10]
                )
            )
        docs[stage] = doc
        if stage == "context":
            sources = _ids(doc["sources"], "context.json.sources")
        if stage == "story":
            _ids(doc["beats"], "story.json.beats")
            for i, beat in enumerate(doc["beats"]):
                if len(beat["line"].splitlines()) != 1:
                    raise ValueError(f"story.json.beats[{i}].line: use a single line")
                unknown = set(beat["evidence"]) - sources
                if unknown:
                    raise ValueError(
                        f"story.json.beats[{i}].evidence: unknown source IDs {sorted(unknown)}"
                    )
        if stage == "storyboard":
            _check_board(doc, docs["story"]["beats"])
            if docs["production"]["soundtrack"] == "custom" and "soundtrack" in doc.get(
                "extensions", {}
            ):
                raise ValueError("Reserve extensions/soundtrack.py for custom audio")
        if stage == through:
            break
    return docs


def _placeholder(fn):
    """Reject empty implementations without evaluating project code."""
    for node in fn.body:
        if isinstance(node, ast.Pass) or (
            isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        ):
            continue
        if isinstance(node, ast.Return) and (
            node.value is None or isinstance(node.value, ast.Constant)
        ):
            return True
        return isinstance(node, ast.Raise)
    return True


def _extension(folder, name, description, audio=False):
    """Report code requirements without running a module or a project initializer."""
    path = folder / "extensions" / f"{name}.py"
    if path.parent.is_symlink() or path.is_symlink():
        raise ValueError(f"Extension must be a regular project file: {path}")
    entry = "write" if audio else "draw"
    params = "folder, timeline" if audio else "canvas, seconds, progress, params"
    status = "missing"
    if path.is_file():
        try:
            tree = ast.parse(path.read_text(encoding="utf-8-sig"))
        except SyntaxError as exc:
            raise ValueError(f"{path}: {exc}") from exc
        fn = next(
            (
                node
                for node in tree.body
                if isinstance(node, ast.FunctionDef) and node.name == entry
            ),
            None,
        )
        if (
            not fn
            or len(fn.args.args) + len(fn.args.posonlyargs) != len(params.split(","))
            or any(d is None for d in fn.args.kw_defaults)
        ):
            raise ValueError(f"{path}: expected def {entry}({params})")
        status = "stub" if _placeholder(fn) else "present"
    return {
        "file": f"extensions/{name}.py",
        "purpose": description,
        "signature": f"{entry}({params})",
        "status": status,
    }


def plan(folder: Path):
    docs = validate(folder)
    board = docs["storyboard"]
    config = docs["production"]
    context = docs["context"]
    clips, reusable = [], set()
    start = board["lead"]
    for beat, shot in zip(docs["story"]["beats"], board["shots"], strict=True):
        end = round(start + shot["seconds"], 6)
        clips.append(
            {
                "start": start,
                "end": end,
                "beat": beat["id"],
                "intent": beat["intent"],
                "text": beat["line"].strip(),
                "evidence": beat["evidence"],
                "visual": shot["visual"],
                "background": shot.get("background", config["background"]),
                "backdrop": shot.get("backdrop", config.get("backdrop", "flat")),
                "camera": shot.get("camera", []),
                "layers": shot["layers"],
                "sound": shot.get("sound", "none"),
                "at": shot.get("at", 0.5),
            }
        )
        reusable.update(
            layer["kind"]
            for layer in shot["layers"]
            if not layer["kind"].startswith("custom:")
        )
        start = round(end + shot["pause"], 6)
    extensions = [
        _extension(folder, name, board["extensions"][name])
        for name in sorted(board.get("extensions", {}))
    ]
    if config["soundtrack"] == "custom":
        extensions.append(
            _extension(
                folder,
                "soundtrack",
                "Write stereo music.wav and foley.wav at 48000 Hz",
                audio=True,
            )
        )
    return {
        "version": 1,
        "title": docs["story"]["title"],
        "context": context,
        "production": config,
        "reference": {"duration": start, "clips": clips},
        "estimated_delta_seconds": round(start - context["target_seconds"], 6),
        "reuse": sorted(reusable),
        "extensions": extensions,
    }


def scaffold(folder: Path):
    """Only declared and missing renderers get stubs. Never edit an existing file."""
    compiled = plan(folder)
    for item in compiled["extensions"]:
        if item["status"] == "missing":
            path = folder / item["file"]
            path.parent.mkdir(exist_ok=True)
            with path.open("x", encoding="utf-8") as stream:
                stream.write(
                    f'def {item["signature"]}:\n    raise NotImplementedError("Implement the requirement in plan.json")\n'
                )
    return plan(folder)


def require_ready(compiled, audio=False):
    blocked = [
        item["file"]
        for item in compiled["extensions"]
        if item["status"] != "present"
        and (audio or item["signature"].startswith("draw"))
    ]
    if blocked:
        raise ValueError(
            f"Implement declared extensions before rendering: {', '.join(blocked)}. See plan.json."
        )
