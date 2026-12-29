"""Original, instanced robot sets for documentary_visuals.py. Run inside Blender.

build() adds a set to a configured empty Cycles scene. Only render() resets it.
Robot bodies and heads are separate collections so a wave of glances can
travel across the auditorium without duplicating any meshes.
"""
import argparse
from math import cos, pi, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import blender_scene as studio


def _material(name, rgb, strength=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    if strength:
        shader = tree.nodes.new('ShaderNodeEmission')
        shader.inputs['Color'].default_value = (*rgb, 1)
        shader.inputs['Strength'].default_value = strength
        tree.links.new(shader.outputs[0], tree.nodes.get('Material Output').inputs[0])
        # Emissive markings should not compete with the large studio lights.
        if hasattr(mat.cycles, 'emission_sampling'):
            mat.cycles.emission_sampling = 'NONE'
    else:
        # A single hard sun and a normal-based rim keep CPU previews clean
        # even on builds without a denoiser. The sun casts real occlusion.
        diffuse = tree.nodes.new('ShaderNodeBsdfDiffuse')
        diffuse.inputs['Color'].default_value = (*rgb, 1)
        normal = tree.nodes.new('ShaderNodeNewGeometry').outputs['Normal']
        dot = tree.nodes.new('ShaderNodeVectorMath')
        dot.operation = 'DOT_PRODUCT'
        dot.inputs[1].default_value = (.72, .59, .36)
        tree.links.new(normal, dot.inputs[0])
        ramp = tree.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].color = (*(v*.23 for v in rgb), 1)
        ramp.color_ramp.elements[1].color = (.90, .45, .15, 1)
        ramp.color_ramp.elements.new(.63).color = (*(v*.48 for v in rgb), 1)
        tree.links.new(dot.outputs['Value'], ramp.inputs[0])
        fill = tree.nodes.new('ShaderNodeEmission')
        tree.links.new(ramp.outputs[0], fill.inputs[0])
        add = tree.nodes.new('ShaderNodeAddShader')
        tree.links.new(fill.outputs[0], add.inputs[0])
        tree.links.new(diffuse.outputs[0], add.inputs[1])
        tree.links.new(add.outputs[0], tree.nodes.get('Material Output').inputs[0])
        if hasattr(mat.cycles, 'emission_sampling'):
            mat.cycles.emission_sampling = 'NONE'
    return mat


def _part(group, at, size, material, bevel=0, *, cylinder=False, angle=0):
    if cylinder:
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=.5, depth=1)
    else:
        bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.object
    obj.name = material.name
    for vert in obj.data.vertices:
        vert.co = tuple(v*s for v, s in zip(vert.co, size))
    obj.data.materials.append(material)
    if group is not None:
        for link in list(obj.users_collection):
            link.objects.unlink(obj)
        group.objects.link(obj)
    obj.location = at
    obj.rotation_euler.z = angle
    if bevel:
        edge = obj.modifiers.new('Rolled edge', 'BEVEL')
        edge.width, edge.segments = bevel, 4
        obj.modifiers.new('Normals', 'WEIGHTED_NORMAL')
    return obj


def _instance(group, at, angle):
    obj = bpy.data.objects.new(group.name, None)
    obj.instance_type, obj.instance_collection = 'COLLECTION', group
    obj.location, obj.rotation_euler.z = at, angle
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _android(ceramic, steel, light, black):
    shell = bpy.data.collections.new('Observer shell')
    head = bpy.data.collections.new('Observer head')
    _part(shell, (0, 0, 1.18), (.68, .44, .70), ceramic, .14)
    _part(shell, (0, 0, 1.57), (.24, .24, .24), steel, .03, cylinder=True)
    _part(shell, (0, 0, .81), (.51, .32, .25), steel, .08)
    _part(shell, (0, -.221, 1.3), (.19, .024, .04), light, .01)
    for side in (-1, 1):
        x = side*.17
        _part(shell, (x, 0, .45), (.25, .31, .70), steel, .06)
        _part(shell, (x, -.05, .11), (.28, .45, .22), ceramic, .06)
        for z, length, material in ((1.3, .36, ceramic), (1.05, .18, steel),
                                    (.82, .35, ceramic), (.59, .16, steel)):
            _part(shell, (.44*side, 0, z), (.20, .26, length), material, .065)
    _part(head, (0, 0, .22), (.67, .56, .53), ceramic, .17)
    _part(head, (0, -.19, .205), (.59, .23, .29), black, .105)
    for side in (-1, 1):
        _part(head, (.132*side, -.304, .225), (.046, .024, .097), light, .012)
        _part(head, (.327*side, 0, .215), (.05, .19, .20), steel, .022)
    return shell, head


def _key(obj, frame, *properties):
    for prop in properties:
        obj.keyframe_insert(prop, frame=frame)


def build(kind, rows, frames, accent):
    """Place a robot hall, a circular council or a terraced crowd in metres."""
    if kind not in ('robot-hall', 'council', 'crowd') or not 1 <= rows <= 8:
        raise ValueError('Unknown set or invalid row count')
    steel = _material('Titanium', (.063, .101, .16))
    black = _material('Visor', (.003, .008, .019))
    shell = _material('Porcelain', (.63, .74, .81))
    cyan = _material('Signal', accent, 3.5)
    amber = _material('Beacon', (1, .27, .043), 5)
    body, head = _android(shell, steel, cyan, black)
    _part(None, (0, 0, -.1), (34, 40, .2), steel)
    _part(None, (0, 12, 5), (34, .5, 11), black)
    for x in range(-12, 13, 2):
        _part(None, (x, 11.65, 4), (1.7, .33, 9), steel, .075)
        _part(None, (x+.9, 11.6, 4), (.04, .08, 9), cyan)
    poses = []
    if kind == 'council':
        # A broken circle leaves a clear sight line down the centre.
        count = rows+5
        for index in range(count):
            a = (index/(count-1)-.5)*4.4
            poses.append((3.3*sin(a), 3.3*cos(a), 0, -a))
        for radius, z, height, mat in ((5.4, .48, .96, steel), (5.44, .96, .04, cyan),
                                       (5.54, 1.03, .1, black), (1.85, 1.14, .15, steel),
                                       (1.3, 1.23, .04, amber)):
            _part(None, (0, 0, z), (radius, radius, height), mat, .014, cylinder=True)
        eye, end, target, lens = (-2.4, -8.2, 4.2), (1.4, -6.5, 2.45), (0, .8, 1.28), 36
    elif kind == 'crowd':
        for r in range(rows):
            y, z = 1.25*r, .60*r
            if r:
                _part(None, (0, y, z/2), (16, 1.25, z), steel)
                _part(None, (0, y-.63, z-.11), (16, .01, .02), amber)
            for i in range(-5, 6):
                poses.append((1.26*i+.58*(r % 2), y, z, -.08*i))
        eye, end, target, lens = (-3, -5, 2.6), (1.3, -3.7, 1.22), (0, .6, 1.9), 44
    else:
        for side in (-1, 1):
            for x in (1.1, 3.7, 5.4):
                _part(None, (x*side, 2, .005), (.055, 26, .01), cyan)
            for y in range(-4, 12, 2):
                _part(None, (5.3*side, y, 3.1), (.55, .6, 6.2), steel, .04)
                _part(None, (5*side, y, 3.1), (.08, .17, 5.6), amber)
            for r in range(rows):
                for i in (2, 3.35):
                    poses.append((side*i, 1.55*r, 0, -side*.61))
        for y in range(-4, 12, 2):
            _part(None, (0, y, 6.2), (11, .28, .16), steel)
            _part(None, (0, y, 6.1), (6, .15, .05), cyan)
        poses.append((0, 2.2, 0, 0))
        eye, end, target, lens = (-.72, -5, 2.19), (.42, -2.25, 1.2), (0, 2.2, 1.42), 31

    # One scan passes through the ranks. Each head rotates at its neck pivot.
    for i, (x, y, z, angle) in enumerate(poses):
        _instance(body, (x, y, z), angle)
        pivot = _instance(head, (x, y, z+1.63), angle)
        delay = .38*i/len(poses)
        for t, azimuth, nod in ((0, -.32, .12), (delay, -.32, .12),
                                (delay+.32, .09, -.065), (delay+.60, 0, 0)):
            pivot.rotation_euler = (nod, 0, angle+azimuth)
            _key(pivot, 1+round(t*(frames-1)), 'rotation_euler')

    sun = studio.area_light((-5, -6, 3.5), target)
    sun.data.type, sun.data.angle = 'SUN', 0
    sun.data.color, sun.data.energy = (.66, .85, 1), 3.2
    camera = studio.camera(eye, target, lens=lens)
    for t in (0, .25, .5, .75, 1):
        camera.location = Vector(eye).lerp(Vector(end), t)
        camera.rotation_euler = (Vector(target)-camera.location).to_track_quat('-Z', 'Y').to_euler()
        _key(camera, 1+round((frames-1)*t), 'location', 'rotation_euler')


def _enable_gpu(scene):
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for backend in ('OPTIX', 'CUDA', 'HIP', 'METAL', 'ONEAPI'):
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
        except (TypeError, ValueError, RuntimeError):
            continue
        if any(d.type == backend for d in prefs.devices):
            for device in prefs.devices:
                device.use = device.type == backend
            scene.cycles.device = 'GPU'
            return
    raise RuntimeError('No compatible Cycles GPU. Choose --device cpu or configure the GPU driver.')


def render(args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = studio.configure(width=args.width, height=args.height, fps=args.fps, samples=args.samples)
    if args.device == 'gpu':
        _enable_gpu(scene)
    scene.world.color = (0, 0, 0)
    scene.world.cycles.sampling_method = "NONE"
    scene.cycles.max_bounces = 0
    scene.cycles.diffuse_bounces = 0
    scene.cycles.light_sampling_threshold = 0
    scene.cycles.use_light_tree = False
    scene.cycles.use_animated_seed = False
    scene.render.use_persistent_data = True
    scene.render.image_settings.compression = 8
    scene.frame_start, scene.frame_end = 1, args.frames
    scene.render.filepath = str(args.folder.resolve()/'frame-######')
    build(args.kind, args.rows, args.frames, [float(v) for v in args.accent.split(',')])
    # Notify the host only after a complete PNG has been written. This lets
    # the encoder consume and delete each frame while the next one renders.
    def ready(current, *unused):
        print('DOC_FRAME', current.frame_current, flush=True)

    bpy.app.handlers.render_write.append(ready)
    try:
        if 'FINISHED' not in bpy.ops.render.render(animation=True):
            raise RuntimeError('Blender did not finish rendering the set')
    finally:
        bpy.app.handlers.render_write.remove(ready)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--kind', required=True)
    parser.add_argument('--device', choices=['cpu', 'gpu'], default='cpu')
    parser.add_argument('--accent', default='.04,.75,1')
    for key, default in dict(width=640, height=360, fps=24, frames=48, samples=4, rows=4).items():
        parser.add_argument('--'+key, type=int, default=default)
    render(parser.parse_args(sys.argv[sys.argv.index('--')+1:]))
