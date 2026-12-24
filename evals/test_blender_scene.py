"""Offline import and CPU render regression with a generated, two-shape rig."""
import json
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'plugins/video-engine/skills/make-video/scripts/blender_scene.py'
BLENDER = shutil.which('blender')


def fixture(path, **overrides):
    binary, views, accessors = bytearray(), [], []

    def attr(kind, values, *, joints=False, **bounds):
        chunk = struct.pack('<' + ('B' if joints else 'f')*len(values), *values)
        views.append(dict(buffer=0, byteOffset=len(binary), byteLength=len(chunk)))
        binary.extend(chunk)
        count = len(values) // dict(VEC3=3, VEC4=4, SCALAR=1)[kind]
        accessors.append(dict(bufferView=len(views)-1, type=kind, count=count,
                              componentType=5121 if joints else 5126, **bounds))
        return len(accessors)-1

    pos = attr('VEC3', [-.3, -.3, 0, .3, -.3, 0, 0, .3, 0], min=[-.3, -.3, 0], max=[.3, .3, 0])
    skin = dict(POSITION=pos, JOINTS_0=attr('VEC4', [0]*12, joints=True),
                WEIGHTS_0=attr('VEC4', [1, 0, 0, 0]*3))
    targets = [dict(POSITION=attr('VEC3', [0]*6+[x, y, 0],
                                  min=[0, 0, 0], max=[x, y, 0])) for x, y in ((.2, 0), (0, .2))]
    times = attr('SCALAR', [0, .5, 1], min=[0], max=[1])
    values = attr('SCALAR', [0, 0, .8, .5, 0, 0])
    doc = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[0, 1, 2, 3])],
               buffers=[dict(byteLength=len(binary))], bufferViews=views, accessors=accessors,
               nodes=[dict(name='Face', mesh=0, skin=0), dict(name='Neck'),
                      dict(name='Left', mesh=1, translation=[-1, 0, 0]),
                      dict(name='Right', mesh=1, translation=[1, 0, 0])],
               skins=[dict(joints=[1])],
               meshes=[dict(primitives=[dict(attributes=skin, material=0, targets=targets)],
                            weights=[0, 0], extras=dict(targetNames=['Smile', 'Lift'])),
                       dict(primitives=[dict(attributes=dict(POSITION=pos), material=0)])],
               materials=[dict(pbrMetallicRoughness=dict(baseColorFactor=[.7, .3, .1, 1]))],
               animations=[dict(samplers=[dict(input=times, output=values)],
                                channels=[dict(sampler=0, target=dict(node=0, path='weights'))])])
    doc.update(overrides)
    raw = json.dumps(doc).encode()
    raw += b' ' * (-len(raw) % 4)
    size = 28 + len(raw) + len(binary)
    path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, size, len(raw), b'JSON') +
                     raw + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


@unittest.skipUnless(BLENDER, 'requires Blender')
class BlenderSceneTest(unittest.TestCase):
    def blender(self, cwd, *args):
        result = subprocess.run([BLENDER, '-b', '-t', '2', '--factory-startup', '--disable-autoexec',
                                 '--python-exit-code', '1', *args],
                                cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, timeout=90)
        self.assertEqual(result.returncode, 0, result.stdout[-3000:])
        return result.stdout

    def test_instance_transforms_rig_morphs_and_external_resources(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            fixture(folder/'actor.glb')
            fixture(folder/'linked.glb', images=[dict(uri='texture.png')])
            fixture(folder/'buffer.glb', buffers=[dict(uri='scene.bin', byteLength=4)])
            (folder/'broken.glb').write_bytes(b'not a GLB')
            script = folder/'check.py'
            script.write_text("""
import sys, bpy
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[-1])
import blender_scene as studio
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = studio.configure(fps=24)
assert scene.render.engine == 'CYCLES' and scene.cycles.device == 'CPU'
for name in ('linked.glb', 'buffer.glb', 'broken.glb'):
    try:
        studio.load_glb(name)
    except ValueError:
        pass
    else:
        raise AssertionError(name)
assert len(scene.objects) == 0
root = studio.load_glb('actor.glb', toon=True)
objects = {o.name: o for o in root.children_recursive}
assert any(o.type == 'ARMATURE' for o in objects.values())
face = next(o for o in objects.values() if o.type == 'MESH' and o.data.shape_keys)
assert any(m.type == 'ARMATURE' for m in face.modifiers)
root.location.x = 2
for frame, expected in [(0, (0, 0)), (12, (.8, .5)), (24, (0, 0))]:
    scene.frame_set(frame)
    assert all(abs(objects[name].matrix_world.translation.x-x) < 1e-5
               for name, x in [('Left', 1), ('Right', 3)])
    keys = face.data.shape_keys.key_blocks
    assert all(abs(keys[k].value-v) < .08 for k, v in zip(('Smile', 'Lift'), expected))
nodes = face.active_material.node_tree.nodes
toon = next(n for n in nodes if n.type == 'BSDF_TOON')
assert toon.outputs[0].is_linked
assert all(abs(c-v) < 1e-5 for c, v in zip(toon.inputs['Color'].default_value, (.7, .3, .1, 1)))
other = studio.load_glb('actor.glb')
assert root != other and other.location.x == 0
assert not set(other.children_recursive).intersection(root.children_recursive)
cam = studio.camera((0, -4, 0), (0, 0, 0), lens=35)
light = studio.area_light((0, -2, 2), (0, 0, 0), power=20)
assert scene.camera == cam and cam.data.lens == 35 and light.data.energy == 20
""", encoding='utf-8')
            self.blender(temp, '-P', script, '--', SCRIPT.parent)

    def test_cli_png(self):
        with TemporaryDirectory() as temp:
            fixture(Path(temp, 'actor.glb'))
            log = self.blender(temp, '-P', SCRIPT, '--', 'actor.glb', '--toon', '--alpha',
                               '--output', 'shot.png', '--width', '96', '--height', '64',
                               '--frame', '12', '--samples', '1')
            self.assertIn('GLB {', log)
            png = Path(temp, 'shot.png').read_bytes()
            self.assertEqual(png[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(struct.unpack_from('>IIxB', png, 16), (96, 64, 6))


if __name__ == '__main__':
    unittest.main()
