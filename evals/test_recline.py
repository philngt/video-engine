"""Geometry checks for the side-view sit, recline and return motion."""

import json
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_rig import limited_angle, recline


def wrist_bend(arm):
    x, y = arm["joint"]
    u, v = arm["tip"]
    return abs(math.remainder(arm["angle"] - math.atan2(v-y, u-x), math.tau))


class ReclineTest(unittest.TestCase):
    def test_angle_limit_follows_shortest_arc_across_wrap(self):
        for direction in (-1, 1):
            parent = direction * math.radians(175)
            for limit, expected in [(0, 0), (4, 4), (10, 10), (180, 10)]:
                result = limited_angle(parent, -parent, math.radians(limit))
                delta = math.remainder(result - parent, math.tau)
                self.assertAlmostEqual(delta, direction * math.radians(expected))

    def test_invalid_arguments(self):
        for arg in ("t", "x", "floor", "scale", "breath"):
            for bad in (math.nan, math.inf, -math.inf):
                with self.subTest(arg=arg, bad=bad), self.assertRaises(ValueError):
                    recline(**{"t": .5, arg: bad})
        for arg, bad in [("t", -.1), ("t", 1.1), ("scale", 0), ("scale", -1),
                         ("breath", -1.1), ("breath", 1.1)]:
            with self.subTest(arg=arg, bad=bad), self.assertRaises(ValueError):
                recline(**{"t": .5, arg: bad})
        for args in [(math.inf, 0, 1), (0, math.nan, 1), (0, 0, math.nan),
                     (0, 0, -.1), (0, 0, math.pi+.1)]:
            with self.assertRaises(ValueError):
                limited_angle(*args)

    def test_bones_and_ground_contacts_throughout_motion(self):
        for scale in (.4, 1, 2.5):
            for i in range(121):
                t = i / 120
                x, floor = 53 - i, 200 + i
                with self.subTest(scale=scale, t=t):
                    p = recline(t, x=x, floor=floor, scale=scale, breath=math.cos(math.tau*t))
                    json.dumps(p, allow_nan=False)
                    self.assertAlmostEqual(p["base"][0], x)
                    self.assertAlmostEqual(p["base"][1] + 38*scale, floor)
                    self.assertLessEqual(p["arms"][1]["root"][1] + 38*scale, floor + 1e-7)
                    back_of_head = p["head"][1] + 76*scale
                    self.assertLessEqual(back_of_head, p["pillowTop"] + 1e-7)
                    if p["pillowCompression"] > 0:
                        self.assertAlmostEqual(back_of_head, p["pillowTop"])
                    if t == 1:
                        self.assertAlmostEqual(p["arms"][1]["root"][1] + 38*scale, floor)
                    self.assertGreater(math.dist(*(arm["tip"] for arm in p["arms"])), 25*scale)
                    self.assertLessEqual(abs(math.remainder(p["tilt"] - p["angle"], math.tau)),
                                         math.radians(16))
                    for side, plane in enumerate((floor - 17*scale, floor)):
                        arm, leg = p["arms"][side], p["legs"][side]
                        for chain, upper, lower in [(arm, 92, 85), (leg, 152, 143)]:
                            self.assertAlmostEqual(chain["miss"], 0)
                            self.assertAlmostEqual(math.dist(chain["root"], chain["joint"]), upper*scale)
                            self.assertAlmostEqual(math.dist(chain["joint"], chain["tip"]), lower*scale)
                        self.assertLessEqual(wrist_bend(arm), math.radians(55.1))
                        self.assertLessEqual(arm["joint"][1] + 19*scale, plane + 1e-7)
                        self.assertLessEqual(arm["tip"][1] + 19*scale, plane + 1e-7)
                        self.assertAlmostEqual(leg["floor"], plane)
                        # Rotate the shoe's rounded heel about the ankle in scene coordinates.
                        a = leg["angle"]
                        heel = leg["tip"][1] + (14*math.cos(a) - 8*math.sin(a) + 17)*scale
                        self.assertAlmostEqual(heel, plane)
                        self.assertGreater(math.cos(a), 0)
                        self.assertLess(leg["joint"][1], leg["tip"][1])

    def test_support_transfers_before_pillow_compression(self):
        poses = [recline(i/100) for i in range(101)]
        start, end = poses[0], poses[-1]
        self.assertAlmostEqual(start["pillowCompression"], 0)
        self.assertGreater(end["pillowCompression"], 0)
        self.assertGreater(end["pillowTop"], start["pillowTop"])
        self.assertLess(abs(start["angle"]), math.radians(15))
        self.assertLess(abs(end["angle"] + math.pi/2), math.radians(10))
        inhale, exhale = recline(1, breath=1), recline(1, breath=-1)
        self.assertNotEqual(inhale["arms"][1]["root"], exhale["arms"][1]["root"])
        self.assertEqual(inhale["head"], exhale["head"])
        for p in poses:
            self.assertTrue(0 <= p["pillowCompression"] <= 1)
            if p["pillowCompression"] > 0:
                self.assertAlmostEqual(p["arms"][1]["joint"][1] + 19, 0)
        for b in (-1, 0, 1):
            p = recline(1, breath=b)
            far, near = p["legs"]
            self.assertGreater(far["tip"][0] - near["tip"][0], 70)
            self.assertGreater(far["joint"][1] - near["joint"][1], 50)
            self.assertLess(wrist_bend(p["arms"][1]), math.radians(3))

    def test_progress_and_brace_stay_normalized_near_endpoints(self):
        # Sample both sides of the transition into full forearm support.
        low, high = 0.0, 1.0
        for _ in range(40):
            mid = (low + high) / 2
            if recline(mid)["arms"][1]["brace"] < 1:
                low = mid
            else:
                high = mid
        for d in (0, 1e-12, 1e-9, 1e-6):
            for t in (d, low-d, high+d, 1-d):
                with self.subTest(t=t):
                    p = recline(t)
                    self.assertTrue(0 <= p["q"] <= 1)
                    self.assertTrue(0 <= p["arms"][1]["brace"] <= 1)

    def test_pose_follows_the_moving_surface_at_any_scale(self):
        for t in (0, .41, .83, 1):
            p = recline(t, breath=.6)
            q = recline(t, breath=.6, x=-120, floor=245, scale=1.75)
            for point in ("base", "head", "neck"):
                self.assertAlmostEqual(q[point][0], -120 + 1.75*p[point][0])
                self.assertAlmostEqual(q[point][1], 245 + 1.75*p[point][1])
            self.assertAlmostEqual(q["pillowTop"], 245 + 1.75*p["pillowTop"])
            self.assertAlmostEqual(q["pillowCompression"], p["pillowCompression"])

    def test_continuous_return_and_random_access(self):
        samples = [recline(i/240) for i in range(241)]
        for i in list(range(240, -1, -1)) + [9, 173, 0, 127]:
            self.assertEqual(recline(i/240), samples[i])
        for a, b in zip(samples, samples[1:]):
            self.assertLess(math.dist(a["head"], b["head"]), 6)
            self.assertLess(abs(b["pillowTop"] - a["pillowTop"]), 4)
            for part in ("arms", "legs"):
                for prev, cur in zip(a[part], b[part]):
                    for point in ("root", "joint", "tip"):
                        self.assertLess(math.dist(prev[point], cur[point]), 7)
                    self.assertLess(abs(math.remainder(cur["angle"] - prev["angle"], math.tau)),
                                    math.radians(7))


if __name__ == "__main__":
    unittest.main()
