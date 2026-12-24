"""Small offline GLB scene helpers. Run inside Blender, in Blender coordinates.

Configure fps before import. Animate each returned parent Empty or rig from
project code. Only the optional command-line preview resets the current scene.
"""
import argparse
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Vector


def configure(*, width=1280, height=720, fps=24, samples=16, alpha=False):
    if min(width, height, fps, samples) < 1:
        raise ValueError('Expected positive dimensions, frame rate and sample count')
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.fps, scene.render.fps_base = fps, 1.0
    scene.render.film_transparent = alpha
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA' if alpha else 'RGB'
    if scene.world is None:
        scene.world = bpy.data.worlds.new('Studio')
        scene.world.color = (.2, .2, .2)
    return scene


def _embedded(data):
    if len(data) < 20:
        raise ValueError('Missing GLB header')
    magic, version, size, length, kind = struct.unpack_from('<4sIII4s', data)
    if (magic != b'glTF' or version != 2 or size != len(data) or
            kind != b'JSON' or length % 4 or 20 + length > size):
        raise ValueError('Expected GLB 2.0 with a JSON chunk')

    def check_resource(obj):
        uri = obj.get('uri')
        if 'uri' in obj and not (isinstance(uri, str) and uri.startswith('data:') and ';base64,' in uri):
            raise ValueError('GLB must embed all resources')
        return obj

    json.loads(data[20:20+length].decode('utf-8'), object_hook=check_resource)


def _toon(material):
    """Keep base color, texture, normal and opacity inputs of glTF PBR materials."""
    if not material.use_nodes:
        return
    nodes, links = material.node_tree.nodes, material.node_tree.links
    for pbr in [n for n in nodes if n.type == 'BSDF_PRINCIPLED']:
        shader = nodes.new('ShaderNodeBsdfToon')
        shader.inputs['Size'].default_value = .75
        shader.inputs['Smooth'].default_value = .08
        color, opacity = pbr.inputs['Base Color'], pbr.inputs['Alpha']
        shader.inputs['Color'].default_value = color.default_value
        for src, dest in ((color, 'Color'), (pbr.inputs['Normal'], 'Normal')):
            if src.is_linked:
                links.new(src.links[0].from_socket, shader.inputs[dest])
        surface = shader.outputs[0]
        if opacity.is_linked or opacity.default_value < 1:
            mix = nodes.new('ShaderNodeMixShader')
            mix.inputs[0].default_value = opacity.default_value
            if opacity.is_linked:
                links.new(opacity.links[0].from_socket, mix.inputs[0])
            links.new(nodes.new('ShaderNodeBsdfTransparent').outputs[0], mix.inputs[1])
            links.new(surface, mix.inputs[2])
            surface = mix.outputs[0]
        for link in list(pbr.outputs[0].links):
            links.new(surface, link.to_socket)


def load_glb(path, *, toon=False):
    """Import checked bytes once. Preserve mesh instances, rig, keys and actions."""
    path = Path(path)
    data = path.read_bytes()
    _embedded(data)
    before, materials = set(bpy.data.objects), set(bpy.data.materials)
    with TemporaryDirectory() as folder:
        source = Path(folder, 'model.glb')
        source.write_bytes(data)
        # Helper spheres for custom bone shapes must not enter camera bounds.
        importer = bpy.ops.import_scene.gltf
        options = {'disable_bone_shape': True} if 'disable_bone_shape' in importer.get_rna_type().properties else {}
        if 'FINISHED' not in importer(filepath=str(source), import_pack_images=True, **options):
            raise ValueError('GLB import failed')
    added = set(bpy.data.objects) - before
    if not any(o.type == 'MESH' for o in added):
        raise ValueError('GLB has no mesh')
    root = bpy.data.objects.new(path.stem, None)
    bpy.context.scene.collection.objects.link(root)
    for obj in added:
        if obj.parent is None:
            obj.parent = root
    if toon:
        for material in set(bpy.data.materials) - materials:
            _toon(material)
    bpy.context.view_layer.update()
    return root


def _aim(data, position, target):
    obj = bpy.data.objects.new(data.name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    return obj


def camera(eye, target, *, ortho=None, lens=50):
    data = bpy.data.cameras.new('Camera')
    data.lens = lens
    if ortho is not None:
        data.type, data.ortho_scale = 'ORTHO', ortho
    obj = _aim(data, eye, target)
    bpy.context.scene.camera = obj
    return obj


def area_light(position, target, *, power=100, size=2):
    data = bpy.data.lights.new('Key', 'AREA')
    data.energy, data.size = power, size
    return _aim(data, position, target)


def render_png(path, *, frame=1):
    scene = bpy.context.scene
    scene.frame_set(frame)
    if Path(path).suffix.lower() != '.png':
        raise ValueError('Expected a PNG output path')
    scene.render.filepath = str(Path(path).resolve())
    if 'FINISHED' not in bpy.ops.render.render(write_still=True):
        raise RuntimeError('Frame render failed')


def _preview(args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = configure(width=args.width, height=args.height, samples=args.samples, alpha=args.alpha)
    roots = [load_glb(path, toon=args.toon) for path in args.models]
    scene.frame_set(args.frame)
    graph = bpy.context.evaluated_depsgraph_get()
    meshes = [o.evaluated_get(graph) for root in roots for o in root.children_recursive if o.type == 'MESH']
    print('GLB', json.dumps(dict(meshes=[o.name for o in meshes], rigs=len(bpy.data.armatures),
                                 actions=len(bpy.data.actions), shapeKeys=len(bpy.data.shape_keys))))
    if args.output:
        corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
        low, high = [Vector([fn(axis) for axis in zip(*corners)]) for fn in (min, max)]
        at, size = (low + high) / 2, max((high - low).length, .001)
        eye = at + Vector((.4, -2, .4)) * size
        scale = 1.1 * size * max(args.width / args.height, args.height / args.width)
        cam = camera(eye, at, ortho=scale)
        cam.data.clip_start, cam.data.clip_end = .01 * size, 4 * size
        area_light(at + Vector((-1, -1.5, 1.5))*size, at, power=75*size**2, size=size)
        render_png(args.output, frame=args.frame)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('models', nargs='+')
    parser.add_argument('--toon', action='store_true')
    parser.add_argument('--alpha', action='store_true')
    parser.add_argument('--output', type=Path, help='render a PNG, otherwise inspect only')
    parser.add_argument('--frame', type=int, default=1)
    parser.add_argument('--width', type=int, default=640)
    parser.add_argument('--height', type=int, default=360)
    parser.add_argument('--samples', type=int, default=4)
    _preview(parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []))
