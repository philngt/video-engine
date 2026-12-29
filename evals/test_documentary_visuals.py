"""Local, offline documentary insert tests. No external fixtures."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPTS = Path(__file__).resolve().parents[1]/'plugins/video-engine/skills/make-video/scripts'
sys.path.insert(0, str(SCRIPTS))
try:
    import documentary_visuals as visual
except ModuleNotFoundError as error:
    if error.name != 'PIL':
        raise
    visual = None


@unittest.skipUnless(visual, 'requires Pillow')
class DocumentaryInserts(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def load(self, kind, **fields):
        path = self.folder/'input.json'
        path.write_text(json.dumps(fields), encoding='utf-8')
        return visual.prepare(kind, path)

    def test_motion_and_explicit_sample_label(self):
        for kind in set(visual.KINDS)-set(visual.SETS):
            with self.subTest(kind=kind):
                data = visual.prepare(kind)
                self.assertIn('MINH HỌA', data['source'])
                start, end = visual.frames(kind, data, 2)
                self.assertEqual(start.size, (1280, 720))
                self.assertNotEqual(start.tobytes(), end.tobytes())

    def test_chart_accuracy(self):
        data = self.load('chart', labels=['A', 'B', 'C'], values=[0, 3, 6])
        _, image = visual.frames('chart', data, 2)
        for y, length in [(260, 0), (400, 334), (540, 668)]:
            pixels = sum(image.getpixel((x, y)) != (41, 65, 84) for x in range(334, 1002))
            self.assertAlmostEqual(pixels, length, delta=1)

    def test_geojson_polygon_holes_and_coordinates(self):
        shell = [[0, 0], [0, 8], [8, 8], [8, 0], [0, 0]]
        lake = [[2, 2], [6, 2], [6, 6], [2, 6], [2, 2]]
        polygon = dict(type='MultiPolygon', coordinates=[[shell, lake]])
        geo = dict(type='FeatureCollection', features=[dict(type='Feature', geometry=polygon)])
        (self.folder/'district.geojson').write_text(json.dumps(geo), encoding='utf-8')
        points = [dict(label='A', lon=0, lat=0), dict(label='B', lon=8, lat=8)]
        data = self.load('map', points=points, geojson='district.geojson')
        base = visual.Image.new('RGB', (1280, 720))
        (x, y), (u, v) = visual._map(base, data)
        self.assertLess(x, u)
        self.assertGreater(y, v)
        self.assertNotEqual(base.getpixel((640, 377)), base.getpixel((640, 245)))

    def test_reject_bad_data(self):
        for kind, data in [('chart', dict(labels=['x'], values=[])),
                           ('chart', dict(labels=['x'], values=[-1])),
                           ('chart', dict(labels=['x'], values=[float('nan')])),
                           ('network', dict(nodes=['x', 'y'], edges=[[0, -1]])),
                           ('map', dict(points=[dict(lon=0, lat=91, label='x')])),
                           ('map', dict(points=[dict(lon=0, lat=0, label='x')], geojson='../outside.json')),
                           ('council', dict(rows=True)), ('crowd', dict(rows=9))]:
            with self.subTest(kind=kind, data=data), self.assertRaises(ValueError):
                self.load(kind, **data)

    def render(self, kind):
        dest = self.folder/'shot.mp4'
        subprocess.run([sys.executable, '-B', str(SCRIPTS/'documentary_visuals.py'), '--kind', kind,
                        '--output', str(dest), '--width', '320', '--height', '180', '--fps', '12',
                        '--seconds', '0.25', '--samples', '1', '--title', 'Cỗ máy biết nghĩ'],
                       check=True, timeout=90)
        probe = json.loads(subprocess.check_output(
            ['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(dest)]))
        video, = probe['streams']
        self.assertEqual((video['width'], video['height'], video['codec_name'], video['nb_frames']),
                         (320, 180, 'h264', '3'))
        self.assertEqual([dest], list(self.folder.iterdir()))

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'requires ffmpeg')
    def test_encode(self):
        self.render('terminal')

    @unittest.skipUnless(shutil.which('ffmpeg'), 'requires ffmpeg')
    def test_blender_failure_keeps_existing_output(self):
        dest = self.folder/'existing.mp4'
        dest.write_bytes(b'approved result')
        failed = subprocess.run([sys.executable, '-B', str(SCRIPTS/'documentary_visuals.py'),
                                 '--kind', 'crowd', '--blender', str(self.folder/'missing'),
                                 '--output', str(dest)], stderr=subprocess.PIPE, timeout=10)
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(dest.read_bytes(), b'approved result')
        self.assertEqual([dest], list(self.folder.iterdir()))

    @unittest.skipUnless(all(shutil.which(b) for b in ('blender', 'ffmpeg', 'ffprobe')), 'requires Blender')
    def test_real_cycles(self):
        self.render('robot-hall')


if __name__ == '__main__':
    unittest.main()
