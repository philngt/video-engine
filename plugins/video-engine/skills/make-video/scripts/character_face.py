"""Landmarks for a drawn head from front to three-quarter view, y down.

Build one Face per actor in cast.py. Pose it from scene code. The result
contains scene points (including quadratic controls), never a stock drawing.
"""
from dataclasses import dataclass
from math import cos, isfinite, pi, sin, sqrt

from character_rig import Anchor


@dataclass(frozen=True)
class Face:
    """Proportions in the neutral head. Width and eye line use head height.
    Jaw, eye spacing, eye width, nose width and mouth width use head width.
    Tilt (outer corner rise) and aperture use eye width. Nose length
    is the fraction of the eye-to-chin distance above the nose base.
    """
    width: float
    jaw: float
    eye_line: float
    spacing: float
    eye_width: float
    tilt: float
    nose_width: float
    mouth_width: float
    aperture: float = .28
    nose_length: float = .36

    def __post_init__(self):
        if not (.5 <= self.width <= 1.2 and .45 <= self.jaw <= 1 and
                .4 <= self.eye_line <= .6 and .12 <= self.eye_width <= .26 and
                self.eye_width < self.spacing <= .66 - self.eye_width and
                -.25 <= self.tilt <= .25 and .1 <= self.nose_width <= .34 and
                .2 <= self.mouth_width <= .52 and
                .16 <= self.aperture <= .4 and .28 <= self.nose_length <= .43):
            raise ValueError("invalid face proportions")

    def pose(self, center, height, *, yaw=0, roll=0, gaze=(0, 0), blink=0,
             brows=(0, 0), smile=0, opening=0, marks=()):
        """Use radians, positive yaw toward screen right. Gaze, brow lift
        and smile are signed [-1,1]. Blink and jaw opening run from 0 to 1.
        Pairs stay in frontal left-to-right order through a turn.
        """
        cx, cy = center
        gx, gy = gaze
        left, right = brows
        if not (all(map(isfinite, (cx, cy, height, roll))) and height > 0 and
                -pi/4 <= yaw <= pi/4 and 0 <= blink <= 1 and 0 <= opening <= 1 and
                all(-1 <= v <= 1 for v in (gx, gy, left, right, smile))):
            raise ValueError("invalid face pose")
        place = Anchor((0, 0), center, roll)
        c, s = cos(yaw), sin(yaw)
        r = self.width / 2
        drop = .055 * opening

        def point(x, y):
            return place((height*x, height*(y-.5)))

        # (level, half width, forward offset) in units of head height,
        # head radius and head radius respectively. Use the same sections
        # for the outline and for foreshortening features inside it.
        rings = ((0, 0, 0), (.065, .66, 0), (.22, .96, 0), (.48, 1, 0),
                 (.69, .93, .05), (.84+.4*drop, self.jaw, .16),
                 (.975+drop, .36*self.jaw, .43), (1+drop, 0, .43))

        def surface(u, y, depth=0):
            for (a, wa, za), (b, wb, zb) in zip(rings, rings[1:]):
                if a <= y <= b:
                    t = (y-a)/(b-a)
                    width = wa + t*(wb-wa)
                    z = za + t*(zb-za)
                    # Elliptical cross-section. Depth in front of the
                    # surface is reserved for the bridge and nose tip.
                    curved = u*c + .83*sqrt(1-u*u)*s
                    return point(r*(width*curved + z*s) + depth*s, y)
            raise ValueError("point outside head")

        def mark(u, v):
            if not (-1 <= u <= 1 and 0 <= v <= 1):
                raise ValueError("invalid facial mark")
            # Hide marks beyond the contour instead of reflecting them.
            if sqrt(1-u*u)*c <= .83*u*s:
                return None
            return surface(u, v)

        def eye(side, lift):
            size = self.width*self.eye_width
            mid = side*self.spacing
            half = side*self.eye_width
            y = self.eye_line
            rise = self.tilt*size/2
            inner = surface(mid-half, y+rise)
            outer = surface(mid+half, y-rise)
            # Both lid curves meet on the same slightly bowed closed lid.
            lower = surface(mid, y+.14*size)
            upper = surface(mid, y+(.14-2*self.aperture*(1-blink))*size)
            brow = y - .43*size
            arch = (surface(mid-half, brow+rise-.23*lift*size),
                    surface(mid, brow-(.18+.12*lift)*size),
                    surface(mid+half, brow-rise))
            # The iris stays put during a blink. Clip it to the lid path.
            offset = .07 - self.aperture/2 + .32*gy*self.aperture
            pupil = surface(mid+.46*gx*self.eye_width,
                            y+(offset-side*.46*gx*self.tilt/2)*size)
            return dict(lids=(inner, upper, outer, lower), brow=arch,
                        iris=None if blink == 1 else pupil, radius=.195*size*height)

        def edge(side):
            return tuple(point((side*w+z*s)*r, y) for y, w, z in rings[1:-1])

        nose_y = self.eye_line + (1-self.eye_line)*self.nose_length
        nose = (surface(0, self.eye_line, .012),
                surface(-self.nose_width, nose_y),
                surface(0, nose_y-.018, .075),
                surface(self.nose_width, nose_y))
        lips = self.eye_line + (1-self.eye_line)*.585
        corner = lips-.032*smile+.22*drop
        mouth = (surface(-self.mouth_width, corner),
                 surface(0, lips+.024*smile),
                 surface(self.mouth_width, corner),
                 surface(0, lips+.024*smile+2*drop))
        return dict(contour=(point(0, 0), *edge(1), point(.43*s*r, 1+drop),
                             *reversed(edge(-1))),
                    eyes=(eye(-1, left), eye(1, right)), nose=nose, mouth=mouth,
                    marks=tuple(mark(*m) for m in marks))
