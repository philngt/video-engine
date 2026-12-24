"""Run from the repository root with python3 -m unittest evals.test_arm."""

import math
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_rig import arm_pose, Limb, tailored_sleeve


class ArmTest(unittest.TestCase):
    def test_staff_grip_mirrors_both_elbow_and_fold(self):
        def held(sign):
            return arm_pose((0, 0), (sign*65, 18), 74, 69, pole=(sign*12, 84))

        left, right = held(-1), held(1)
        for pose in (left, right):
            self.assertEqual(pose.miss, 0)
            self.assertGreater(pose.joint[1], pose.tip[1])
            self.assertAlmostEqual(math.dist(pose.root, pose.joint), 74)
            self.assertAlmostEqual(math.dist(pose.joint, pose.tip), 69)
        a, b = [tailored_sleeve(pose, (19, 16, 10)) for pose in (left, right)]
        self.assertTrue(a.crease)
        for p, q in zip(a.crease, b.crease):
            self.assertAlmostEqual(p[0], -q[0])
            self.assertAlmostEqual(p[1], q[1])

    def test_previous_elbow_prevents_branch_flip_across_pole(self):
        pose = None
        for x in range(-18, 19):
            pose = arm_pose((0, 0), (x, 82), 62, 56, pole=(0, 40), previous=pose)
            self.assertGreater(pose.joint[0], 0)
            self.assertEqual(pose.miss, 0)

    def test_unreachable_and_cramped_targets_restage_instead_of_fusing(self):
        for wrist in ((0, 0), (4, 6), (16, 28), (100, 0), (210, 60)):
            pose = arm_pose((0, 0), wrist, 80, 72, pole=(22, 80), max_flex=math.radians(140))
            reach = math.dist(pose.root, pose.tip)
            self.assertAlmostEqual(math.dist(pose.root, pose.joint), 80)
            self.assertAlmostEqual(math.dist(pose.joint, pose.tip), 72)
            self.assertAlmostEqual(pose.miss, math.dist(pose.tip, wrist))
            self.assertEqual(pose.miss == 0, wrist == (100, 0))
            self.assertGreaterEqual(reach**2, 80**2 + 72**2 + 2*80*72*math.cos(math.radians(140)) - 1e-8)

    def test_fold_reveals_forearm_and_cuff_stays_perpendicular(self):
        lengths = []
        for degrees in (0, 45, 90, 120, 145, 150):
            angle = math.radians(degrees)
            axis = math.cos(angle), math.sin(angle)
            tip = (80*axis[0], 80*axis[1])
            pose = Limb((-84, 0), (0, 0), tip, 0)
            cloth = tailored_sleeve(pose, (20, 17, 12), cuff=.22, inset=.1)
            p, q = cloth.edge
            self.assertAlmostEqual(math.dist(p, q), 24)
            for point in (p, q):
                self.assertAlmostEqual(sum(a*b for a, b in zip(point, axis)), 72)
            self.assertTrue(set(cloth.edge) <= set(cloth.cuff) <= set(cloth.forearm))
            self.assertEqual(bool(cloth.crease), degrees > 0)
            if cloth.crease:
                self.assertTrue(all(axis[0]*y - axis[1]*x > 0 for x, y in cloth.crease))
                lengths.append(math.dist(cloth.crease[0], cloth.crease[-1]))
        self.assertTrue(all(b > a for a, b in zip(lengths, lengths[1:])))

    def test_external_ink_under_fill_and_open_fold(self):
        pose = arm_pose((0, 0), (62, 54), 82, 74, pole=(12, 80))
        draw = Mock()
        cloth = tailored_sleeve(pose._asdict(), (18, 14, 10))
        cloth.fill(draw, "silk", trim="gold", ink="black", width=2)
        self.assertEqual([args[0] for _, args, _ in draw.mock_calls],
                         [cloth.upper + cloth.upper[:1], cloth.forearm + cloth.forearm[:1],
                          cloth.upper, cloth.forearm, cloth.crease, cloth.cuff, cloth.cuff + cloth.cuff[:1]])
        self.assertEqual(tailored_sleeve(pose, (18, 14, 10), cuff=0).cuff, ())

    def test_bad_dimensions_and_poles(self):
        for options in [dict(pole=(0, 0)), dict(pole=(0, math.nan)), dict(pole=(3, 8), max_flex=4)]:
            with self.assertRaises(ValueError):
                arm_pose((0, 0), (30, 50), 60, 54, **options)
        pose = arm_pose((0, 0), (45, 28), 48, 40, pole=(9, 35))
        for options in [dict(inset=-.1), dict(cuff=math.nan), dict(inset=.5, cuff=.5)]:
            with self.assertRaises(ValueError):
                tailored_sleeve(pose, (10, 8, 6), **options)
        with self.assertRaises(ValueError):
            tailored_sleeve(pose._replace(tip=pose.joint), (10, 8, 6))


if __name__ == "__main__":
    unittest.main()
