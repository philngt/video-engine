"""Timing and evidence legibility of the offline documentary renderer."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'plugins/video-engine/skills/make-video/scripts'))
try:
    import documentary_visuals as visual
except ModuleNotFoundError as error:
    if error.name != 'PIL':
        raise
    visual = None


@unittest.skipUnless(visual, 'requires Pillow')
class VisualMotion(unittest.TestCase):
    def test_no_automatic_headers_or_text_in_mixer_zones(self):
        for kind in visual.DEMO:
            data = visual.prepare(kind)
            with self.subTest(kind=kind), patch.object(visual, 'label', wraps=visual.label) as label:
                list(visual.frames(kind, data, 3))
                labels = [call.args[3] for call in label.call_args_list]
                self.assertNotIn(kind.upper(), labels)
                self.assertIn(data['source'], labels)
                self.assertIn(data['title'], labels)
                for call in label.call_args_list:
                    _, x, y, text, size, *_ = call.args
                    self.assertGreater(y-size/2, 80, text)
                    self.assertLess(y+size/2, 605, text)

    def test_bars_enter_at_exact_scale_then_hold(self):
        data = dict(title='', labels=['A', 'B', 'C'], values=[3, 0, 6], unit='GW', accent='#abcdef')
        frames = list(visual.frames('chart', data, 11))
        for i, image in enumerate(frames):
            lengths = [sum(image.getpixel((x, y)) != (41, 65, 84) for x in range(334, 1002))
                       for y in (260, 400, 540)]
            self.assertEqual(lengths[1], 0)
            self.assertIn(lengths[0], (0, 334))
            self.assertIn(lengths[2], (0, 668))
            if i == 2:
                self.assertEqual(lengths, [334, 0, 0])
        self.assertEqual(lengths, [334, 0, 668])
        self.assertEqual(frames[-1].tobytes(), frames[-2].tobytes())

    def test_chain_reveals_only_reached_destinations(self):
        for kind in ('network', 'map'):
            data = visual.prepare(kind)
            if kind == 'network':
                data.update(nodes=['A', 'B', 'C'], edges=[[0, 1], [1, 2]])
            names = data.get('nodes') or [pt['label'] for pt in data['points']]
            with self.subTest(kind=kind), patch.object(visual, 'label', wraps=visual.label) as label:
                sequence = visual.frames(kind, data, 5)
                for expected in (1, 1, 2, 2, 3):
                    label.reset_mock()
                    next(sequence)
                    seen = [call.args[3] for call in label.call_args_list if call.args[3] in names]
                    self.assertEqual(seen, names[:expected])

    def test_repeated_map_stops_get_separate_callouts(self):
        coords = [(640, 377)]*9
        spots = visual._map_labels(coords, ['Điểm dừng']*9)
        self.assertEqual(len(set(spots)), 9)
        self.assertNotIn((640, 377), spots)

    def test_terminal_does_not_flash_partial_numbers(self):
        data = dict(title='', lines=['Tại chỗ   122 GW'], accent='#abcdef')
        with patch.object(visual, 'label', wraps=visual.label) as label:
            list(visual.frames('terminal', data, 24))
            lines = [call.args[3].strip('▏') for call in label.call_args_list]
        self.assertIn('122 GW', lines)
        self.assertFalse({'1', '12'} & set(lines))


if __name__ == '__main__':
    unittest.main()
