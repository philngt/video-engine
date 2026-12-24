"""Check rigid motion in two frames and facial animation on a skinned rig."""
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from blender_scene import area_light, camera, configure, load_glb, render_png

bpy.ops.wm.read_factory_settings(use_empty=True)
configure(width=320, height=320, fps=24, samples=4, alpha=True)
actor = load_glb('reach.glb', toon=True)
if not bpy.data.actions or not any(obj.name == 'arm' for obj in actor.children_recursive):
    raise RuntimeError('Missing animated arm')
at = (.034, 0, .047)
camera((.28, -1.2, .28), at, ortho=.395)
area_light((-.4, -.6, .8), at, power=16, size=.6)
area_light((.6, .1, .35), at, power=8, size=.45)
for frame in (1, 24):
    render_png(f'{frame}.png', frame=frame)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = configure(fps=24)
load_glb('blink.glb', toon=True)
if not bpy.data.armatures:
    raise RuntimeError('Missing biped armature')
blink = next(key.key_blocks['blink'] for key in bpy.data.shape_keys if 'blink' in key.key_blocks)
values = []
for frame in range(26):
    scene.frame_set(frame)
    values.append(blink.value)
if values[0] > .05 or max(values) < .5 or values[-1] > .05:
    raise RuntimeError('Missing or stuck blink animation')
