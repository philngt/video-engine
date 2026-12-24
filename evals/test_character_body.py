"""Run from repository root with python3 -B -m unittest evals.test_character_body."""
from math import cos, dist, pi, sin
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from body_checks import measure_pose
from character_body import Figure
from character_hand import Hand
from grip_checks import gaze_hits


class FigureTest(unittest.TestCase):
    def test_weight_shift_and_greeting_keep_each_actors_measured_lengths(self):
        for figure in (Figure(106),
                       Figure(80, shoulders=1.3, hips=.89, thigh=1.82, shin=1.75,
                              upper_arm=1.22, forearm=1.02),
                       Figure(48, shoulders=1.66, hips=.86, thigh=1.64, shin=1.61,
                              upper_arm=1.1, forearm=1.01)):
            h = figure.head
            anchors = {"right_sole": (-.64*h, 8*h, .08*h),
                       "left_sole": (.58*h, 7.96*h, -.18*h)}
            lengths = {("pelvis", "waist"): figure.pelvis_to_waist,
                       ("waist", "collar"): figure.waist_to_shoulders,
                       ("collar", "head"): figure.neck,
                       ("right_hip", "left_hip"): figure.hips,
                       ("right_shoulder", "left_shoulder"): figure.shoulders}
            for prefix in ("right_", "left_"):
                for a, b, length in (("hip", "knee", figure.thigh), ("knee", "ankle", figure.shin),
                                     ("ankle", "sole", figure.ankle),
                                     ("shoulder", "elbow", figure.upper_arm),
                                     ("elbow", "wrist", figure.forearm)):
                    lengths[prefix+a, prefix+b] = length
            rest = previous = None
            arms = {}
            for frame in range(121):
                t = .5 - .5*cos(frame*pi/60)
                pose = figure.stand(anchors["right_sole"], anchors["left_sole"],
                                    weight=.36+.32*t, sink=.03+.05*sin(pi*t),
                                    hip_yaw=.08+.12*t, yaw=.09+.3*t, hip_roll=.04-.075*t,
                                    roll=-.05+.10*t, lean=.04+.075*t, nod=.07*t)
                points = pose.joints.copy()
                for side, wrist in (("right", pose.offset("collar", -.14, 1.63-.8*t, .76+.20*t)),
                                    ("left", pose.offset("collar", 1.56, .6-.5*t, .85+.2*t))):
                    arm = pose.arm(side, wrist, previous=arms.get(side))
                    arms[side] = arm
                    self.assertAlmostEqual(arm.miss, 0)
                    self.assertAlmostEqual(dist(arm.tip, wrist), 0)
                    points[side+"_elbow"] = arm.joint
                    points[side+"_wrist"] = arm.tip
                if rest is None:
                    rest = points
                    for (a, b), units in lengths.items():
                        self.assertAlmostEqual(dist(rest[a], rest[b]), units*h)
                report = measure_pose(rest, points, lengths, planted=anchors, up=(0, -1, 0))
                self.assertFalse(report.missing)
                self.assertLess(max(map(abs, report.stretch.values())), 1e-9)
                for contact in report.contacts.values():
                    self.assertAlmostEqual(contact.slip, 0)
                    self.assertAlmostEqual(contact.lift, 0)
                if previous:
                    # This slow gesture cannot move a joint a tenth of a head per frame.
                    self.assertLess(max(dist(p, previous[k]) for k, p in points.items()), .1*h)
                if frame == 60:
                    self.assertGreater(points["pelvis"][0], rest["pelvis"][0]+.3*h)
                    self.assertLess(points["right_wrist"][1], rest["right_wrist"][1]-.5*h)
                previous = points

    def test_rotation_changes_projection_without_swapping_the_actor(self):
        figure = Figure(70)
        for angle in (0, .75, pi/2, pi):
            pose = figure.stand((-40, 520, 0), (40, 520, 0), yaw=angle)
            right, left = (pose.joints[s+"_shoulder"] for s in ("right", "left"))
            width = figure.head*figure.shoulders
            self.assertAlmostEqual(left[0]-right[0], width*cos(angle))
            self.assertAlmostEqual(left[2]-right[2], -width*sin(angle))
            self.assertAlmostEqual(dist(right, left), width)
            goal = pose.offset("right_shoulder", down=1, forward=1)
            chain = pose.arm("right", goal)
            screen = chain.project()
            self.assertEqual(screen.root, right[:2])
            self.assertEqual(screen.joint, chain.joint[:2])
            self.assertEqual(screen.tip, chain.tip[:2])
            self.assertAlmostEqual(dist(chain.tip, chain.root), 70*2**.5)
            if angle == 0:
                self.assertAlmostEqual(dist(screen.tip, screen.root), 70)

    def test_restage_cramped_or_distant_wrist_even_when_only_depth_is_wrong(self):
        figure = Figure(100)
        pose = figure.stand((-50, 730, 0), (50, 730, 0))
        for forward in (.1, 3):
            wrist = pose.offset("left_shoulder", forward=forward)
            arm = pose.arm("left", wrist, max_flex=pi/2)
            self.assertGreater(arm.miss, 0)
            self.assertAlmostEqual(arm.miss, dist(wrist, arm.tip))
            self.assertAlmostEqual(arm.project().miss, arm.miss)
            self.assertAlmostEqual(dist(arm.root, arm.joint), figure.upper_arm*figure.head)
            self.assertAlmostEqual(dist(arm.joint, arm.tip), figure.forearm*figure.head)
            self.assertEqual(arm.project().tip, wrist[:2])

    def test_reading_a_phone_during_weight_shift_from_either_side(self):
        actor = Figure(100)
        for side, sign in (("right", -1), ("left", 1)):
            hand = Hand(side, actor.head*actor.hand)
            previous = None
            for i in range(49):
                t = .5 - .5*cos(pi*i/48)
                pose = actor.stand((-50, 730, 0), (50, 730, 0),
                                   weight=.5+sign*.14*t, lean=sign*.04*t)
                center = pose.offset("collar", sign*.53, .25-.44*t, 1.57-.16*t)
                x, y, z = center
                edge = x+sign*24
                grip = hand.phone((edge, y))
                arm = pose.arm(side, (*grip.wrist, z), pole=(sign*.22, 1, -.2),
                               previous=previous)
                self.assertAlmostEqual(arm.miss, 0)
                self.assertAlmostEqual(dist(arm.project().tip, grip.wrist), 0)
                self.assertLess(grip.wrist_turn(arm.joint), pi/6)
                self.assertGreater(sign*(arm.joint[0]-arm.root[0]), 0)
                # Fingers cross the near edge onto the back, toward the centre.
                for finger in grip.fingers:
                    self.assertGreater(max(sign*(edge-u) for u, v in finger), 8)
                previous = arm
                screen = dict(center=center, up=(0, -1, 0), width=48, height=96)
                for offset in (-.14, .14):
                    eye = pose.offset("head", offset, 0, .22)
                    pupil = tuple(a+.04*(b-a) for a, b in zip(eye, center))
                    self.assertTrue(gaze_hits(eye, pupil, normal=(0, 0, -1), **screen))
                    self.assertFalse(gaze_hits(eye, pupil, normal=(0, 0, 1), **screen))
                    reflected = (2*eye[0]-pupil[0], pupil[1], pupil[2])
                    self.assertFalse(gaze_hits(eye, reflected, normal=(0, 0, -1), **screen))

    def test_previous_elbow_guides_a_sweep_through_the_pole(self):
        pose = Figure(100).stand((-50, 730, 0), (50, 730, 0))
        pole = (.47, 1, -.25)
        # At x=.705 the wrist points exactly along the elbow guide.
        aligned = pose.offset("left_shoulder", .705, 1.5, -.375)
        with self.assertRaises(ValueError):
            pose.arm("left", aligned, pole=pole)
        previous = None
        for x in (.69, .70, .705, .71, .72):
            wrist = pose.offset("left_shoulder", x, 1.5, -.375)
            arm = pose.arm("left", wrist, pole=pole, previous=previous)
            self.assertAlmostEqual(dist(arm.tip, wrist), 0)
            if previous:
                self.assertLess(dist(previous.joint, arm.joint), 5)
            previous = arm

    def test_refolding_a_straight_arm_respects_the_outward_elbow(self):
        pose = Figure(100).stand((-50, 730, 0), (50, 730, 0))
        for side, sign in (("right", -1), ("left", 1)):
            previous = None
            for x, y in ((-.01, 2.20), (0, 2.25), (.01, 2.20), (.02, 2.07)):
                wrist = pose.offset(side+"_shoulder", sign*x, y)
                arm = pose.arm(side, wrist, previous=previous)
                self.assertAlmostEqual(arm.miss, 0)
                if x:
                    self.assertGreater(sign*(arm.joint[0]-arm.root[0]), 0)
                previous = arm

    def test_rising_from_bent_knees_stays_on_the_floor(self):
        f = Figure(80)
        low, high = (f.stand((-44, 600, 0), (44, 600, 0), sink=k) for k in (.3, .02))
        self.assertLess(high.joints["head"][1], low.joints["head"][1])
        for side in ("right", "left"):
            self.assertGreater(low.joints[side+"_knee"][2], high.joints[side+"_knee"][2])
            self.assertEqual(low.joints[side+"_sole"], high.joints[side+"_sole"])

    def test_bad_proportions_and_impossible_anchors(self):
        figure = Figure(100)
        feet = (-50, 730, 0), (50, 730, 0)
        pose = figure.stand(*feet)
        for invalid in (lambda: Figure(0), lambda: Figure(1, forearm=float("nan")),
                        lambda: Figure(10, hips=-.4), lambda: figure.stand(*feet, sink=-.01),
                        lambda: figure.stand(*feet, sink=5), lambda: figure.stand(*feet, weight=1.1),
                        lambda: figure.stand(*feet, lean=float("inf")),
                        lambda: figure.stand(feet[0], (1000, 730, 0)),
                        lambda: figure.stand(feet[0], (0, float("nan"), 0)),
                        lambda: pose.arm("other", (0, 1, 2)),
                        lambda: pose.arm("left", (0, 1, 2), max_flex=2*pi),
                        lambda: pose.arm("right", (1, 2, float("inf")))):
            with self.assertRaises(ValueError):
                invalid()
