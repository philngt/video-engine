"""Run from the repository root with python3 -m unittest evals.test_grip_checks."""

import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from grip_checks import gaze_hits, hand_signature, staff_gap


class GripCheckTest(unittest.TestCase):
    def test_calibrate_each_hand_and_reject_reflection_at_same_wrist(self):
        wrist, normal = (3, 5, 2), (0, 0, 1)
        a = (wrist, (5, 10, 2), (1, 9, 2), (6, 6, 3), normal)
        b = (wrist, (1, 10, 2), (5, 9, 2), (0, 6, 3), normal)
        self.assertNotEqual(hand_signature(*a), hand_signature(*b))
        self.assertNotEqual(hand_signature(*a), hand_signature(*a[:3], b[3], normal))
        for hand in (a, b):
            for f in range(49):
                theta = f * math.pi / 24
                c, s = math.cos(theta), math.sin(theta)

                def rotate(x, y, z):
                    return z, c*x - s*y, s*x + c*y

                rotated = (rotate(*p) for p in hand[:4])
                points = [(x+15, y-4, z+2) for x, y, z in rotated]
                self.assertEqual(hand_signature(*hand), hand_signature(*points, rotate(*normal)))

    def test_gaze_needs_target_inside_front_of_screen(self):
        screen = dict(center=(10, 2, 6), normal=(0, -2, 0), up=(0, 0, 3),
                      width=4, height=8)
        for x in (9, 11):
            eye = x, -8, 6
            self.assertTrue(gaze_hits(eye, (x + (10-x)*.1, -7, 6), **screen))
            self.assertFalse(gaze_hits(eye, (x+.4, -7, 6), **screen))
            self.assertFalse(gaze_hits(eye, (x, -7, 6.5), **screen))
            self.assertFalse(gaze_hits(eye, (x, -9, 6), **screen))
            self.assertFalse(gaze_hits(eye, (x, -8, 7), **screen))
        self.assertFalse(gaze_hits((10, 8, 6), (10, 7, 6), **screen))
        screen["up"] = (1, 0, 0)
        self.assertTrue(gaze_hits((13, -8, 6), (13, -7, 6), **screen))

    def test_staff_contact_gap_penetration_and_rim(self):
        def gap(x, y, z):
            return staff_gap((x, y, z), 1, (10, 2, 1), (16, 10, 1), 2)

        self.assertAlmostEqual(gap(13, 6, 4), 0)
        self.assertAlmostEqual(gap(13, 6, 3.5), -.5)
        self.assertAlmostEqual(gap(13, 6, 5), 1)
        self.assertAlmostEqual(gap(13, 6, 1), -3)
        self.assertAlmostEqual(gap(16.6, 10.8, 1), 0)
        self.assertAlmostEqual(gap(7.6, -1.2, 6), 4)

    def test_reject_invalid_landmarks_and_geometry(self):
        zero, x, y, z = (0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)
        for thumb in (None, (1, 2), (math.nan, 1, 2), x, zero, (1, 1, 1)):
            with self.assertRaises(ValueError):
                hand_signature(zero, x, y, thumb, z)
        with self.assertRaises(ValueError):
            hand_signature(zero, x, y, (1, 2, 0), (1, 1, 0))
        for pupil, up, width in [(zero, x, 1), (x, z, 1), (x, y, -1)]:
            with self.assertRaises(ValueError):
                gaze_hits(zero, pupil, center=x, normal=z, up=up, width=width, height=1)
        for radius, top in [(-1, x), (math.inf, y), (1, zero)]:
            with self.assertRaises(ValueError):
                staff_gap(y, 1, zero, top, radius)
