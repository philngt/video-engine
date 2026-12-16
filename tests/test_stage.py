"""Drawing each layer must be deterministic and independent of other layers."""

import unittest

import skia as sk

from engine.stage import ART, backdrop


class StageTests(unittest.TestCase):
    def setUp(self):
        self.surface = sk.Surface(400, 400)
        self.canvas = self.surface.getCanvas()
        self.canvas.translate(200, 200)

    def draw(self, name, **params):
        self.canvas.clear(sk.ColorWHITE)
        before = self.canvas.getTotalMatrix().get9()
        count = self.canvas.getSaveCount()
        ART[name](self.canvas, 0.8, 0.75, params)
        self.assertEqual(before, self.canvas.getTotalMatrix().get9())
        self.assertEqual(count, self.canvas.getSaveCount())
        return self.surface.makeImageSnapshot().tobytes()

    def test_reusable_layers(self):
        for name in ART:
            with self.subTest(name=name):
                normal = self.draw(name)
                self.assertNotEqual(normal, self.draw(name, color="#CB0079", flip=True))
                self.assertEqual(normal, self.draw(name))

    def test_person_and_direction(self):
        frames = {
            self.draw("person", pose=pose)
            for pose in ("idle", "reach", "think", "walk", "cheer")
        }
        self.assertEqual(len(frames), 5)
        self.assertNotEqual(self.draw("arrow"), self.draw("arrow", flip=True))

    def test_backdrop_replaces_previous_frame(self):
        backdrop(self.canvas, 1, "#DFC379")
        first = self.surface.makeImageSnapshot().tobytes()
        self.draw("person")
        backdrop(self.canvas, 1, "#DFC379")
        self.assertEqual(first, self.surface.makeImageSnapshot().tobytes())
