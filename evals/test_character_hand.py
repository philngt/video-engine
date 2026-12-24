"""Geometry and drawing regressions for human hands in y-down scene space."""
from math import cos, dist, pi, sin
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_hand import Hand
from character_rig import Anchor, arm_pose, tailored_sleeve


class HandTest(unittest.TestCase):
    def test_thumb_follows_anatomical_side_and_palm_view(self):
        for side in ("left", "right"):
            for palm in (False, True):
                for i in range(25):
                    angle = -pi + i*pi/12
                    pose = Hand(side, 80).pose((25, 16), angle, palm=palm, spread=.7)
                    frame = Anchor((0, 0), pose.wrist, angle)
                    ys = [frame.inverse(shape[len(shape)//2])[1]
                          for shape in (pose.thumb, *pose.fingers)]
                    self.assertEqual(ys, sorted(ys, reverse=(side == "left") != palm))
                    self.assertEqual(pose.wrist, (25, 16))
                    self.assertAlmostEqual(pose.wrist_turn(frame((-80, 0))), 0, places=7)

    def test_release_and_point_are_continuous_and_keep_the_wrist_fixed(self):
        hand = Hand("right", 100)
        prev = None
        for i in range(61):
            t = i/60
            pose = hand.pose((0, 0), 0, curl=.1, spread=.25, point=t)
            self.assertEqual(len(pose.fingers), 4)
            if prev:
                for a, b in zip(prev.fingers, pose.fingers):
                    self.assertLess(max(dist(x, y) for x, y in zip(a, b)), 1)
            prev = pose
        tips = [max(x for x, _ in finger) for finger in pose.fingers]
        self.assertGreater(tips[0], max(tips[1:])+15)
        self.assertLess(tips[3], tips[2])

    def test_staff_sweep_keeps_elbow_branch_wrist_and_occlusion(self):
        for side, sign in (("left", 1), ("right", -1)):
            hand = Hand(side, 106)
            previous = None
            for i in range(121):
                t = .5-.5*cos(i*pi/60)
                center = (sign*(191-11*t), 96-91*t)
                tilt = sign*.06*sin(i*pi/60)
                pose = hand.grip(center, 8, tilt=tilt, rise=.25+.57*t)
                arm = arm_pose((0, 0), pose.wrist, 150, 140, pole=(sign*37, 180), previous=previous)
                self.assertAlmostEqual(arm.miss, 0)
                self.assertLess(pose.wrist_turn(arm.joint), pi/6)
                self.assertLess(dist(pose.wrist, arm.tip), 1e-6)
                self.assertLess(dist(tailored_sleeve(arm, (36, 30, 22)).edge[0], pose.wrist), 26)
                if previous:
                    self.assertLess(dist(previous.joint, arm.joint), 5)
                previous = arm
                frame = Anchor((0, 0), center, tilt)
                for polygon in pose.fingers:
                    offsets = [frame.inverse(p)[0] for p in polygon]
                    self.assertTrue(min(offsets) < 0 < max(offsets))
            draw = Mock()
            pose.paint(draw, "skin", prop=draw.prop)
            self.assertEqual([c[0] for c in draw.mock_calls], ["polygon", "prop"]+["polygon"]*5)
            self.assertEqual(draw.polygon.call_args.args[0], pose.thumb)

    def test_phone_thumb_hidden_and_four_fingers_reach_across_back(self):
        for side, sign in (("left", -1), ("right", 1)):
            for i in range(-8, 9):
                frame = Anchor((0, 0), (5, 19), i*.05)
                pose = Hand(side, 65).phone(frame.world, tilt=frame.angle)
                draw = Mock()
                pose.paint(draw, "skin", prop=draw.prop)
                self.assertEqual([c[0] for c in draw.mock_calls], ["polygon"]*2+["prop"]+["polygon"]*4)
                self.assertEqual(draw.mock_calls[1].args[0], pose.thumb)
                for finger in pose.fingers:
                    xs = [sign*frame.inverse(p)[0] for p in finger]
                    self.assertLess(min(xs), 0)
                    self.assertGreater(max(xs), 10)
                self.assertGreater(sign*frame.inverse(pose.wrist)[0], 0)

    def test_malformed_hands_and_out_of_range_poses_are_rejected(self):
        h = Hand("left", 60)
        for run in [lambda: Hand("front", 60), lambda: Hand("left", 0),
                    lambda: h.pose((0, 0), 0, curl=1.1), lambda: h.pose((0, 0), 0, point=-1),
                    lambda: h.grip((1, 2), 0), lambda: h.grip((1, 2), 34),
                    lambda: h.grip((0, 0), 4, rise=2), lambda: h.phone((0, 0), tilt=float("nan")),
                    lambda: h.pose((0, 0), 0).wrist_turn((0, 0))]:
            with self.assertRaises(ValueError):
                run()
