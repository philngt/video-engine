"""Articulated 2D hand silhouettes in scene units, y down, angles in radians.

Use one Hand per anatomical side. A free hand follows the wrist. A grasp
defines the wrist from the object, before solving shoulder and elbow.
"""
from dataclasses import dataclass
from math import atan2, cos, hypot, isfinite, pi, sin

from character_rig import Anchor, Point


def _smooth(points, closed=False):
    """Sample a Catmull-Rom curve through outline or centreline controls."""
    p = list(points)
    p = [p[-1], *p, p[0], p[1]] if closed else [p[0], *p, p[-1]]
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for i in range(5):
            t = i / 5
            out.append(tuple(y + .5*t*((z-x) + t*((2*x-5*y+4*z-w) +
                             t*(3*(y-z)+w-x))) for x, y, z, w in zip(a, b, c, d)))
    if not closed:
        out.append(p[-1])
    return tuple(out)


def _digit(*controls, round_base=False):
    """Taper through base, knuckle and pad. Round exposed knuckles on grips."""
    samples = _smooth(controls)
    top, bottom = [], []
    for i, (x, y, r) in enumerate(samples):
        a, b = samples[max(0, i-1)], samples[min(i+1, len(samples)-1)]
        angle = atan2(b[1]-a[1], b[0]-a[0])
        dx, dy = r*sin(angle), -r*cos(angle)
        top.append((x+dx, y+dy))
        bottom.append((x-dx, y-dy))
    cap = [(x+r*cos(angle+t*pi/8), y+r*sin(angle+t*pi/8)) for t in range(-3, 4)]
    root = []
    if round_base:
        (x, y, r), (a, b, _) = samples[:2]
        start = atan2(b-y, a-x)
        root = [(x+r*cos(start+t*pi/8), y+r*sin(start+t*pi/8)) for t in range(5, 12)]
    return tuple(top + cap + bottom[::-1] + root)


@dataclass(frozen=True)
class HandPose:
    wrist: Point
    angle: float
    base: tuple
    fingers: tuple
    thumb: tuple
    # Ordered groups separated by the prop plane. Each group shares an outline.
    behind: tuple
    ahead: tuple
    creases: tuple

    def wrist_turn(self, elbow):
        """Unsigned deviation from the incoming forearm, also across ±pi."""
        dx, dy = self.wrist[0]-elbow[0], self.wrist[1]-elbow[1]
        if not (0 < hypot(dx, dy) < float('inf')):
            raise ValueError("missing forearm direction")
        turn = self.angle - atan2(dy, dx)
        return abs(atan2(sin(turn), cos(turn)))

    def paint(self, draw, skin, *, ink=None, width=1, prop=None):
        """Pillow-like drawing API. prop() paints the held object exactly once."""
        def layer(groups):
            for group in groups:
                if ink is not None:
                    for shape in group:
                        # A thumb grows out of the palm. Do not draw a cut at its root.
                        contour = shape if shape is self.thumb else shape + (shape[0],)
                        draw.line(contour, fill=ink, width=2*width, joint="curve")
                for shape in group:
                    draw.polygon(shape, fill=skin)
        layer(self.behind)
        if prop is not None:
            prop()
        layer(self.ahead)
        if ink is not None:
            for path in self.creases:
                draw.line(path, fill=ink, width=width, joint="curve")


@dataclass(frozen=True)
class Hand:
    """Length from wrist to extended middle fingertip. Side belongs to the actor."""
    side: str
    length: float

    def __post_init__(self):
        if self.side not in ("left", "right") or not 0 < self.length < float("inf"):
            raise ValueError("expected anatomical side and positive hand length")

    def _frame(self, origin, angle, sx=1, sy=1):
        x, y = origin
        if not all(map(isfinite, (x, y, angle))):
            raise ValueError("invalid hand transform")
        frame = Anchor((0, 0), (x, y), angle)

        def place(p):
            return frame((p[0]*sx*self.length, p[1]*sy*self.length))

        def path(points):
            return tuple(map(place, points))
        return place, path

    def pose(self, wrist, angle, *, palm=False, curl=.25, spread=.25, point=0.0):
        """Relax, open, or gradually extend the index while folding the others.

        Back of the right hand with fingers pointing right has the thumb above.
        Turning the palm over reverses that relation, never the actor's side.
        """
        if not all(0 <= v <= 1 for v in (curl, spread, point)):
            raise ValueError("curl, spread and point must be in [0,1]")
        sign = 1 if (self.side == "right") != palm else -1
        place, path = self._frame(wrist, angle, sy=sign)
        base = path(_smooth([(-.15,-.128), (.02,-.125), (.24,-.18), (.45,-.211),
                             (.533,-.145), (.546,.047), (.467,.196), (.285,.195),
                             (.046,.133), (-.15,.128)], True))
        fingers, lines = [], []
        for i, (x, y, size, radius) in enumerate([
                (.50,-.154,.378,.057), (.52,-.047,.435,.058),
                (.49,.056,.39,.054), (.437,.15,.304,.046)]):
            bend = curl*(1-point) + (point if i else 0)
            # Progressively more foreshortening on the ulnar side.
            reach = size*(1-bend*(.52+i*.085))
            fan = (i-1.25)*spread*(1-.85*bend)*.086
            hook = (.04+.023*i)*bend
            shape = _digit((x-.104,y,.99*radius), (x,y,radius),
                           (x+.52*reach,y+fan*.48,radius*.91),
                           (x+reach,y+fan+hook,radius*.79))
            fingers.append(path(shape))
            if i:
                lines.append(path(shape[4:15]))
        thumb = path(_digit((.11,-.073,.064), (.262,-.16,.083),
                            (.384,-.238-.11*spread,.065),
                            (.53-.066*curl,-.276-.176*spread+.057*curl,.05)))
        fingers = tuple(fingers)
        if palm:
            lines.append(path(_smooth([(.14,-.058), (.25,-.032), (.31,-.051), (.39,-.132)])))
        else:
            lines.append(path(_smooth([(.286,-.166), (.365,-.186), (.423,-.203)])))
        return HandPose(place((0, 0)), angle, base, fingers, thumb, (),
                        ((base, *fingers, thumb),), tuple(lines))

    def grip(self, center, radius, *, tilt=0.0, rise=.55):
        """Thumb-up outward grip around a shaft, fingertips facing the viewer.

        center lies on the shaft. tilt is its clockwise rotation from vertical.
        rise is the angle of approach from below in the shaft frame.
        """
        if not (.02 <= radius/self.length <= .16 and 0 <= rise <= 1.23):
            raise ValueError("shaft or approach outside this grip's range")
        sign = 1 if self.side == "left" else -1
        place, path = self._frame(center, tilt, sx=sign)
        r = radius/self.length
        angle = tilt + (0 if sign == 1 else pi) - sign*rise
        wrist = place((-.365*cos(rise), .365*sin(rise)))
        # The wrist extension sits inside the cuff, on the incoming hand axis.
        def heel(x, y):
            return ((x-.365)*cos(rise)+y*sin(rise), -(x-.365)*sin(rise)+y*cos(rise))
        base = path(_smooth([heel(-.15,-.127), heel(.01,-.128), (-.224,-.075),
                             (-.151,-.192), (r+.018,-.198), (r+.084,-.12),
                             (r+.057,.157), (r-.02,.216), (-.106,.223),
                             heel(.01,.128), heel(-.15,.127)], True))
        fingers = []
        for i, (y, end, thickness) in enumerate([
                (-.144,-.044,.057), (-.035,-.083,.06),
                (.067,-.063,.055), (.154,-.015,.046)]):
            # Pads wrap around the front edge toward the heel of the hand.
            x = r + .043 - (.034 if i == 3 else 0)
            fingers.append(path(_digit((x,y-.004,thickness*.93),
                                       (.6*r,y,thickness), (end,y+.013,thickness*.84), round_base=True)))
        thumb = path(_digit((-.162,-.044,.056), (-.133,-.159,.077),
                            (-.057,-.214,.063), (.058,-.169,.054)))
        fingers = tuple(fingers)
        return HandPose(wrist, angle, base, fingers, thumb, ((base,),),
                        tuple((f,) for f in reversed(fingers)) + ((thumb,),), ())

    def phone(self, edge, *, tilt=0.0):
        """Portrait grip on the near side edge of a phone, camera seeing its back.

        For a frontal unmirrored shot the right hand wraps from viewer-left.
        Anchor at the side edge alongside the centre of the four finger pads.
        """
        sign = 1 if self.side == "right" else -1
        place, path = self._frame(edge, tilt, sx=sign)
        base = path(_smooth([(-.082,.545), (-.092,.32), (-.12,.095),
                             (-.088,-.16), (.034,-.196), (.165,.102),
                             (.158,.31), (.185,.545)], True))
        thumb = path(_digit((-.045,.152,.083), (-.02,.012,.077),
                            (.049,-.083,.063), (.164,-.129,.052)))
        fingers = tuple(path(_digit((-.055,y+.031,t*.91), (-.02,y,t),
                                    (.094,y-.006,t*.93), (end,y+.005,t*.81), round_base=True))
                        for y, end, t in [(-.15,.22,.055), (-.041,.264,.056),
                                          (.064,.235,.052), (.158,.153,.044)])
        return HandPose(place((.05,.40)), tilt-pi/2, base, fingers, thumb,
                        ((base, thumb),), tuple((f,) for f in reversed(fingers)), ())
