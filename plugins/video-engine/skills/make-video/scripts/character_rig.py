"""Pure 2D pose geometry. Use scene coordinates (y down), radians, then camera."""

from math import atan2, cos, hypot, isfinite, pi, sin, sqrt, tanh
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


def support_gap(transform, floor, contacts):
    """Vertical clearance of one outline. Negative means penetration.

    Call separately for each weight-bearing part and its own support plane.
    """
    gaps = []
    for center, radius in contacts:
        if not isfinite(radius) or radius < 0:
            raise ValueError("invalid contact radius")
        gaps.append(floor - (transform(center)[1] + radius))
    if not gaps or not all(map(isfinite, gaps)):
        raise ValueError("missing or invalid support contacts")
    return min(gaps)


def grounded(pivot, x, floor, contacts, angle=0.0):
    """Keep pivot.x fixed. Rest the lowest rotated outline on a horizontal support.

    contacts contains (local_center, radius) pairs from the actual silhouette.
    Use zero radius for individual vertices. Solve free limbs afterwards.
    """
    rotated = Anchor(pivot, (x, 0), angle)
    return Anchor(pivot, (x, support_gap(rotated, floor, contacts)), angle)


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


class Sleeve(NamedTuple):
    bridges: Tuple[Tuple[Point, ...], ...]
    disks: Tuple[Tuple[Point, float], ...]

    def fill(self, draw, color):
        """Fill one opaque layer or mask with a Pillow-compatible drawing API."""
        for shape in self.bridges:
            draw.polygon(shape, fill=color)
        for (x, y), r in self.disks:
            draw.ellipse((x-r, y-r, x+r, y+r), fill=color)


def sleeve(chain, radii, *, expand=0.0, fullness=(0.0, 0.0)):
    """Union of tapered spans, including at a full fold. Never stroke each part.

    Supply a Limb or one arm/leg from recline(), and three endpoint radii.
    Optional fullness adds volume a third of the way along each bone.
    Fill an expanded copy first for a continuous exterior outline.
    """
    if isinstance(chain, dict):
        points = chain["root"], chain["joint"], chain["tip"]
    else:
        points = chain.root, chain.joint, chain.tip
    start, middle, end = radii
    upper, lower = fullness
    if not (min(start, middle, end) > 0 and min(upper, lower, expand) >= 0 and
            all(map(isfinite, (start, middle, end, upper, lower, expand)))):
        raise ValueError("invalid sleeve dimensions")

    # Dilation distributes over the union. Adding the same width to every
    # radius preserves the tangent directions, even where the spans overlap.
    disks = [(points[0], start + expand)]
    for b, radius, extra in zip(points[1:], (middle, end), (upper, lower)):
        a, r = disks[-1]
        radius += expand
        if extra:
            disks.append((_mix(a, b, 1/3), (2*r + radius)/3 + extra))
        disks.append((b, radius))
    bridges = []
    for (a, r0), (b, r1) in zip(disks, disks[1:]):
        shape = taper(a, b, r0, r1)
        if shape:  # One disk may already contain its neighbor.
            bridges.append(shape)
    return Sleeve(tuple(bridges), tuple(disks))


def limited_angle(parent, desired, limit):
    """Restrict a wrist, neck or other child to ±limit around its parent."""
    if not all(map(isfinite, (parent, desired, limit))) or not 0 <= limit <= pi:
        raise ValueError("invalid joint limit or angle")
    delta = desired - parent
    turn = atan2(sin(delta), cos(delta))
    return parent + max(-limit, min(limit, turn))


def _ease(t):
    t = max(0.0, min(1.0, t))
    if t > .5:
        return 1 - _ease(1 - t)  # Avoid overshoot from cancellation near 1.
    return t*t*t * (10 + t * (6*t - 15))


def _mix(a, b, t):
    return tuple(u + (v-u)*t for u, v in zip(a, b))


def _offset(point, dx, dy):
    return point[0] + dx, point[1] + dy


def braced_arm(shoulder, wrist, upper, lower, *, floor, radius, weight, facing=1):
    """Blend a free wrist target into a flat supported forearm.

    At weight 1 the elbow and wrist must be able to reach floor - radius.
    For a left-facing character use facing=-1. Check intermediate poses
    against the drawn outline, as the supplied free target can be anywhere.
    """
    if (facing not in (-1, 1) or not 0 <= weight <= 1 or
            not all(map(isfinite, (floor, radius, upper, lower))) or
            radius < 0 or upper <= 0 or lower <= 0):
        raise ValueError("invalid arm support")
    drop = floor - radius - shoulder[1]
    if drop < 0 or (weight == 1 and drop > upper):
        raise ValueError("shoulder cannot support a flat forearm")
    # Approach the mat without locking the elbow when it is still too far
    # away. Once in range the elbow and wrist share the support plane.
    margin = upper * min(.16, 2*(1-weight))
    if margin and drop > upper - margin:
        soft = .8 * margin
        drop = upper - margin + soft*tanh((drop-upper+margin)/soft)
    reach = sqrt(max(0, upper**2 - drop**2)) + lower
    target = _offset(shoulder, facing*reach, drop)
    return limb(shoulder, _mix(wrist, target, weight), upper, lower, bend=facing)


def recline(t, *, x=0.0, floor=0.0, scale=1.0, breath=0.0):
    """Side-view sitting (0) to resting (1). Reverse t to sit back up.

    Supply linear progress, hip x, near support y, a uniform scale and a
    signed breathing signal. Returns JSON-ready scene coordinates. Both
    limb arrays are in painter's order (far, near). Angles are radians.
    Dimensions below belong to this example rig, independent of the camera.
    """
    if (not all(map(isfinite, (x, floor, scale, t, breath))) or
            not 0 <= t <= 1 or not -1 <= breath <= 1 or scale <= 0):
        raise ValueError("invalid recline time, breath or placement")

    # Solve at unit scale about the weight-bearing hip before translating.
    hip_radius, elbow_radius = 38, 19
    mat = hip_radius
    upper, forearm = 92, 85
    thigh, shin = 152, 143

    def world(point):
        return x + scale*point[0], floor + scale*(point[1] - mat)

    def chain(part, angle):
        return dict(root=world(part.root), joint=world(part.joint), tip=world(part.tip),
                    angle=angle, miss=scale*part.miss)

    q = _ease(t)
    angle = blend_angle(.075, -pi/2, q) + .013*breath*(1-q)
    body = grounded((0, 0), 0, mat, [((0, 0), hip_radius), ((0, -136), 38)], angle)
    # The back and hip meet the mat together. Move the chest with breathing,
    # without rocking the head or planted heel off their supports.
    neck = body((17.5*q, -161 - 1.2*breath*(1-q)))
    tilt = limited_angle(angle, angle + .066 + .102*q + .12*sin(pi*q), pi/12)
    head = Anchor((0, 78), neck, angle + .085 + .57*q)((0, 0))
    nape = Anchor((0, 0), head, tilt)((-38*q, 20*q))
    # The back of this head has a 76-unit radius. Deform the pillow only
    # after contact, and expand it again as the weight comes off.
    top = max(mat-64, head[1]+76)
    compression = (top - (mat-64)) / 40

    arms, legs = [], []
    for near in (False, True):
        # Flat planted shoe in front, rolling heel on the more distant plane.
        plane = mat if near else mat-17
        ankle_x = 180 if near else 241 + 49*q
        shoe = 0 if near else blend_angle(-.46, -1.14, q)
        ankle = grounded((0, 0), ankle_x, plane, [((-8, 14), 17)], shoe).world
        leg = limb((0, 0) if near else (-3, -14), ankle, thigh, shin, bend=-1)
        legs.append(dict(chain(leg, shoe), floor=world((0, plane))[1]))

        shoulder = body((-5*(1-q) if near else 21+7*q, -136 - 1.4*breath))
        # Leave the knee before the torso settles. Stagger the two hands
        # so the far one passes behind the body rather than through the lap.
        r = _ease(t/.84 if near else (t-.05)/.86)
        brace = _ease((q-.18)/.63) if near else 0.0
        if near:
            knee = _offset(leg.joint, 1, -26)
            rest = _mix(body((61, -48)), _offset(shoulder, 172, 30), _ease(q))
            wrist = _offset(_mix(knee, rest, r), 5*sin(pi*r), -14*sin(pi*r))
            arm = braced_arm(shoulder, wrist, upper, forearm, floor=mat,
                             radius=elbow_radius, weight=brace)
        else:
            knee = _offset(leg.joint, -20, -2)
            rest = _mix(body((58, -19)), body((38, 32)), _ease(q))
            sweep = _ease((q-.04)/.30) * (1-_ease((q-.47)/.36))
            wrist = _offset(_mix(knee, rest, r), -8*sin(pi*r)-50*sweep,
                            -39*sin(pi*r)+12*sweep)
            arm = limb(shoulder, wrist, upper, forearm, bend=1)
        direction = atan2(arm.tip[1]-arm.joint[1], arm.tip[0]-arm.joint[0])
        hand = limited_angle(direction, blend_angle(.27, 0 if near else .20, r), .96)
        arms.append(dict(chain(arm, hand), brace=brace))

    return dict(q=q, angle=angle, base=world(body.world), neck=world(neck),
                head=world(head), nape=world(nape), tilt=tilt, breath=breath,
                arms=arms, legs=legs, pillowTop=world((0, top))[1],
                pillowCompression=compression)
