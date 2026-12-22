"""Run from the repository root with python3 -m unittest evals.test_character_rig."""

import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_rig import Anchor, blend_angle, braced_arm, grounded, limb, support_gap, taper


class CharacterRigTest(unittest.TestCase):
    def assertBones(self, pose, upper, lower):
        self.assertAlmostEqual(math.dist(pose.root, pose.joint), upper)
        self.assertAlmostEqual(math.dist(pose.joint, pose.tip), lower)

    def test_reachable_grip_and_too_far_or_too_near(self):
        for upper, lower in ((20, 14), (14, 20), (17, 17)):
            for d in (0, 0.25, 6, 22, 34, 70):
                target = (3, 4 + d)
                pose = limb((3, 4), target, upper, lower, bend=-1)
                self.assertBones(pose, upper, lower)
                self.assertAlmostEqual(pose.miss, max(abs(upper-lower)-d, 0, d-34))
                self.assertAlmostEqual(math.dist(target, pose.tip), pose.miss)

    def test_fold_through_moving_shoulder_without_elbow_flip(self):
        for side in (1, -1):
            previous = None
            for x in range(10, -11, -1):
                shoulder = (90, 30 + x)
                pose = limb(shoulder, (90+x, 30+x), 10, 10, bend=side, previous=previous)
                self.assertBones(pose, 10, 10)
                self.assertGreater(side * (pose.joint[1] - shoulder[1]), 8)
                self.assertEqual(pose.miss, 0)
                previous = pose

    def test_rotating_prop_never_slips_from_grip(self):
        for i in range(61):
            t = i / 60
            hand = limb((14, 21), (20 + 6*t, 29), 9, 8, bend=1).tip
            prop = Anchor((5, 0), hand, math.pi*t)
            center = prop((0, 0))
            self.assertAlmostEqual(math.dist(center, hand), 5)
            self.assertEqual(prop((5, 0)), hand)
            self.assertAlmostEqual(math.dist(prop.inverse(center), (0, 0)), 0)
            if i == 30:
                self.assertAlmostEqual(center[1], hand[1] - 5)
        mid = blend_angle(math.radians(170), math.radians(-170), 0.5)
        self.assertAlmostEqual(mid, math.pi)

    def test_sitting_to_lying_on_moving_support(self):
        hip, shoulder, head = (0, 0), (0, -46), (4, -74)
        outline = [(hip, 14), (shoulder, 14), (head, 18)]
        for i in range(61):
            x, y = 100 + i, 170 - i
            body = grounded(hip, x, y, outline, -math.pi * i / 120)
            bottoms = [body(p)[1] + r for p, r in outline]
            self.assertAlmostEqual(max(bottoms), y)
            self.assertAlmostEqual(body(hip)[0], x)
            self.assertAlmostEqual(bottoms[0], y)
            if i == 60:
                self.assertAlmostEqual(bottoms[2], y)
            leg = limb(body(hip), (x+73, y-7), 42, 40, bend=-1)
            self.assertBones(leg, 42, 40)
            self.assertAlmostEqual(leg.tip[1] + 7, y)
            self.assertAlmostEqual(leg.tip[0] - x, 73)
            self.assertLess(leg.joint[1] + 9, y)
            arm = limb(body(shoulder), body((28, -21)), 26, 23, bend=1)
            self.assertBones(arm, 26, 23)
            self.assertEqual(arm.miss, 0)

    def test_support_recomputed_when_widest_part_takes_weight(self):
        contacts = [((0, 0), 8), ((0, -40), 12)]
        body = grounded((0, 0), 10, 100, contacts, -math.pi/2)
        self.assertAlmostEqual(body((0, -40))[1], 88)

    def test_check_each_support_instead_of_only_the_lowest_outline(self):
        hip, shoulder = ((0, 0), 10), ((0, -40), 8)
        body = grounded((0, 0), 10, 100, [hip, shoulder], -math.pi/2)
        self.assertAlmostEqual(support_gap(body, 100, [hip, shoulder]), 0)
        self.assertAlmostEqual(support_gap(body, 100, [shoulder]), 2)
        self.assertAlmostEqual(support_gap(body, 97, [shoulder]), -1)
        with self.assertRaises(ValueError):
            support_gap(body, math.nan, [hip])

    def test_forearm_transfers_weight_in_both_directions(self):
        for sign in (-1, 1):
            shoulder, free = (2, 1), (2+sign*9, -2)
            for i in range(21):
                arm = braced_arm(shoulder, free, 8, 5, floor=9, radius=2,
                                 weight=i/20, facing=sign)
                self.assertBones(arm, 8, 5)
                self.assertAlmostEqual(arm.miss, 0)
                if i == 0:
                    self.assertEqual(arm.tip, free)
            self.assertAlmostEqual(arm.joint[1]+2, 9)
            self.assertAlmostEqual(arm.tip[1]+2, 9)
            self.assertAlmostEqual(arm.tip[0]-arm.joint[0], sign*5)

    def test_unreachable_forearm_cannot_claim_support(self):
        for floor, radius, weight in [(100, 2, 1), (0, 2, 1), (9, -1, 1), (9, 2, 2)]:
            with self.assertRaises(ValueError):
                braced_arm((2, 1), (11, -2), 8, 5, floor=floor, radius=radius, weight=weight)

    def test_taper_edges_tangent_at_both_disks(self):
        a, b = (10, 5), (-7, 9)
        p, q, r, s = taper(a, b, 8, 5)
        for left, right in ((p, q), (s, r)):
            self.assertAlmostEqual(math.dist(a, left), 8)
            self.assertAlmostEqual(math.dist(b, right), 5)
            self.assertAlmostEqual(math.dist(left, right)**2, math.dist(a, b)**2 - 3**2)
        self.assertEqual(taper(a, a, 6, 3), ())

    def test_invalid_pose(self):
        with self.assertRaises(ValueError):
            grounded((0, 0), 0, 0, [])
        with self.assertRaises(ValueError):
            limb((0, 0), (2, 3), 0, 10, bend=1)
        with self.assertRaises(ValueError):
            limb((0, 0), (2, 3), 10, 10, bend=0)


if __name__ == "__main__":
    unittest.main()
