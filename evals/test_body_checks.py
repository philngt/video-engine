"""Run with python3 -m unittest evals.test_body_checks from the repository root."""
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from body_checks import measure_pose


class BodyCheckTest(unittest.TestCase):
    def test_rotated_limbs_keep_each_actors_own_lengths(self):
        bones = (("hip", "knee"), ("knee", "ankle"))
        for thigh, shin in ((58, 41), (64, 65)):
            rest = {"hip": (0, 0), "knee": (0, thigh), "ankle": (0, thigh + shin)}
            for i in range(65):
                a = i * math.pi / 32
                pose = {"ankle": (10, 40), "knee": (10, 40 - shin),
                        "hip": (10 + thigh*math.sin(a), 40 - shin - thigh*math.cos(a))}
                report = measure_pose(rest, pose, iter(bones), planted={"ankle": (10, 40)})
                self.assertFalse(report.missing)
                self.assertEqual(report.contacts["ankle"], (0, 0))
                for bone in bones:
                    self.assertAlmostEqual(report.stretch[bone], 0)

    def test_segments_can_stretch_and_shrink_despite_a_fixed_wrist(self):
        rest = {"shoulder": (0, 0, 0), "elbow": (0, 0, 6), "wrist": (0, 0, 10)}
        pose = dict(rest, elbow=(0, 0, 9))
        bones = (("shoulder", "elbow"), ("elbow", "wrist"))
        report = measure_pose(rest, pose, bones)
        self.assertAlmostEqual(report.stretch[bones[0]], .5)
        self.assertAlmostEqual(report.stretch[bones[1]], -.75)

    def test_transfer_plant_and_free_foot(self):
        pose = {"left": (3, 95), "right": (37, 100)}
        self.assertFalse(measure_pose({}, pose).contacts)
        left = measure_pose({}, pose, planted={"left": (0, 100)})
        self.assertEqual(left.contacts, {"left": (3, 5)})
        right = measure_pose({}, pose, planted={"right": (37, 100)})
        self.assertEqual(right.contacts, {"right": (0, 0)})
        pose["right"] = (37, 102)
        sunk = measure_pose({}, pose, planted={"right": (37, 100)})
        self.assertEqual(sunk.contacts["right"].lift, -2)

    def test_blender_z_up_and_tilted_support(self):
        pose = {"heel": (3, 4, 7)}
        anchor = {"heel": (0, 0, 1)}
        report = measure_pose({}, pose, planted=anchor)
        self.assertEqual(report.contacts["heel"], (5, 6))
        tilted = measure_pose({}, pose, planted=anchor, up=(6, 8, 0))
        self.assertAlmostEqual(tilted.contacts["heel"].slip, 6)
        self.assertAlmostEqual(tilted.contacts["heel"].lift, 5)

    def test_missing_never_means_zero_and_checks_are_independent(self):
        rest = {"hip": (0, 0), "knee": (0, 6)}
        pose = {"hip": (0, 0), "knee": (0, 6), "heel": None, "toe": (4, 10)}
        report = measure_pose(rest, pose, [("hip", "knee"), ("knee", "toe")],
                              planted={"heel": (0, 10), "toe": (4, 10)})
        self.assertEqual(report.missing, {"heel", "toe"})
        self.assertEqual(report.contacts, {"toe": (0, 0)})
        self.assertEqual(report.stretch, {("hip", "knee"): 0})

    def test_invalid_or_mixed_landmarks_cannot_pass(self):
        with self.assertRaises(ValueError):
            measure_pose({"a": (1, 1), "b": (1, 1)}, {}, [("a", "b")])
        for point in [(1,), (math.nan, 1), (1, math.inf), (0, 0, 1), "ab"]:
            with self.assertRaises(ValueError):
                measure_pose({}, {"heel": point}, planted={"heel": (0, 0)})
        for up in [(0, 0), (0, 0, 1)]:
            with self.assertRaises(ValueError):
                measure_pose({}, {"heel": (1, 3)}, planted={"heel": (1, 3)}, up=up)
