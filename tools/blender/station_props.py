# Cuts the station props out of the published walk-area GLBs (DECISIONS A623, A625), one small GLB each, for the walk's
# station views: the view shows the very prop the player walked up to, with the room's baked light (vertex colour) and
# textures as they are, so the station looks like its room. Every prop is HollowMere's own (docs/ASSETS.md 6.5);
# MANIFEST.md has a row per output.
#
#   blender -b --factory-startup --python tools/blender/station_props.py -- <room.glb> <out.glb> <node> [<node>...]
#
# The first node is the prop; others (a flame, a glow) come along in its frame. The prop's room yaw is taken off, its
# footprint is centred on the origin and its lowest point set to y = 0, so its front faces +Z (glTF), the station frame.
import math
import sys

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1 :]
src, out, names = argv[0], argv[1], argv[2:]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

by_name = {o.name: o for o in bpy.data.objects}
missing = [n for n in names if n not in by_name]
if missing:
    raise SystemExit(f'not in {src}: {missing}')
keep = set()
for n in names:
    stack = [by_name[n]]
    while stack:
        o = stack.pop()
        keep.add(o)
        stack.extend(o.children)
for o in list(bpy.data.objects):
    if o not in keep:
        bpy.data.objects.remove(o, do_unlink=True)

main = by_name[names[0]]
# The room yaw about Blender's Z, from the prop's world matrix; the rest of the rotation (a Meshy model's own) stays.
yaw = main.matrix_world.to_euler('XYZ').z
undo = Matrix.Rotation(-yaw, 4, 'Z')
for o in keep:
    if o.parent not in keep:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = undo @ mw
bpy.context.view_layer.update()

pts = [o.matrix_world @ Vector(c) for o in keep if o.type == 'MESH' for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
shift = Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
for o in keep:
    if o.parent not in keep:
        o.matrix_world = Matrix.Translation(shift) @ o.matrix_world

size = hi - lo
for o in keep:
    o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=out,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_vertex_color='ACTIVE',
    export_image_format='WEBP',
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=7,
    export_extras=True,
    export_lights=False,
    export_cameras=False,
)
# One line the caller collects: the prop's size in the station frame (x across, y up, z depth), metres, and the yaw.
print(f'STATION_PROP {out} size={size.x:.3f},{size.z:.3f},{size.y:.3f} yaw_deg={math.degrees(yaw):.1f}')
