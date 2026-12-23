"""Run from the repository root with python3 -m unittest evals.test_sleeve."""

import math
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "plugins/video-engine/skills/make-video/scripts"))
from character_rig import limb, recline, sleeve, support_gap


class SleeveTest(unittest.TestCase):
    def test_outer_ink_tracks_cloth_through_bends_and_full_fold(self):
        for d in range(41):
            arm = limb((0, 0), (d, 0), 20, 20, bend=1)
            cloth, ink = [sleeve(arm, (6, 4, 2), expand=w, fullness=(2, 1))
                          for w in (0, 1.5)]
            self.assertEqual(len(cloth.bridges), 4)
            self.assertEqual([p for p, _ in cloth.disks[::2]], list(arm[:3]))
            self.assertAlmostEqual(cloth.disks[1][1], (6*2+4)/3 + 2)
            self.assertAlmostEqual(cloth.disks[3][1], (4*2+2)/3 + 1)
            for (p, r), (q, s) in zip(cloth.disks, ink.disks):
                self.assertEqual(p, q)
                self.assertAlmostEqual(s-r, 1.5)
            for inner, outer in zip(cloth.bridges, ink.bridges):
                for p, q in zip(inner, outer):
                    self.assertAlmostEqual(math.dist(p, q), 1.5)

    def test_mirror_and_opaque_fill_without_joint_strokes(self):
        def arm(sign):
            return sleeve(limb((0, 0), (sign*14, 6), 12, 10, bend=sign), (5, 3, 2))

        left, right = arm(-1), arm(1)
        for a, b in zip(left.bridges, right.bridges):
            self.assertEqual(a, tuple((-x, y) for x, y in reversed(b)))
        draw = Mock()
        right.fill(draw, "#abc")
        self.assertEqual(draw.polygon.call_count, 2)
        self.assertEqual(draw.ellipse.call_count, 3)
        for _, _, kwargs in draw.mock_calls:
            self.assertEqual(kwargs, {"fill": "#abc"})

    def test_supported_forearm_and_contained_disks(self):
        arm = recline(1, floor=90)["arms"][-1]
        outer = sleeve(arm, (18, 17, 17), expand=2)
        self.assertAlmostEqual(support_gap(lambda p: p, 90, outer.disks), 0)
        short = limb((0, 0), (1, 0), 1, 1, bend=1)
        self.assertEqual(sleeve(short, (7, 4, 2)).bridges, ())

    def test_invalid_dimensions_and_coordinates(self):
        arm = limb((1, 2), (5, 3), 3, 4, bend=-1)
        for radii in ((4, 1), (5, -1, 2), (2, 1, 0), (4, math.nan, 1)):
            with self.assertRaises(ValueError):
                sleeve(arm, radii)
        for options in (dict(expand=-1), dict(expand=math.inf),
                        dict(fullness=(0, -1)), dict(fullness=(math.nan, 1))):
            with self.assertRaises(ValueError):
                sleeve(arm, (3, 2, 1), **options)
        with self.assertRaises(ValueError):
            sleeve(arm._replace(joint=(math.nan, 0)), (3, 2, 1))


if __name__ == "__main__":
    unittest.main()
