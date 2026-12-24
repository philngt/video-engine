"""Standing human poses in scene space. X right, Y down, Z toward the viewer.

The rig retains depth for foreshortening. Project only for drawing. Sides are
anatomical: in a frontal view the actor's right shoulder is on screen left.
"""
from dataclasses import dataclass, fields
from math import cos, hypot, isfinite, pi, sin, sqrt
from typing import NamedTuple, Tuple

from character_rig import Limb

Vec = Tuple[float, float, float]
SIDES = {"right": -1, "left": 1}


def _vec(p):
    x, y, z = p
    if not all(map(isfinite, (x, y, z))):
        raise ValueError("expected finite scene coordinates")
    return x, y, z


def _move(p, v, d):
    return tuple(a + b*d for a, b in zip(p, v))


def _dot(a, b):
    return sum(x*y for x, y in zip(a, b))


def _unit(v):
    n = hypot(*v)
    if n < 1e-10:
        raise ValueError("ambiguous joint direction")
    return tuple(x/n for x in v)


def _across(yaw, roll=0):
    return cos(yaw)*cos(roll), sin(roll), -sin(yaw)*cos(roll)


def _forward(yaw):
    return sin(yaw), 0, cos(yaw)


def _up(lean):
    return sin(lean), -cos(lean), 0


class Chain(NamedTuple):
    root: Vec
    joint: Vec
    tip: Vec
    miss: float

    def project(self):
        """Orthographic sleeve or trouser guides. miss remains a world distance."""
        return Limb(self.root[:2], self.joint[:2], self.tip[:2], self.miss)


def _solve(root, goal, a, b, pole, max_flex, previous=None):
    """Two rigid bones with a bend direction projected off the reach axis."""
    delta = _move(goal, root, -1)
    length = hypot(*delta)
    axis = _unit(delta)
    pole = _unit(pole)
    side = _move(pole, axis, -_dot(pole, axis))
    if previous is not None:
        # When the guide crosses the reach axis its projection changes sign.
        # Retain the previous bend in the new plane through that singularity.
        prior = _move(previous.joint, previous.root, -1)
        # Discard extension along the old axis first. A fully straight
        # elbow gives no side cue, even if the wrist changes direction.
        old_axis = _unit(_move(previous.tip, previous.root, -1))
        bend = _move(prior, old_axis, -_dot(prior, old_axis))
        old_side = _move(bend, axis, -_dot(bend, axis))
        if hypot(*old_side) > 1e-6*a:
            if _dot(old_side, side) < 0:
                side = tuple(-x for x in side)
            fade = max(0, 1 - hypot(*side)/.15)
            side = _move(side, _unit(old_side), fade)
    side = _unit(side)
    near = hypot(a-b, 2*sqrt(a*b)*cos(max_flex/2))
    reach = max(near, min(a+b, length))
    along = (reach*reach + a*a - b*b)/(2*reach)
    altitude = sqrt(max(0, (a-along)*(a+along)))
    joint = _move(_move(root, axis, along), side, altitude)
    return Chain(root, joint, _move(root, axis, reach), abs(length-reach))


@dataclass(frozen=True)
class Figure:
    """Rest measurements. head is in scene units, all other lengths in heads.

    The defaults are illustrative art direction, not anatomical acceptance limits.
    """
    head: float
    shoulders: float = 1.52
    hips: float = .79
    pelvis_to_waist: float = .60
    waist_to_shoulders: float = 1.68
    neck: float = .76  # shoulder line to centre of skull
    upper_arm: float = 1.20
    forearm: float = 1.05
    hand: float = .72
    thigh: float = 1.79
    shin: float = 1.71
    ankle: float = .25  # ankle joint above planted sole

    def __post_init__(self):
        if any(not 0 < getattr(self, f.name) < float("inf") for f in fields(self)):
            raise ValueError("expected positive rest measurements")

    def stand(self, right, left, *, weight=.5, sink=.018, hip_yaw=0, yaw=0,
              hip_roll=0, roll=0, lean=0, nod=0):
        """Build a pose from sole anchors. weight moves the pelvis right→left.

        sink lowers the pelvis in head units. Provide separate hip and chest
        turns. Positive lean tips the upper body right on screen, nod adds
        head inclination. Inputs are radians. The feet may have different heights.
        """
        if not (0 <= weight <= 1 and 0 <= sink < float("inf") and
                all(map(isfinite, (hip_yaw, yaw, hip_roll, roll, lean, nod)))):
            raise ValueError("invalid stance")
        h = self.head
        feet = {"right": _vec(right), "left": _vec(left)}
        center = _move(feet["right"], _move(feet["left"], feet["right"], -1), weight)
        # Solve the highest feasible pelvis first. Moving the torso never
        # rescales a leg or changes a planted sole to hide an unreachable pose.
        offsets, ankles, limits = {}, {}, []
        for side, sign in SIDES.items():
            delta = offsets[side] = _move((0, 0, 0), _across(hip_yaw, hip_roll), sign*h*self.hips/2)
            ankle = ankles[side] = _move(feet[side], (0, -1, 0), h*self.ankle)
            span = hypot(center[0]+delta[0]-ankle[0], center[2]+delta[2]-ankle[2])
            reach = h*(self.thigh+self.shin)
            if span >= reach:
                raise ValueError("feet too far apart for this stance")
            limits.append(ankle[1] - delta[1] - sqrt((reach-span)*(reach+span)))
        pelvis = (center[0], max(limits)+sink*h, center[2])
        joints = {"pelvis": pelvis}
        for name, sign in SIDES.items():
            hip = _move(pelvis, offsets[name], 1)
            knee_dir = _move(_forward(hip_yaw), _across(hip_yaw), .12*sign)
            leg = _solve(hip, ankles[name], h*self.thigh, h*self.shin, knee_dir, 5*pi/6)
            if hip[1] >= ankles[name][1] or leg.miss > 1e-7*h:
                raise ValueError("stance cannot keep this foot planted")
            joints.update({name+"_hip": hip, name+"_knee": leg.joint,
                           name+"_ankle": ankles[name], name+"_sole": feet[name]})
        waist = joints["waist"] = _move(pelvis, _up(.4*lean), h*self.pelvis_to_waist)
        collar = joints["collar"] = _move(waist, _up(lean), h*self.waist_to_shoulders)
        joints["head"] = _move(collar, _up(lean+nod), h*self.neck)
        for name, sign in SIDES.items():
            joints[name+"_shoulder"] = _move(collar, _across(yaw, roll), sign*h*self.shoulders/2)
        return Pose(self, joints, yaw)


@dataclass(frozen=True)
class Pose:
    figure: Figure
    joints: dict
    yaw: float

    def offset(self, name, lateral=0, down=0, forward=0):
        """Offset a body landmark in head units along the turned body axes."""
        h = self.figure.head
        p = _move(self.joints[name], _across(self.yaw), lateral*h)
        return _move(_move(p, _forward(self.yaw), forward*h), (0, 1, 0), down*h)

    def arm(self, side, wrist, *, pole=None, max_flex=5*pi/6, previous=None):
        """Solve shoulder to wrist. pole is a direction, not a point.

        Use a downward, outward elbow if unspecified. Supply a different
        direction for an overhead gesture. Pass the previous Chain during a
        continuous reach. Restage if miss is appreciable.
        """
        if side not in SIDES or not 0 < max_flex <= pi:
            raise ValueError("invalid arm side or flexion")
        if pole is None:
            pole = _move((0, 1, 0), _across(self.yaw), .47*SIDES[side])
            pole = _move(pole, _forward(self.yaw), -.25)
        f = self.figure
        return _solve(self.joints[side+"_shoulder"], _vec(wrist), f.head*f.upper_arm,
                      f.head*f.forearm, _vec(pole), max_flex, previous)
