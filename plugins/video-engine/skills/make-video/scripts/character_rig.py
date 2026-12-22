"""Pure 2D pose geometry. Use scene coordinates (y down), radians, then camera."""

from math import atan2, cos, hypot, isfinite, sin, sqrt
from typing import NamedTuple, Tuple

Point = Tuple[float, float]


def blend_angle(start, end, t):
    """Interpolate over the short arc, even across the ±π boundary."""
    delta = end - start
    return start + t * atan2(sin(delta), cos(delta))


class Anchor(NamedTuple):
    """Rigid transform matching a local contact to one world point."""
    local: Point
    world: Point
    angle: float = 0.0

    def __call__(self, point):
        dx, dy = point[0] - self.local[0], point[1] - self.local[1]
        c, s = cos(self.angle), sin(self.angle)
        return self.world[0] + c * dx - s * dy, self.world[1] + s * dx + c * dy

    def inverse(self, point):
        return Anchor(self.world, self.local, -self.angle)(point)


def grounded(pivot, x, floor, contacts, angle=0.0):
    """Keep pivot.x fixed. Rest the lowest rotated outline on a horizontal support.

    contacts contains (local_center, radius) pairs from the actual silhouette.
    Use zero radius for individual vertices. Solve free limbs afterwards.
    """
    rotated = Anchor(pivot, (x, 0), angle)
    bottoms = []
    for center, radius in contacts:
        if not isfinite(radius) or radius < 0:
            raise ValueError("invalid contact radius")
        bottoms.append(rotated(center)[1] + radius)
    if not bottoms:
        raise ValueError("missing support contacts")
    return Anchor(pivot, (x, floor - max(bottoms)), angle)


class Limb(NamedTuple):
    root: Point
    joint: Point
    tip: Point
    miss: float


def limb(root, target, upper, lower, *, bend, previous=None):
    """Solve a two-bone chain, projecting the tip to its reachable annulus.

    bend=+1 bends down when reaching right, -1 bends up. Supplying the
    previous Limb selects the nearest root-relative joint across a fold.
    Always draw to tip. A positive miss means the target needs restaging.
    """
    if bend not in (-1, 1) or not (0 < upper and 0 < lower and isfinite(upper + lower)):
        raise ValueError("expected positive lengths and bend ±1")
    dx, dy = target[0] - root[0], target[1] - root[1]
    distance = hypot(dx, dy)
    if not isfinite(distance):
        raise ValueError("invalid limb coordinates")
    if previous is not None:
        px = previous.joint[0] - previous.root[0]
        py = previous.joint[1] - previous.root[1]
    if distance == 0:
        # No target direction. Keep the upper bone's orientation, folding
        # the shorter or longer second bone straight back along it.
        ux, uy = 0, bend
        if previous is not None:
            norm = hypot(px, py)
            ux, uy = px / norm, py / norm
        joint = root[0] + upper * ux, root[1] + upper * uy
        tip = root[0] + (upper - lower) * ux, root[1] + (upper - lower) * uy
        return Limb(root, joint, tip, abs(upper - lower))

    ux, uy = dx / distance, dy / distance
    reach = min(upper + lower, max(abs(upper - lower), distance))
    # Project the elbow onto the root–tip axis. The perpendicular has
    # two signs; the nearer solution has positive dot with the old elbow.
    along = (reach + (upper - lower) * (upper + lower) / reach) / 2
    height = sqrt(max(0, (upper - along) * (upper + along)))
    if previous is not None:
        side = ux * py - uy * px
        if abs(side) > upper * 1e-10:
            bend = 1 if side > 0 else -1
    joint = (root[0] + along * ux - bend * height * uy,
             root[1] + along * uy + bend * height * ux)
    tip = root[0] + reach * ux, root[1] + reach * uy
    return Limb(root, joint, tip, abs(reach - distance))


def taper(a, b, r0, r1):
    """Polygon between two disks. Fill this and both disks as one layer."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = hypot(dx, dy)
    if min(r0, r1) <= 0 or not isfinite(length + r0 + r1):
        raise ValueError("invalid contour")
    if length <= abs(r0 - r1):
        return ()  # one disk already contains the other
    ux, uy = dx / length, dy / length
    c = (r0 - r1) / length
    s = sqrt(max(0, 1 - c * c))

    def edge(point, radius, side):
        return (point[0] + radius * (ux * c - side * uy * s),
                point[1] + radius * (uy * c + side * ux * s))

    return edge(a, r0, 1), edge(b, r1, 1), edge(b, r1, -1), edge(a, r0, -1)
