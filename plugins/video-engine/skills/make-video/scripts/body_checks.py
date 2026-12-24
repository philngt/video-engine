"""Check one actor's evaluated 2D or 3D scene landmarks before camera projection."""

from math import dist, hypot, isfinite
from typing import Dict, FrozenSet, NamedTuple, Tuple


class Contact(NamedTuple):
    slip: float  # Distance along the support plane, in scene units.
    lift: float  # Signed distance above the support plane.


class Measurements(NamedTuple):
    stretch: Dict[Tuple[str, str], float]
    contacts: Dict[str, Contact]
    missing: FrozenSet[str]


def _point(value):
    try:
        p = tuple(value)
        if len(p) in (2, 3) and all(isfinite(x) for x in p):
            return p
    except (TypeError, OverflowError):
        pass
    raise ValueError("expected a finite 2D or 3D landmark")


def measure_pose(rest, pose, bones=(), *, planted=None, up=None):
    """Measure signed fractional changes in rigid bones and planted point drift.

    rest and pose map landmark names to points. bones lists name pairs from the
    approved actor. planted maps only currently fixed contacts to independent
    support points in the same frame. Default up is -Y in 2D and +Z in 3D.

    An absent or None point skips just the affected measurements and is listed
    in missing. A missing measurement must never count as a zero error.
    """
    if planted is None:
        planted = {}
    bones = tuple((a, b) for a, b in bones)
    endpoints = {key for bone in bones for key in bone}
    missing = set()
    dimensions = set()

    def collect(source, keys):
        points = {}
        for name in keys:
            value = source.get(name)
            if value is None:
                missing.add(name)
            else:
                points[name] = _point(value)
                dimensions.add(len(points[name]))
        return points

    neutral = collect(rest, endpoints)
    current = collect(pose, endpoints.union(planted))
    targets = collect(planted, planted)
    if up is not None:
        up = _point(up)
        dimensions.add(len(up))
    else:
        up = (0, 0, 1) if 3 in dimensions else (0, -1)
    if len(dimensions) > 1:
        raise ValueError("use one coordinate space before projection")
    length = hypot(*up)
    if not 0 < length < float("inf"):
        raise ValueError("invalid support normal")
    normal = tuple(v / length for v in up)

    stretch = {}
    for a, b in bones:
        if a not in neutral or b not in neutral:
            continue
        expected = dist(neutral[a], neutral[b])
        if expected == 0 or not isfinite(expected):
            raise ValueError(f"invalid rest length for {a} to {b}")
        if a in current and b in current:
            change = dist(current[a], current[b]) / expected - 1
            if not isfinite(change):
                raise ValueError("invalid length change")
            stretch[a, b] = change

    contacts = {}
    for name, target in targets.items():
        if name not in current:
            continue
        delta = tuple(x-y for x, y in zip(current[name], target))
        lift = sum(d*n for d, n in zip(delta, normal))
        slip = hypot(*(d-lift*n for d, n in zip(delta, normal)))
        if not isfinite(lift) or not isfinite(slip):
            raise ValueError("invalid contact displacement")
        contacts[name] = Contact(slip, lift)
    return Measurements(stretch, contacts, frozenset(missing))
