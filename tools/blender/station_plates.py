# Plates of the station props for the walk's station views (DECISIONS A623): orthographic front and top pictures of
# the very prop a station stands at, cut out of its published walk-area GLB by station_props.py, shaded as the walk
# shows it (the prop's texture times its baked vertex light, the room's exposure, AgX) on a clear background. The views
# draw them with toneMapped off, so a room's exposure never washes them out.
#
#   blender -b --factory-startup --python tools/blender/station_plates.py -- <prop.glb> <out_dir> <kind> <exposure> [px]
#
# Writes <kind>_front.webp and <kind>_top.webp, and prints one PLATE line per picture with its size in metres.
import json
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1 :]
src, out, kind, exposure = argv[0], argv[1], argv[2], float(argv[3])
px = int(argv[4]) if len(argv) > 4 else 1024

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'GPU'
prefs = bpy.context.preferences.addons['cycles'].preferences
for backend in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        break
    except TypeError:
        continue
for d in prefs.devices:
    d.use = True
scene.cycles.samples = 32
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'None'
scene.view_settings.exposure = math.log2(exposure)
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 88

# Unlit, as the walk draws a room: emission = texture x baked vertex light.
for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    nt = m.node_tree
    tex = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)
    base = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    colour = list(base.inputs[0].default_value) if base else [0.8, 0.8, 0.8, 1]
    alpha = tex.outputs[1] if tex else None
    for n in list(nt.nodes):
        if tex is None or n.name != tex.name:
            nt.nodes.remove(n)
    outn = nt.nodes.new('ShaderNodeOutputMaterial')
    emit = nt.nodes.new('ShaderNodeEmission')
    vc = nt.nodes.new('ShaderNodeVertexColor')
    mul = nt.nodes.new('ShaderNodeVectorMath')
    mul.operation = 'MULTIPLY'
    if tex:
        nt.links.new(tex.outputs[0], mul.inputs[0])
    else:
        mul.inputs[0].default_value = colour[:3]
    nt.links.new(vc.outputs[0], mul.inputs[1])
    nt.links.new(mul.outputs[0], emit.inputs[0])
    if alpha is not None and m.blend_method != 'OPAQUE':
        mix = nt.nodes.new('ShaderNodeMixShader')
        clear = nt.nodes.new('ShaderNodeBsdfTransparent')
        nt.links.new(alpha, mix.inputs['Fac'])
        nt.links.new(clear.outputs[0], mix.inputs[1])
        nt.links.new(emit.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], outn.inputs[0])
    else:
        nt.links.new(emit.outputs[0], outn.inputs[0])
# A mesh with no colour attribute would turn black under the multiply: give it white.
for o in scene.objects:
    if o.type == 'MESH' and not o.data.color_attributes:
        a = o.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
        for d in a.data:
            d.color = (1, 1, 1, 1)

pts = [o.matrix_world @ Vector(c) for o in scene.objects if o.type == 'MESH' for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
mid = (lo + hi) / 2
size = hi - lo
os.makedirs(out, exist_ok=True)
info = {}
# Blender -Y is glTF +Z, the station's front. (name, width m, height m, camera location, rotation)
for name, w, h, loc, rot in (
    ('front', size.x, size.z, (mid.x, lo.y - 10, mid.z), (math.pi / 2, 0, 0)),
    ('top', size.x, size.y, (mid.x, mid.y, hi.z + 10), (0, 0, 0)),
):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    scene.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(w, h)
    cam.data.clip_end = 100
    cam.location = loc
    cam.rotation_euler = rot
    scene.camera = cam
    scene.render.resolution_x = max(8, round(px * w / max(w, h)))
    scene.render.resolution_y = max(8, round(px * h / max(w, h)))
    scene.render.filepath = os.path.join(out, f'{kind}_{name}.webp')
    bpy.ops.render.render(write_still=True)
    info[name] = {'w': round(w, 4), 'h': round(h, 4)}
    print(f'PLATE {kind}_{name}.webp {w:.3f} x {h:.3f} m')
print('PLATES ' + json.dumps({kind: {**info, 'depth': round(size.y, 4), 'exposure': exposure}}))
