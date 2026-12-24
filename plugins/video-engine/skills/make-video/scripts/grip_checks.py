"""Optional 3D measurements on evaluated scene landmarks, before camera projection."""

from math import hypot, isfinite


def _vector(v):
    try:
        x, y, z = v
        if all(isfinite(t) for t in (x, y, z)):
            return x, y, z
    except (TypeError, ValueError):
        pass
    raise ValueError("expected a finite 3D vector")


def _add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def _sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def _scale(v, s):
    return tuple(x * s for x in v)


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _unit(v):
    length = hypot(*v)
    if length == 0 or not isfinite(length):
        raise ValueError("missing direction")
    return tuple(x / length for x in v)


def _perpendicular(a, b):
    x, y, z = _unit(a)
    u, v, w = _unit(b)
    cross = y*w-z*v, z*u-x*w, x*v-y*u
    if hypot(*cross) < 1e-6:
        raise ValueError("ambiguous local frame")
    return _unit(cross)


def hand_signature(wrist, index_base, little_base, thumb_base, palm_normal):
    """Compare these signs to the approved pose for this anatomical hand.

    Use knuckle positions, the thumb root, and an independently measured
    outward normal on the palm side. A normal derived from the same knuckles
    would also reverse under reflection and conceal the mirrored hand.
    """
    w, i, p, t, n = map(_vector, (wrist, index_base, little_base, thumb_base, palm_normal))
    if len({w, i, p, t}) < 4:
        raise ValueError("coincident hand landmarks")
    axis = _sub(_scale(_add(i, p), .5), w)
    across = _perpendicular(n, axis)

    def side(v):
        projection = _dot(across, _unit(v))
        if abs(projection) < 1e-6:
            raise ValueError("ambiguous hand landmarks")
        return 1 if projection > 0 else -1

    return side(_sub(i, p)), side(_sub(t, w))


def gaze_hits(eye, pupil, *, center, normal, up, width, height):
    """Does the eye-to-pupil ray hit the front of a finite rectangular screen?"""
    if not all(isinstance(v, (int, float)) and isfinite(v) and v > 0 for v in (width, height)):
        raise ValueError("invalid screen dimensions")
    eye, pupil, center, normal, up = map(_vector, (eye, pupil, center, normal, up))
    n = _unit(normal)
    right = _perpendicular(up, n)
    vertical = _perpendicular(n, right)
    direction = _unit(_sub(pupil, eye))
    offset = _sub(eye, center)
    distance, approach = _dot(offset, n), -_dot(direction, n)
    if distance <= 0 or approach <= 0:
        return False
    hit = _add(offset, _scale(direction, distance / approach))
    return abs(_dot(hit, right)) <= width / 2 and abs(_dot(hit, vertical)) <= height / 2


def staff_gap(fingertip, tip_radius, base, top, staff_radius):
    """Signed clearance of a fingertip sphere to a cylindrical shaft with flat ends."""
    if not (all(isinstance(v, (int, float)) and isfinite(v) for v in (tip_radius, staff_radius))
            and tip_radius >= 0 and staff_radius > 0):
        raise ValueError("invalid radii")
    fingertip, base, top = map(_vector, (fingertip, base, top))
    shaft = _sub(top, base)
    axis = _unit(shaft)
    delta = _sub(fingertip, base)
    z = _dot(axis, delta)
    radial = hypot(*_sub(delta, _scale(axis, z))) - staff_radius
    axial = max(-z, z - hypot(*shaft))
    # Outside a rim the nearest point lies on the circular edge.
    outside = hypot(max(radial, 0), max(axial, 0))
    return outside + min(max(radial, axial), 0) - tip_radius
