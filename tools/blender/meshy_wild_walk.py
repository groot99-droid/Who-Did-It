"""HollowMere's wild places as walk areas: one GLB per wild scene (Gallows Wood, The Fenwood, the Tin Gallery mouth,
The Flooded Gallery and the sea door), written to the walk-area contract (docs/walk-areas.md, section 4: a wild area's
id is its scene id, it sits at its own origin) from the built 3D scenes of `meshy_wild_build.py`. No new art: the
saved `<scene>_base.blend` is opened, never saved, and what it renders goes into the file.

    bash tools/blender/bl.sh -b tools/blender/build/forest_base.blend --factory-startup \
        -P tools/blender/meshy_wild_walk.py -- --scene forest --out tools/blender/build/wild/walk-forest.glb
        [--report <json>] [--bake-samples 48] [--shell-px 2048] [--no-bake] [--no-decode]

One scene per run (one Blender at a time). The base blend is the one `meshy_wild_build.py --save` wrote; its scene
must say `wdi_scene` = `--scene`. What the run does, in memory:

  1. The look (`meshy_looks/wild_*.json`): its lights, snow, water and roof snow, as `meshy_village_look.py` applies
     them (its fog volumes, snowfall, world and post are for the stills and are not in a GLB). The cave shells' cut
     (`P_cut_z`, for the cutaway stills) is lifted out of the way.
  2. What renders: every mesh the stills show (not the hidden masters `HM_Sources`, the cutaway pieces, the section
     caps, the shadow-only hulls and proxies, the mist volumes).
  3. Geometry: each mesh decimated once (Blender's collapse) to its share: trees 2,500 triangles inside the map and
     600 outside it, the owner's Meshy models 16,000 (6,000 for the smaller), other pieces 6,000; the ground and the
     cave shell as built. Repeated meshes go under `I_<n>` empties (EXT_mesh_gpu_instancing).
  4. Materials: an image-textured Principled material is kept (its maps at 1024 at most); a constant one too. A
     procedural material (snow-capped Meshy maps, the wood and stone shaders, the ground) is baked in Cycles to its
     albedo on a UV set of its own (`WalkBake`, a 2 cm texel, 1024 at most; the ground on a top-down map up to
     `--shell-px`). A Poly Haven plant keeps its own map and its alpha (alpha mask). A lamp's bulb stays an emitter.
     In the three cave places (cave_entry, cave_gallery, sea_exit) the shell (`HM_Ground`, `HM_Rock*`) is written
     unlit: its albedo on the map and its light (Cycles diffuse, direct and indirect, `--bake-samples`) in its
     vertices (COLOR_0), the form the walker's lantern reads (apps/walk lantern.ts: it lights the base colour and adds
     to the baked light); the models in it keep their lit materials and the scene's lights, so the Area is not
     `wdi_baked` (the viewer would switch those lights off).
  5. Lights: the look's tagged lights that render, at most 24 by energy, punctual (an area light becomes a point light
     of the same power), in the exporter's COMPAT mode with `wdi_exposure` = 2 ^ the look's exposure, as the village.
  6. Collision `HM_Collision_<scene>`: the floor (`HM_Ground`, the water's surface where the map walks on it, the
     gallery's boards) resampled on a 0.75 m grid aligned to the map's tiles; a block 4 m over the ground on every tile
     the game's grid holds solid (`#` wall, `H` hiding spot, `B` body spot; a `D` door tile stays open, so its portal
     can be reached); a 6 m wall round the map's rectangle.
  7. Spawns and portals from `packages/content/data/scenes/<scene>.json`: `Spawn_<scene>_<spawnId>` 5 cm over the
     collision floor at its tile, facing the scene's way; `Portal_<portalId>` on the floor at its door tile with
     {to, toSpawn, kind, wdi_portal_id}. A portal with no target (`se.sea`) is not written (contract, section 4).
  8. The file (glTF binary, Draco, WebP), a report beside it, and, unless `--no-decode`, the decoded collision
     `<file>.collision.f32` (float32, nine numbers a triangle, glTF axes) for the checkers' `--decoded-collision`.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from collections import defaultdict

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import meshy_village_look as lk  # noqa: E402  (the look's merge and its light, snow and water steps)

ROOT = os.path.dirname(os.path.dirname(HERE))
SCENES_DIR = os.path.join(ROOT, "packages", "content", "data", "scenes")
LOOKS = os.path.join(HERE, "meshy_looks")
T0 = time.time()
S = 1.5                     # metres a tile (meshy_wild_build.py)

# scene -> (look file, a cave place: its shell baked with its light and unlit, indoors, the walker's lantern on)
WILD = {
    "forest": ("wild_forest.json", False),
    "forest_deep": ("wild_fen.json", False),
    "cave_entry": ("wild_cave.json", True),
    "cave_gallery": ("wild_cave.json", True),
    "sea_exit": ("wild_sea.json", True),
}
# the picker's words for each spawn (wdi_spawn); its group (wdi_district) is the scene's name
SPAWN_WORDS = {
    ("forest", "gate"): "Inside the forest gate",
    ("forest", "cave_side"): "By the Tin Gallery's mouth",
    ("forest", "deep_side"): "On the trail to the Fenwood",
    ("forest_deep", "wood_side"): "On the trail from Gallows Wood",
    ("forest_deep", "adit_side"): "By the drowned adit",
    ("cave_entry", "mouth"): "Inside the mouth",
    ("cave_entry", "gallery"): "At the head of the gallery passage",
    ("cave_entry", "sea"): "By the sea passage",
    ("cave_gallery", "upper"): "At the foot of the entry passage",
    ("cave_gallery", "fen"): "By the Fenwood adit",
    ("cave_gallery", "sink_landing"): "Under the sinkhole",
    ("sea_exit", "cave"): "At the passage from the caves",
}
FACING = {"e": 0.0, "n": 90.0, "w": 180.0, "s": -90.0}  # degrees counter-clockwise from east (Blender +X)
SOLID = set("#HB")          # the game's solid tiles (packages/content/src/tilemap.ts) less D, whose portal must be reached
BLOCK_H, EDGE_H = 4.0, 6.0  # a solid tile's block over its highest ground; the wall round the map
GRID_M = S / 2              # the floor's collision grid: tile edges and centres
SPAWN_LIFT = 0.05
MAX_LIGHTS = 24
TREE_TRIS, TREE_FAR_TRIS, TREE_FAR_M = 2500, 600, 6.0
TREE_CLOSE_M = 12.0          # trees this near a spawn or a door keep their master mesh: Blender's collapse decimate
                             # cut the pines' needle sheets into shards at walking distance (owner, 2026-12-03)
MODEL_TRIS, MODEL_SMALL_TRIS, OTHER_TRIS = 16000, 6000, 6000
TEX_PX = 1024
ALBEDO_TEXEL_M = 0.02
BAKE_MARGIN = 16            # texels the bake extends each island by (4 left the gaps to the mip levels)
SHELL_NAMES = ("HM_Ground", "HM_Rock")       # a cave's shell (the name, or the name and a suffix)
# A cave place's other pieces baked like its shell (albedo map, light in the vertices, unlit): the sea door's frozen
# lake and far shore, which the viewer otherwise lit with the cave's few lamps alone (owner, 2026-12-01: the arch's
# view onto the ice was black).
SHELL_EXTRA = {"sea_exit": ("HM_Mere", "HM_Water_pools", "HM_FarShore", "HM_LakeDrifts", "HM_LakeRidge")}
# The look's moon (HM_Moon, a sun, set by meshy_village_look.apply_moon) takes part in these places' bakes; it is
# never written to the file (a GLB's sun would light the cave's models through the rock).
MOON_BAKE = {"sea_exit"}
# The ambient floor added to a cave place's baked light (linear, before the viewer's exposure), cool like moonlight
# off snow: where no lamp reaches, most of the shell baked to 0 and an 8-bit vertex colour cannot hold less than 1/255,
# so the rock read as a void (owner, 2026-12-01).
WALK_FILL = {"cave_entry": 0.08, "cave_gallery": 0.08, "sea_exit": 0.08}
FILL_TINT = (0.90, 0.97, 1.10)   # the viewer cools dim baked light itself (lantern.ts fill.cool)
FLOOR_NAMES = ("HM_Ground", "HM_Mere", "HM_GalleryBoards")
FLOOR_PREFIX = ("HM_Water",)
NOT_DRAWN_PREFIX = ("HM_Section", "HM_Cut", "HM_CaveHull", "HM_StillCam")
DRACO = dict(export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
             export_draco_position_quantization=16, export_draco_texcoord_quantization=14,
             export_draco_color_quantization=10)


def log(*a) -> None:
    print(f"[wild {time.time() - T0:7.1f}s]", *a, flush=True)


def tris_of(me) -> int:
    return sum(len(p.vertices) - 2 for p in me.polygons)


def tile_centre(W: int, H: int, tx: float, ty: float) -> tuple[float, float]:
    return ((tx + 0.5 - W / 2) * S, (H / 2 - (ty + 0.5)) * S)


# ================================================================ what renders


def is_volume_only(o) -> bool:
    mats = [s.material for s in o.material_slots if s.material]
    if not mats:
        return False
    for m in mats:
        if not m.use_nodes:
            return False
        out = next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if out is None or out.inputs["Surface"].is_linked:
            return False
    return True


def renders(o, sc) -> bool:
    if o.type != "MESH" or o.name not in sc.objects or o.name not in bpy.context.view_layer.objects:
        return False   # (a collection the view layer leaves out is in no still)
    if o.hide_render or not o.visible_camera or o.get("wdi_volume"):
        return False
    if o.users_collection and all(c.hide_render for c in o.users_collection):
        return False
    if o.name.startswith(NOT_DRAWN_PREFIX) or "Mist" in o.name:
        return False
    if o.get("wdi_model") == "shadow_proxy" or o.name.endswith("_shadow"):
        return False
    return not is_volume_only(o)


# ================================================================ materials


def principled(m):
    return next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m and m.use_nodes else None


def surface_node(m):
    if not m or not m.use_nodes:
        return None
    out = next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None) or \
        next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if out is None or not out.inputs["Surface"].is_linked:
        return None
    return out.inputs["Surface"].links[0].from_node


def classify(m) -> str:
    """img (a Principled with an image straight into Base Color), const, emit (an emitter alone), foliage (a plant's
    image with alpha), bake (anything else: baked to its albedo)."""
    if m is None or not m.use_nodes:
        return "const"
    src = surface_node(m)
    if src is not None and src.type == "EMISSION":
        return "emit"
    bsdf = principled(m)
    imgs = [n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    alpha_img = any(n.outputs["Alpha"].links for n in imgs) or alpha_image(m) is not None
    if alpha_img and diffuse_image(m) is not None:
        return "foliage"
    if bsdf is not None and src is bsdf:
        bc = bsdf.inputs["Base Color"]
        if not bc.is_linked:
            return "const"
        f = bc.links[0].from_node
        if f.type == "TEX_IMAGE" and f.image:
            return "img"
        if f.type == "RGB":
            return "rgb"
    return "bake"


def diffuse_image(m):
    imgs = [n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    for key in ("diff", "albedo", "color", "col_", "base"):
        for n in imgs:
            if key in n.image.name.lower() and "nor" not in n.image.name.lower():
                return n
    with_alpha = [n for n in imgs if n.outputs["Alpha"].links]
    return with_alpha[0] if with_alpha else None


def alpha_image(m):
    """A plant's own alpha map (Poly Haven ships some as a separate `_alpha` image)."""
    for n in m.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image and any(k in n.image.name.lower() for k in ("alpha", "opac")):
            return n
    return None


def foliage_material(m):
    """A Poly Haven plant: its diffuse map and alpha, alpha mask (a Round into Alpha, which the glTF exporter writes as
    MASK at 0.5)."""
    name = f"WF_{m.name}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    src = diffuse_image(m)
    nm = bpy.data.materials.new(name)
    nm.use_nodes = True
    nt = nm.node_tree
    bsdf = principled(nm)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = src.image
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    rnd = nt.nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    a_src = alpha_image(m)
    if a_src is not None and a_src.image != src.image:
        at = nt.nodes.new("ShaderNodeTexImage")
        at.image = a_src.image
        nt.links.new(at.outputs["Color"], rnd.inputs[0])
    else:
        nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
    nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.8
    nm.surface_render_method = "DITHERED"
    nm.use_backface_culling = False
    return nm


def emit_material(m):
    name = f"WE_{m.name}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    em = surface_node(m)
    col = tuple(em.inputs["Color"].default_value)[:3]
    strength = float(em.inputs["Strength"].default_value)
    nm = bpy.data.materials.new(name)
    nm.use_nodes = True
    b = principled(nm)
    b.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    b.inputs["Emission Color"].default_value = (*col, 1.0)
    b.inputs["Emission Strength"].default_value = max(0.0, min(4.0, strength))
    return nm


def rgb_to_const(m) -> None:
    b = principled(m)
    f = b.inputs["Base Color"].links[0].from_node
    b.inputs["Base Color"].default_value = tuple(f.outputs[0].default_value)
    m.node_tree.links.remove(b.inputs["Base Color"].links[0])


def baked_material(name: str, img, uv: str, unlit: bool, light_attr: str | None = None):
    nm = bpy.data.materials.new(name)
    nm.use_nodes = True
    nt = nm.node_tree
    bsdf = principled(nm)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = uv
    nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
    if unlit:
        # the glTF exporter writes KHR_materials_unlit for a colour linked straight into the output's Surface
        # (io_scene_gltf2 exp/material/unlit.py, detect_shadeless_material)
        out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
        nt.nodes.remove(bsdf)
        col = tex.outputs["Color"]
        if light_attr:   # base colour x COLOR_0 (the exporter's "texture times colour attribute" form)
            attr = nt.nodes.new("ShaderNodeVertexColor")
            attr.layer_name = light_attr
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            nt.links.new(tex.outputs["Color"], mix.inputs["A"])
            nt.links.new(attr.outputs["Color"], mix.inputs["B"])
            col = mix.outputs["Result"]
        # the light-path trick (as meshy_room_build.py's unlit tree): only this form carries COLOR_0 into the file
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs["Strength"].default_value = 1.0
        nt.links.new(col, em.inputs["Color"])
        lp = nt.nodes.new("ShaderNodeLightPath")
        ms = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(lp.outputs["Is Camera Ray"], ms.inputs[0])
        nt.links.new(nt.nodes.new("ShaderNodeBsdfTransparent").outputs[0], ms.inputs[1])
        nt.links.new(em.outputs[0], ms.inputs[2])
        nt.links.new(ms.outputs[0], out.inputs["Surface"])
    else:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.85
    return nm


# ================================================================ geometry


def mesh_area(me) -> float:
    return sum(p.area for p in me.polygons)


def decimated(me, target: int, sc):
    n = tris_of(me)
    if n <= target:
        return me
    tmp = bpy.data.objects.new("WW_decimate", me)
    sc.collection.objects.link(tmp)
    mod = tmp.modifiers.new("d", "DECIMATE")
    mod.ratio = max(0.01, target / n)
    mod.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    new = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    new.name = f"{me.name}@ww{target}"
    bpy.data.objects.remove(tmp, do_unlink=True)
    return new


def apply_modifiers(o) -> None:
    if not o.modifiers:
        return
    dg = bpy.context.evaluated_depsgraph_get()
    new = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o.modifiers.clear()
    o.data = new


def in_view(o):
    """`o` in the view layer, shown and renderable (an operator and a bake need it so); returns the view layer."""
    vl = bpy.context.view_layer
    if o.name not in vl.objects:   # in a collection the view layer leaves out: from the scene's own collection
        bpy.context.scene.collection.objects.link(o)
        vl.update()
    o.hide_render = False
    o.hide_set(False)
    return vl


def smart_uv(o, layer: str) -> None:
    in_view(o)
    me = o.data
    uv = me.uv_layers.get(layer) or me.uv_layers.new(name=layer)
    me.uv_layers.active = uv
    for ob in bpy.context.view_layer.objects:
        ob.select_set(False)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.004, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def planar_uv(o, layer: str, rect) -> None:
    me = o.data
    uv = me.uv_layers.get(layer) or me.uv_layers.new(name=layer)
    M = o.matrix_world
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3) @ np.array(M.to_3x3()).T + np.array(M.translation)
    lv = np.empty(len(me.loops), np.int64)
    me.loops.foreach_get("vertex_index", lv)
    x0, y0, x1, y1 = rect
    u = (co[lv, 0] - x0) / (x1 - x0)
    v = (co[lv, 1] - y0) / (y1 - y0)
    uv.data.foreach_set("uv", np.stack([u, v], axis=1).ravel())


def fill_unbaked(img) -> float:
    """The texels no island covers (left black by the bake's clear) set to the mean of the baked ones; returns their
    share. Black between the islands bled into them in the viewer's smaller mip levels, so far rock drew as black
    patches with the islands' edges (owner, 2026-12-01: the sea door's vault)."""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    empty = px[:, :3].max(axis=1) <= 0.0
    share = float(empty.mean())
    if 0.0 < share < 1.0:
        px[empty, :3] = px[~empty, :3].mean(axis=0)
        img.pixels.foreach_set(px.ravel())
    return share


def bake_object(o, img, uv: str, mats, light: bool, samples: int) -> float:
    """Cycles: bake `mats` of `o` into `img` on its UV set `uv`: the albedo, or with `light` the diffuse light
    (direct, indirect, colour)."""
    t = time.time()
    sc = bpy.context.scene
    sc.cycles.samples = samples if light else 4
    log(f"bake {'light' if light else 'albedo'} {o.name}: {img.size[0]} px, {len(o.data.polygons)} faces, {len(mats)} materials")
    for m in mats:
        nt = m.node_tree
        node = nt.nodes.get("WW_target") or nt.nodes.new("ShaderNodeTexImage")
        node.name = "WW_target"
        node.image = img
        nt.nodes.active = node
        node.select = True
    vl = in_view(o)
    for ob in vl.objects:
        ob.select_set(False)
    vl.objects.active = o
    o.select_set(True)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT", "COLOR"} if light else {"COLOR"},
                        margin=BAKE_MARGIN, margin_type="EXTEND", uv_layer=uv, use_clear=True, target="IMAGE_TEXTURES")
    fill_unbaked(img)
    img.pack()
    return time.time() - t


def bake_vertex_light(o, mats, samples: int) -> float:
    """Cycles: the diffuse light (direct and indirect, without the surface's colour) at each corner of `o`, into its
    colour attribute `WalkLight` (float, linear)."""
    t = time.time()
    sc = bpy.context.scene
    sc.cycles.samples = samples
    me = o.data
    attr = me.color_attributes.get("WalkLight") or me.color_attributes.new("WalkLight", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find("WalkLight")
    log(f"bake light {o.name}: {len(me.loops)} corners, {samples} samples")
    vl = in_view(o)
    for ob in vl.objects:
        ob.select_set(False)
    vl.objects.active = o
    o.select_set(True)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, target="VERTEX_COLORS", use_clear=True)
    return time.time() - t


def q_moon_on(look: dict) -> bool:
    return bool(look.get("moon", {}).get("on", True))


def add_fill(o, fill: float) -> tuple[float, float]:
    """Add the ambient floor `fill` (luminance, FILL_TINT's hue) to `o`'s WalkLight; returns the share of corners
    below 1/255 before and after."""
    attr = o.data.color_attributes["WalkLight"]
    n = len(attr.data)
    c = np.empty(n * 4, dtype=np.float32)
    attr.data.foreach_get("color", c)
    c = c.reshape(-1, 4)
    lum = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    tint = np.array(FILL_TINT, dtype=np.float32)
    tint /= float(tint @ lum)
    dark0 = float(((c[:, :3] @ lum) < 1.0 / 255.0).mean()) if n else 0.0
    c[:, :3] += fill * tint
    attr.data.foreach_set("color", c.ravel())
    dark1 = float(((c[:, :3] @ lum) < 1.0 / 255.0).mean()) if n else 0.0
    return dark0, dark1


# ================================================================ the run


class Wild:
    def __init__(self, args):
        self.a = args
        self.sc = bpy.context.scene
        self.scene_id = args.scene
        if self.sc.get("wdi_scene") != self.scene_id:
            raise SystemExit(f"the open blend's scene says wdi_scene={self.sc.get('wdi_scene')!r}, not {self.scene_id!r}")
        with open(os.path.join(SCENES_DIR, f"{self.scene_id}.json"), encoding="utf-8") as fh:
            self.game = json.load(fh)
        self.W, self.H = int(self.game["size"]["w"]), int(self.game["size"]["h"])
        look_file, self.cave = WILD[self.scene_id]
        with open(os.path.join(LOOKS, look_file), encoding="utf-8") as fh:
            self.look = lk.merge(lk.DEFAULT, json.load(fh))
        self.look_file = look_file
        self.rect = (-self.W * S / 2, -self.H * S / 2, self.W * S / 2, self.H * S / 2)
        self.rep = dict(scene=self.scene_id, name=self.game["name"], look=look_file, cave=self.cave, steps={})

    def step(self, name, fn):
        t = time.time()
        out = fn()
        self.rep["steps"][name] = round(time.time() - t, 1)
        log(name, f"{time.time() - t:.1f}s")
        return out

    # ------------------------------------------------------------ 1. the look
    def apply_look(self):
        q = self.look
        lk.apply_lights(self.sc, q["lights"])
        lk.apply_ground(self.sc, q["snow"])
        lk.apply_water(self.sc, q["water"])
        lk.apply_roof_snow(self.sc, q["snow"])
        if self.scene_id in MOON_BAKE:
            lk.apply_moon(self.sc, q["moon"])
        for m in bpy.data.materials:
            if m.node_tree is not None and "P_cut_z" in m.node_tree.nodes:
                m.node_tree.nodes["P_cut_z"].outputs[0].default_value = 1.0e4

    # ------------------------------------------------------------ 2. what renders, and the lights
    def gather(self):
        sc = self.sc
        self.objs = [o for o in sc.objects if renders(o, sc)]
        keep_names = {o.name for o in self.objs}
        dropped = sorted(o.name for o in sc.objects if o.type == "MESH" and o.name not in keep_names)
        self.rep["meshes_drawn"] = len(self.objs)
        self.rep["meshes_left_out"] = len(dropped)
        self.rep["left_out_named"] = [n for n in dropped if n.startswith("HM_")]
        lights = []
        for o in sc.objects:
            if o.type != "LIGHT":
                continue
            if o.name == "HM_Moon" and self.scene_id in MOON_BAKE and q_moon_on(self.look):
                continue        # in the bakes, not in the file (hierarchy() keeps only self.lights)
            tagged = bool(o.get("wdi_light"))
            if not tagged or o.hide_render or o.data.type == "SUN" or o.data.energy <= 0:
                o.hide_render = True    # a still's own light (the cutaway's fill and moon) is in no bake and no file
                continue
            lights.append(o)
        lights.sort(key=lambda o: -o.data.energy)
        self.lights = lights[:MAX_LIGHTS]
        self.rep["lights"] = [dict(name=o.name, kind=o.get("wdi_light"), type=o.data.type, energy=round(o.data.energy, 2))
                              for o in self.lights]
        self.rep["lights_dropped"] = [o.name for o in lights[MAX_LIGHTS:]]
        for o in self.objs:   # a drawn object also linked into a collection the stills keep from the render: Cycles
            for c in list(o.users_collection):   # bakes only what renders, so it leaves that collection
                if c.hide_render:
                    if sc.collection not in o.users_collection:
                        sc.collection.objects.link(o)
                    c.objects.unlink(o)
        for o in sc.objects:   # nothing that is not drawn takes part in a bake but the hulls that hold the light in
            if o.type == "MESH" and o.name not in keep_names and not o.name.startswith("HM_CaveHull"):
                o.hide_render = True
        log(f"{len(self.objs)} meshes drawn, {len(dropped)} left out, {len(self.lights)} lights")

    # ------------------------------------------------------------ 3. geometry
    def geometry(self):
        sc = self.sc
        x0, y0, x1, y1 = self.rect
        forest = bpy.data.collections.get("HM_Forest")
        forest_objs = set(forest.all_objects) if forest else set()
        for o in self.objs:
            apply_modifiers(o)
            if any(s.link == "OBJECT" for s in o.material_slots):   # the file's materials are its meshes'
                mats = [s.material for s in o.material_slots]
                o.data = o.data.copy()
                for i, s in enumerate(o.material_slots):
                    s.link = "DATA"
                    o.data.materials[i] = mats[i]
        by_mesh = defaultdict(list)
        for o in self.objs:
            by_mesh[o.data.name].append(o)
        before = after = 0
        # where the walker stands: the scene's spawns and its doors (tile centres, as nodes() places them)
        stands = [tile_centre(self.W, self.H, q["x"], q["y"]) for q in self.game["spawns"] + self.game["portals"]]
        n_close = 0
        for mname, users in by_mesh.items():
            me = users[0].data
            n = tris_of(me)
            before += n * len(users)
            o0 = users[0]
            if o0.name.startswith(SHELL_NAMES) or o0.name.startswith(FLOOR_NAMES) or o0.name.startswith(FLOOR_PREFIX):
                after += n * len(users)
                continue
            if o0 in forest_objs:
                close, near, far = [], [], []
                for o in users:
                    p = o.matrix_world.translation
                    inside = x0 - TREE_FAR_M <= p.x <= x1 + TREE_FAR_M and y0 - TREE_FAR_M <= p.y <= y1 + TREE_FAR_M
                    if any((p.x - qx) ** 2 + (p.y - qy) ** 2 <= TREE_CLOSE_M ** 2 for qx, qy in stands):
                        close.append(o)
                    else:
                        (near if inside else far).append(o)
                after += n * len(close)
                n_close += len(close)
                for group, cap in ((near, TREE_TRIS), (far, TREE_FAR_TRIS)):
                    if group:
                        new = decimated(me, cap, sc)
                        for o in group:
                            o.data = new
                        after += tris_of(new) * len(group)
                continue
            cap = (MODEL_TRIS if n > 30000 else MODEL_SMALL_TRIS) if o0.get("wdi_model") else OTHER_TRIS
            new = decimated(me, cap, sc)
            for o in users:
                o.data = new
            after += tris_of(new) * len(users)
        self.rep["triangles_before"], self.rep["triangles_after"] = before, after
        self.rep["trees_close"] = dict(count=n_close, radius_m=TREE_CLOSE_M)
        heavy = defaultdict(lambda: [0, 0])
        for o in self.objs:
            h = heavy[o.data.name]
            h[0] += tris_of(o.data)
            h[1] += 1
        self.rep["heaviest"] = sorted(([k, v[0], v[1]] for k, v in heavy.items()), key=lambda r: -r[1])[:15]
        log(f"triangles {before:,} -> {after:,} ({len(by_mesh)} meshes)")

    # ------------------------------------------------------------ 4. materials
    def materials(self):
        sc = self.sc
        sc.render.engine = "CYCLES"
        sc.cycles.device = "CPU"
        sc.cycles.use_denoising = False
        sc.cycles.max_bounces = 4
        sc.render.bake.margin = 4
        kinds = {}
        by_mesh = defaultdict(list)
        for o in self.objs:
            by_mesh[o.data.name].append(o)
        n_bakes, bake_s, light_s = 0, 0.0, 0.0
        if self.cave and not self.a.no_bake:
            # the shell's light first, while every material still is the build's own
            shell = SHELL_NAMES + SHELL_EXTRA.get(self.scene_id, ())
            fill = WALK_FILL.get(self.scene_id, 0.0)
            fills = {}
            for o in self.objs:
                if not o.name.startswith(shell):
                    continue
                if o.data.users > 1:
                    o.data = o.data.copy()
                me = o.data
                px = self.a.shell_px
                img = bpy.data.images.new(f"WL_{o.name}", px, px, alpha=False)
                if o.name.startswith("HM_Ground"):
                    planar_uv(o, "WalkBake", self.rect)
                else:
                    smart_uv(o, "WalkBake")
                mats = [s.material for s in o.material_slots if s.material]
                # the albedo on the map, the light in the vertices (the viewer's lantern lights the albedo and adds
                # to the baked light: apps/walk lantern.ts)
                bake_s += bake_object(o, img, "WalkBake", mats, False, 4)
                light_s += bake_vertex_light(o, mats, self.a.bake_samples)
                if fill > 0.0:
                    d0, d1 = add_fill(o, fill)
                    fills[o.name] = dict(dark_before=round(d0, 4), dark_after=round(d1, 4))
                nm =baked_material(f"WL_{o.name}", img, "WalkBake", unlit=True, light_attr="WalkLight")
                me.materials.clear()
                me.materials.append(nm)
                for uvl in [u.name for u in me.uv_layers if u.name != "WalkBake"]:
                    me.uv_layers.remove(me.uv_layers[uvl])
                o["wdi_shell_baked"] = True
                n_bakes += 1
                log(f"shell light bake {o.name}: {px} px, {light_s:.0f}s so far")
            self.rep["fill"] = dict(luminance=fill, tint=list(FILL_TINT), objects=fills,
                                    moon_in_bake=self.scene_id in MOON_BAKE and q_moon_on(self.look))
        for mname, users in by_mesh.items():
            o = users[0]
            if o.get("wdi_shell_baked"):
                continue
            me = o.data
            need = []
            for i, m in enumerate(me.materials):
                k = kinds.get(m.name) if m else "const"
                if m is not None and k is None:
                    k = kinds[m.name] = classify(m)
                if k == "rgb":
                    rgb_to_const(m)
                    kinds[m.name] = "const"
                elif k == "foliage":
                    me.materials[i] = foliage_material(m)
                elif k == "emit":
                    me.materials[i] = emit_material(m)
                elif k == "bake":
                    need.append(i)
            if not need or self.a.no_bake:
                if need:   # the smoke run: a grey stand-in where a bake would go
                    grey = bpy.data.materials.get("WW_grey") or bpy.data.materials.new("WW_grey")
                    for i in need:
                        me.materials[i] = grey
                continue
            if me.users > len(users):
                me = me.copy()
                for u in users:
                    u.data = me
            ground = o.name.startswith("HM_Ground")
            if ground:
                px = self.a.shell_px
                planar_uv(o, "WalkBake", self.rect)
            else:
                area = sum(p.area for p in me.polygons if p.material_index in need) * max(o.matrix_world.to_scale()) ** 2
                px = int(2 ** math.ceil(math.log2(max(64.0, math.sqrt(max(area, 1e-4)) / ALBEDO_TEXEL_M))))
                px = max(64, min(TEX_PX if len(me.polygons) >= 1000 else 256, px))   # a far LOD: 256 at most
                first = me.uv_layers[0].name if len(me.uv_layers) else None
                smart_uv(o, "WalkBake")
                if first:
                    me.uv_layers[first].active_render = True
            img = bpy.data.images.new(f"WA_{me.name}", px, px, alpha=False)
            # every material of the object takes the target (Cycles wants one in each); only `need` is replaced
            mats = list({m.name: m for m in me.materials if m is not None}.values())
            try:
                bake_s += bake_object(o, img, "WalkBake", mats, False, 4)
            except RuntimeError as e:   # written down, and the faces take the grey stand-in
                self.rep.setdefault("bake_failed", []).append(f"{o.name}: {e}")
                log("BAKE FAILED", o.name, e)
                grey = bpy.data.materials.get("WW_grey") or bpy.data.materials.new("WW_grey")
                for i in need:
                    me.materials[i] = grey
                continue
            nm = baked_material(f"WA_{me.name}", img, "WalkBake", unlit=False)
            for i in need:
                me.materials[i] = nm
            n_bakes += 1
        # the kept maps at TEX_PX at most
        scaled = 0
        for img in bpy.data.images:
            if img.size[0] > TEX_PX or img.size[1] > TEX_PX:
                if img.name.startswith(("WL_", "WA_HM_Ground")):
                    continue
                w, h = img.size
                f = TEX_PX / max(w, h)
                img.scale(max(1, int(w * f)), max(1, int(h * f)))
                scaled += 1
        self.rep["bakes"] = dict(count=n_bakes, albedo_s=round(bake_s, 1), light_s=round(light_s, 1), maps_scaled=scaled)
        self.rep["material_kinds"] = dict(sorted({k: sum(1 for v in kinds.values() if v == k) for k in set(kinds.values())}.items()))
        log(f"materials: {self.rep['material_kinds']}, {n_bakes} bakes ({bake_s:.0f}s albedo, {light_s:.0f}s light), {scaled} maps scaled")

    # ------------------------------------------------------------ 6. the floor and collision
    def floor_bvh(self):
        parts = []
        for o in self.sc.objects:
            if o.type != "MESH" or not (o.name in FLOOR_NAMES or o.name.startswith(FLOOR_PREFIX) or o.name.startswith("HM_Ground")):
                continue
            dg = bpy.context.evaluated_depsgraph_get()
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            M = o.matrix_world
            verts = [M @ v.co for v in me.vertices]
            polys = [tuple(p.vertices) for p in me.polygons]
            parts.append((verts, polys))
            ev.to_mesh_clear()
        verts, polys, off = [], [], 0
        for v, p in parts:
            verts += v
            polys += [tuple(i + off for i in f) for f in p]
            off += len(v)
        self.rep["floor_parts"] = len(parts)
        return BVHTree.FromPolygons(verts, polys, all_triangles=False) if polys else None

    def collision(self):
        bvh = self.floor_bvh()
        W, H = self.W, self.H
        x0, y0, x1, y1 = self.rect
        nx, ny = int(round((x1 - x0) / GRID_M)), int(round((y1 - y0) / GRID_M))
        hz = np.full((ny + 1, nx + 1), np.nan)
        top = 200.0
        for j in range(ny + 1):
            y = y0 + j * GRID_M
            for i in range(nx + 1):
                x = x0 + i * GRID_M
                best = None
                o = Vector((x, y, top))
                d = Vector((0.0, 0.0, -1.0))
                # the highest floor surface: the first hit from above against the floor alone
                hit = bvh.ray_cast(o, d, 2 * top) if bvh else (None,)
                if hit[0] is not None:
                    best = hit[0].z
                if best is not None:
                    hz[j, i] = best
        miss = int(np.isnan(hz).sum())
        if miss:   # a hole in the floor (a pool, a shaft): its neighbours' height, spread in
            for _ in range(64):
                if not np.isnan(hz).any():
                    break
                pad = np.pad(hz, 1, constant_values=np.nan)
                stack = np.stack([pad[1:-1, :-2], pad[1:-1, 2:], pad[:-2, 1:-1], pad[2:, 1:-1]])
                fill = np.nanmean(np.where(np.isnan(stack), np.nan, stack), axis=0) if not np.isnan(stack).all() else None
                if fill is None:
                    break
                hz = np.where(np.isnan(hz), fill, hz)
            hz = np.nan_to_num(hz, nan=0.0)
        self.hz, self.grid = hz, (x0, y0, nx, ny)
        verts, faces = [], []
        for j in range(ny + 1):
            for i in range(nx + 1):
                verts.append((x0 + i * GRID_M, y0 + j * GRID_M, float(hz[j, i])))
        for j in range(ny):
            for i in range(nx):
                a = j * (nx + 1) + i
                faces.append((a, a + 1, a + nx + 2))
                faces.append((a, a + nx + 2, a + nx + 1))
        ground_tris = len(faces)

        def box(xa, ya, xb, yb, za, zb):
            n = len(verts)
            for (x, y) in ((xa, ya), (xb, ya), (xb, yb), (xa, yb)):
                verts.append((x, y, za))
            for (x, y) in ((xa, ya), (xb, ya), (xb, yb), (xa, yb)):
                verts.append((x, y, zb))
            q = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)]
            for f in q:
                faces.append((n + f[0], n + f[1], n + f[2]))
                faces.append((n + f[0], n + f[2], n + f[3]))

        def tile_z(tx, ty):
            i0, j1 = 2 * tx, 2 * (H - ty)     # grid indices of the tile's west and north edges
            sub = hz[j1 - 2:j1 + 1, i0:i0 + 3]
            return float(sub.min()), float(sub.max())

        blocks = 0
        grid = self.game["grid"]
        for ty in range(H):
            row = grid[ty]
            tx = 0
            while tx < W:
                if row[tx] not in SOLID:
                    tx += 1
                    continue
                t1 = tx
                while t1 + 1 < W and row[t1 + 1] in SOLID:
                    t1 += 1
                lo, hi = math.inf, -math.inf
                for t in range(tx, t1 + 1):
                    a, b = tile_z(t, ty)
                    lo, hi = min(lo, a), max(hi, b)
                xa = x0 + tx * S
                xb = x0 + (t1 + 1) * S
                yb = y1 - ty * S
                ya = yb - S
                box(xa, ya, xb, yb, lo - 1.0, hi + BLOCK_H)
                blocks += 1
                tx = t1 + 1
        lo, hi = float(hz.min()), float(hz.max())
        t = 0.2
        box(x0 - t, y0 - t, x0, y1 + t, lo - 2.0, hi + EDGE_H)
        box(x1, y0 - t, x1 + t, y1 + t, lo - 2.0, hi + EDGE_H)
        box(x0, y0 - t, x1, y0, lo - 2.0, hi + EDGE_H)
        box(x0, y1, x1, y1 + t, lo - 2.0, hi + EDGE_H)
        me = bpy.data.meshes.new(f"HM_Collision_{self.scene_id}")
        me.from_pydata(verts, [], faces)
        me.update()
        co = bpy.data.objects.new(f"HM_Collision_{self.scene_id}", me)
        self.sc.collection.objects.link(co)
        co["wdi_collision"] = True
        self.coll = co
        self.rep["collision"] = dict(triangles=len(faces), ground_triangles=ground_tris, blocks=blocks, floor_misses=miss,
                                     ground_z=[round(lo, 3), round(hi, 3)])
        log("collision", self.rep["collision"])

    def floor_at(self, x, y) -> float:
        x0, y0, nx, ny = self.grid
        i = min(nx, max(0, int(round((x - x0) / GRID_M))))
        j = min(ny, max(0, int(round((y - y0) / GRID_M))))
        return float(self.hz[j, i])

    # ------------------------------------------------------------ 7. the Area, spawns, portals
    def nodes(self):
        sc = self.sc
        q = self.look
        root = bpy.data.objects.new(f"Area_{self.scene_id}", None)
        sc.collection.objects.link(root)
        root["wdi_area"] = self.scene_id
        root["wdi_kind"] = "wild"
        root["wdi_scene"] = self.scene_id
        root["wdi_name"] = self.game["name"]
        root["wdi_walk_region"] = [float(v) for v in self.rect]
        root["wdi_exposure"] = 2.0 ** float(q["color"]["exposure"])
        root["fog_color"] = [round(float(v), 4) for v in q["sky"]["horizon"][:3]]
        root["fog_density"] = float(q["fog"]["density"])
        if self.cave:
            root["wdi_indoor"] = True
            root["wdi_lantern"] = True
        root["wdi_light_mode"] = "COMPAT"
        root["wdi_look"] = f"tools/blender/meshy_looks/{self.look_file}"
        self.root = root
        W, H = self.W, self.H
        spawns, portals = [], []
        for s in self.game["spawns"]:
            x, y = tile_centre(W, H, s["x"], s["y"])
            z = self.floor_at(x, y) + SPAWN_LIFT
            e = bpy.data.objects.new(f"Spawn_{self.scene_id}_{s['id']}", None)
            sc.collection.objects.link(e)
            theta = FACING[s["facing"]]
            e.location = (x, y, z)
            e.rotation_euler = (0.0, 0.0, math.radians(theta - 90.0))   # local +Y (glTF -Z) along the facing
            e["wdi_spawn"] = SPAWN_WORDS.get((self.scene_id, s["id"]), s["id"].replace("_", " ").capitalize())
            e["wdi_district"] = self.game["name"]
            e["wdi_facing"] = s["facing"]
            e["wdi_facing_deg"] = theta
            e.parent = root
            spawns.append(dict(id=e.name[6:], xy=[round(x, 3), round(y, 3)], z=round(z, 3)))
        for p in self.game["portals"]:
            if not p.get("to") or not p.get("toSpawn"):
                continue
            x, y = tile_centre(W, H, p["x"], p["y"])
            z = self.floor_at(x, y) + 0.02
            e = bpy.data.objects.new(f"Portal_{p['id']}", None)
            sc.collection.objects.link(e)
            e.location = (x, y, z)
            e["to"] = p["to"]
            e["toSpawn"] = p["toSpawn"]
            e["kind"] = p["kind"]
            e["wdi_portal_id"] = p["id"]
            if p.get("oneWay"):
                e["wdi_one_way"] = True
            e.parent = root
            portals.append(dict(id=p["id"], to=p["to"], toSpawn=p["toSpawn"], xy=[round(x, 3), round(y, 3)]))
        self.rep["spawns"], self.rep["portals"] = spawns, portals
        log(f"{len(spawns)} spawns, {len(portals)} portals")

    # ------------------------------------------------------------ the hierarchy and the file
    def hierarchy(self):
        sc = self.sc
        root = self.root
        keep = set(self.objs) | set(self.lights) | {root, self.coll} | set(root.children)
        for o in self.objs + self.lights:   # loose from parents that are not kept, where they stand
            if o.parent is not None:
                mw = o.matrix_world.copy()
                o.parent = None
                o.matrix_world = mw
        # area lights become point lights of the same power (glTF's punctual lights have no area)
        for o in self.lights:
            if o.data.type == "AREA":
                pd = bpy.data.lights.new(f"{o.data.name}_pt", "POINT")
                pd.energy, pd.color = o.data.energy, o.data.color
                pd.shadow_soft_size = 0.1
                o.data = pd
        for o in list(sc.objects):
            if o not in keep:
                bpy.data.objects.remove(o, do_unlink=True)
        by_mesh = defaultdict(list)
        for o in self.objs:
            by_mesh[o.data.name].append(o)
        groups = 0
        for mname, users in sorted(by_mesh.items()):
            parent = root
            if len(users) > 1 and len(users[0].data.materials) <= 1:
                parent = bpy.data.objects.new(f"I_{groups}", None)
                sc.collection.objects.link(parent)
                parent.parent = root
                groups += 1
            for o in users:
                mw = o.matrix_world.copy()
                o.parent = parent
                o.matrix_parent_inverse = Matrix.Identity(4)
                o.matrix_world = mw
        for o in self.lights:
            mw = o.matrix_world.copy()
            o.parent = root
            o.matrix_parent_inverse = Matrix.Identity(4)
            o.matrix_world = mw
        for k in list(sc.keys()):
            if k not in ("wdi_tile_m", "wdi_map_w", "wdi_map_h", "wdi_scene", "wdi_biome"):
                del sc[k]
        if self.cave:
            sc["wdi_lantern"] = True
        for c in list(bpy.data.collections):
            c.hide_render = False
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
        self.rep["instanced_groups"] = groups
        self.rep["images"] = len([i for i in bpy.data.images if i.users])

    def export(self):
        out = os.path.abspath(self.a.out)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        for o in self.objs:
            if o.get("wdi_shell_baked"):
                log(f"shell {o.name}: colour attributes {[a.name for a in o.data.color_attributes]}, "
                    f"materials {[m.name for m in o.data.materials]}")
        bpy.ops.export_scene.gltf(
            filepath=out, export_format="GLB", use_active_scene=True, use_renderable=True,
            export_apply=False, export_gpu_instances=True, export_extras=True, export_yup=True,
            export_image_format="WEBP", export_image_quality=80, export_lights=True,
            export_import_convert_lighting_mode="COMPAT", export_animations=False, export_cameras=False,
            export_vertex_color="MATERIAL", export_all_vertex_colors=False,
            export_active_vertex_color_when_no_material=False, export_tangents=False, **DRACO)
        self.rep["bytes"] = os.path.getsize(out)
        log("exported", out, self.rep["bytes"])

    def run(self):
        self.step("look", self.apply_look)
        self.step("gather", self.gather)
        self.step("geometry", self.geometry)
        self.step("collision", self.collision)   # before the bakes change the floor's materials (not its shape)
        self.step("materials", self.materials)
        self.step("nodes", self.nodes)
        self.step("hierarchy", self.hierarchy)
        self.step("export", self.export)


def decode_collision(path) -> dict:
    """Import the written file (Blender decodes its Draco data) and write its collision triangles beside it, in glTF
    axes, float32 x 9 a triangle: `<file>.collision.f32` (as tools/blender/meshy_walk_cut.py does for the village)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path), import_webp_texture=True)
    bpy.context.view_layer.update()
    cols = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith("HM_Collision")]
    if len(cols) != 1:
        raise RuntimeError("%s: %d collision meshes" % (path, len(cols)))
    o = cols[0]
    me = o.data
    me.calc_loop_triangles()
    M = o.matrix_world
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3) @ np.array(M.to_3x3()).T + np.array(M.translation)
    tri = np.empty(len(me.loop_triangles) * 3, np.int64)
    me.loop_triangles.foreach_get("vertices", tri)
    P = co[tri.reshape(-1, 3)]
    G = np.stack([P[..., 0], P[..., 2], -P[..., 1]], axis=-1).astype("<f4")
    out = path + ".collision.f32"
    with open(out, "wb") as fh:
        fh.write(G.tobytes())
    return dict(file=os.path.basename(out), triangles=len(G))


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="meshy_wild_walk.py")
    p.add_argument("--scene", required=True, choices=sorted(WILD))
    p.add_argument("--out", required=True)
    p.add_argument("--report", default=None, help="default: <out> with _report.json")
    p.add_argument("--bake-samples", type=int, default=48, help="Cycles samples of a cave shell's light bake")
    p.add_argument("--shell-px", type=int, default=2048, help="the ground's map, and a cave shell's light map")
    p.add_argument("--no-bake", action="store_true", help="smoke run: no Cycles bakes (grey where a bake would go)")
    p.add_argument("--no-decode", action="store_true", help="do not write <file>.collision.f32")
    a = p.parse_args(argv)
    w = Wild(a)
    w.run()
    rep = w.rep
    if not a.no_decode:
        rep["decoded"] = decode_collision(a.out)
    rep["seconds"] = round(time.time() - T0, 1)
    path = a.report or os.path.splitext(a.out)[0] + "_report.json"
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(rep, fh, indent=1)
    log("report", path)


if __name__ == "__main__":
    main()
