"""Regression checks for the front-to-three-quarter face rig."""
from dataclasses import replace
import json
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_face import Face
from character_rig import Anchor


LONG = Face(.69, .64, .48, .39, .195, -.08, .16, .34, .245, .402)
BROAD = Face(.855, .86, .54, .44, .165, .12, .236, .386, .34, .315)


class FaceTest(unittest.TestCase):
    def test_actors_differ_without_hair_or_accessories(self):
        for yaw in (-.75, 0, .75):
            a, b = [face.pose((0, 0), 100, yaw=yaw) for face in (LONG, BROAD)]
            for key in ("contour", "eyes", "nose", "mouth"):
                self.assertNotEqual(a[key], b[key])
            self.assertGreater(b["eyes"][0]["lids"][0][1], a["eyes"][0]["lids"][0][1])
            self.assertLess(math.dist(a["contour"][5], a["contour"][-5]),
                            math.dist(b["contour"][5], b["contour"][-5]))

    def test_turn_preserves_sides_and_foreshortens_far_eye(self):
        for i in range(-45, 46):
            yaw = math.radians(i)
            face = LONG.pose((0, 0), 100, yaw=yaw, marks=[(-.9, .64), (.9, .64)])
            json.dumps(face, allow_nan=False)
            a, b = [eye["lids"] for eye in face["eyes"]]
            self.assertLess(a[2][0], a[0][0])
            self.assertLess(a[0][0], b[0][0])
            self.assertLess(b[0][0], b[2][0])
            if i:
                self.assertGreater(i * (math.dist(a[0], a[2])-math.dist(b[0], b[2])), 0)
                self.assertIsNotNone(face["marks"][0 if i > 0 else 1])
            if abs(i) == 45:
                self.assertIsNone(face["marks"][1 if i > 0 else 0])

    def test_lids_hide_iris_and_expression_does_not_move_skull(self):
        base = BROAD.pose((0, 0), 100)
        for i in range(11):
            t = i / 10
            frame = BROAD.pose((0, 0), 100, gaze=(t, -t), blink=t, brows=(t, -t), smile=t)
            self.assertEqual(frame["contour"], base["contour"])
            self.assertEqual(frame["nose"], base["nose"])
            for eye, neutral in zip(frame["eyes"], base["eyes"]):
                self.assertEqual(eye["lids"][::2], neutral["lids"][::2])
                if i == 10:
                    self.assertIsNone(eye["iris"])
                    self.assertEqual(eye["lids"][1], eye["lids"][3])
                elif i:
                    self.assertGreater(eye["iris"][0], neutral["iris"][0])
                    self.assertLess(eye["iris"][1], neutral["iris"][1])
        self.assertLess(frame["mouth"][0][1], base["mouth"][0][1])
        self.assertLess(frame["eyes"][0]["brow"][0][1], base["eyes"][0]["brow"][0][1])
        self.assertGreater(frame["eyes"][1]["brow"][0][1], base["eyes"][1]["brow"][0][1])
        talking = BROAD.pose((0, 0), 100, opening=1)
        self.assertGreater(talking["mouth"][3][1], talking["mouth"][1][1])
        self.assertGreater(talking["contour"][7][1], base["contour"][7][1])
        self.assertEqual(talking["eyes"], base["eyes"])

    def test_roll_scale_and_translation_track_the_head(self):
        options = dict(yaw=.53, marks=[(.5, .52)], opening=.75, brows=(.5, -.6))
        a = LONG.pose((0, 0), 1, **options)
        b = LONG.pose((140, 223), 220, roll=1.37, **options)
        anchor = Anchor((0, 0), (140, 223), 1.37)

        def points(frame):
            for key in ("contour", "nose", "mouth", "marks"):
                yield from frame[key]
            for eye in frame["eyes"]:
                yield from eye["lids"]
                yield from eye["brow"]
                yield eye["iris"]

        for (x, y), point in zip(points(a), points(b)):
            self.assertLess(math.dist(anchor((220*x, 220*y)), point), 1e-9)

    def test_invalid_dimensions_and_unsupported_profile(self):
        for change in (dict(width=0), dict(spacing=.1), dict(jaw=math.nan), dict(aperture=.5)):
            with self.assertRaises(ValueError):
                replace(LONG, **change)
        for options in (dict(blink=1.5), dict(yaw=math.pi/2), dict(gaze=(0, math.nan)),
                        dict(roll=math.inf), dict(marks=[(1.01, 0)]), dict(brows=(2, 0))):
            with self.assertRaises(ValueError):
                LONG.pose((0, 0), 100, **options)


if __name__ == "__main__":
    unittest.main()
