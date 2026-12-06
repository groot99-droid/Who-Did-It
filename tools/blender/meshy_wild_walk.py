"""HollowMere's wild places as walk areas: one GLB per wild scene (Gallows Wood, The Fenwood, the Tin Gallery mouth,
The Flooded Gallery and the sea door), written to the walk-area contract (docs/walk-areas.md, section 4: a wild area's
id is its scene id, it sits at its own origin) from the built 3D scenes of `meshy_wild_build.py`. No new art: the
saved `<scene>_base.blend` is opened, never saved, and what it renders goes into the file.

    bash tools/blender/bl.sh -b tools/blender/build/forest_base.blend --factory-startup \
        -P tools/blender/meshy_wild_walk.py -- --scene forest --out tools/blender/build/wild/walk-forest.glb
        [--report <json>] [--bake-samples 48] [--shell-px 1024] [--no-bake] [--no-decode]

One scene per run (one Blender at a time). The base blend is the one `meshy_wild_build.py --save` wrote; its scene
must say `wdi_scene` = `--scene`. What the run does, in memory:

  1. The look (`meshy_looks/wild_*.json`): its lights, snow, water and roof snow, as `meshy_village_look.py` applies
     them (its fog volumes, snowfall, world and post are for the stills and are not in a GLB). The cave shells' cut
     (`P_cut_z`, for the cutaway stills) is lifted out of the way.
  2. What renders: every mesh the stills show (not the hidden masters `HM_Sources`, the cutaway pieces, the section
     caps, the shadow-only hulls and proxies, the mist volumes).
  3. Geometry: each mesh simplified once from its hidden master (meshoptimizer, through `meshy_walk_export`, borders
     locked but on the pines' needle cards; never Blender's collapse, which tore these meshes into shards) to its
     share, never above the count the build placed and never above its cap: trees 2,500 triangles inside the map and
     600 outside it, the owner's Meshy models 16,000 (6,000 for the smaller), other pieces 6,000. A piece within
     TREE_CLOSE_M of a spawn or a door (a tree within TREE_CLOSE_TREES_M) is drawn from its master up to the close
     caps (MASTER_CLOSE_MAX, SCAN_CLOSE_MAX and SCAN_CLOSE_PER_M; a close tree placed as a build LOD at
     TREE_CLOSE_TRIS); the forest's grass, ferns and roots near the walker keep their placed mesh; the ground and the
     cave shell as built. Repeated meshes go under `I_<n>` empties (EXT_mesh_gpu_instancing).
  4. Materials: an image-textured Principled material is kept (its maps at 1024 at most); a constant one too. A
     procedural material (snow-capped Meshy maps, the wood and stone shaders, the ground) is baked in Cycles to its
     albedo on a UV set of its own (`WalkBake`, packed islands, a 2 cm texel, 1024 at most; the ground on a top-down
     map of `--shell-px`, default 2048); a piece whose own atlas is clean bakes onto a copy of it (ATLAS_MIN_COVER),
     a fresh unwrap is checked to lie in the square and cover it (smart_uv), a map that bakes black is listed in the
     report (`bakes.black`), and a LOD carries its master's colour attributes (carry_attributes). A piece simplified
     past its UVs has its master's look baked across (selected to active). A Poly Haven plant keeps its own map and its alpha (alpha mask). A lamp's bulb stays an emitter.
     In the three cave places (cave_entry, cave_gallery, sea_exit) the shell (`HM_Ground`, `HM_Rock*`, the water
     pieces) is written unlit: its albedo on a cube-projected, packed map (the floor's top-down over the walk's
     rectangle) sized by area within SHELL_MB (`--shell-px`
     is not used there), and its light
     (Cycles diffuse, direct and indirect, `--bake-samples`, one value a vertex, smoothed) in its vertices (COLOR_0),
     the form the walker's lantern reads (apps/walk lantern.ts: it lights the base colour and adds to the baked light);
     the models in it keep their lit materials and the scene's lights, so the Area is not `wdi_baked` (the viewer
     would switch those lights off). A cave place's fog is the ink, CAVE_FOG, baked or not.
  5. Lights: the look's tagged lights that render, at most 24 by energy, punctual (an area light becomes a point light
     of the same power), in the exporter's COMPAT mode with `wdi_exposure` = 2 ^ the look's exposure, as the village.
  6. Collision `HM_Collision_<scene>`: the floor (`HM_Ground`, the water's surface where the map walks on it, the
     gallery's boards) resampled on a 0.75 m grid aligned to the map's tiles; a block 4 m over the ground on every tile
     the game's grid holds solid (`#` wall, `H` hiding spot, `B` body spot; a `D` door tile stays open, so its portal
     can be reached); a 6 m wall round the map's rectangle.
  7. Spawns and portals from `packages/content/data/scenes/<scene>.json`: `Spawn_<scene>_<spawnId>` 5 cm over the
     collision floor at its tile, its height from a ray down onto the collision mesh (moved within the tile when
     something drawn stands within SPAWN_ROOM_M, never into geometry), facing the
     scene's way unless that looks into something within SPAWN_VIEW_M; `Portal_<portalId>` on the floor at its door
     tile with {to, toSpawn, kind, wdi_portal_id}. A portal with no target (`se.sea`) is not written (contract,
     section 4).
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
from mathutils.kdtree import KDTree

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
# Where the walker arrives (sweep 2026-12-03: the sea passage's spawn a metre from the sea door, which filled the view
# turned round; the Fenwood's spawns among trunks at arm's length; rooms commit 267f2d61 for the facing rule). Nothing
# that is drawn (plants' cards aside) should stand within SPAWN_ROOM_M of the eye, or of the chest, round a spawn: one
# that is closer moves up to SPAWN_NUDGE_M within its tile (on a floor within SPAWN_STEP_M of its own, no nearer a
# door's portal than SPAWN_PORTAL_M) to where it is most clear. Then the scene's facing is kept when the eye-height view
# along it runs SPAWN_VIEW_M clear, else the first of its opposite and the two sides that does, else the longest.
EYE_M, CHEST_M = 1.6, 1.0
# (round 3, sweep 2026-12-04: a trunk point-blank at the Fenwood's wood_side, turned west; the sea passage's boarded
# door filling the view turned round: SPAWN_ROOM_M 2.0, was 1.5, and the nudge to 0.7 m, was 0.6, within the tile)
SPAWN_ROOM_M, SPAWN_NUDGE_M, SPAWN_STEP_M, SPAWN_PORTAL_M, SPAWN_VIEW_M = 2.0, 0.7, 0.35, 1.2, 2.0
# A spawn whose tile centre is within SPAWN_PROMPT_M of a door's portal stays within it when nudged: the walker shows
# the door's "E - enter" prompt within 2 m (apps/walk portals.ts, PortalTrigger useRadius), and the 0.7 m nudge put the
# Tin Gallery mouth's two passage spawns 2.2 m from their doors, without the prompt (round 3b, sweep 2026-12-04)
SPAWN_PROMPT_M = 1.9
FACING_TURN = {"n": "nsew", "s": "snew", "e": "ewns", "w": "wens"}   # the scene's own, its opposite, then the sides
MAX_LIGHTS = 24
# A forest's teal light (round 3, sweep 2026-12-04: the teal glow on the snow by the Fenwood's drowned adit; the moss
# glows are teal for the stills' mist): red under TEAL_LIGHT[0] of the lesser of green and blue. Its colour becomes
# TEAL_LIGHT[2] of its own and the rest a cool white of the same luminance, its power TEAL_LIGHT[3] of what it was.
TEAL_LIGHT = (0.6, (0.85, 0.92, 1.0), 0.3, 0.5)
TREE_TRIS, TREE_FAR_TRIS, TREE_FAR_M = 2500, 600, 6.0
TREE_CLOSE_M = 12.0          # a piece this near a spawn or a door is drawn from its master (MASTER_CLOSE_MAX and
                             # the caps below): Blender's collapse cut pieces into shards at walking distance (12-03)
TREE_CLOSE_TREES_M = 8.0     # ... a tree only this near (its crown is wide, and 341 masters put Gallows Wood at 3.9 M);
                             # the forest's other pieces (grass, ferns, roots) near the walker keep their placed mesh
MODEL_TRIS, MODEL_SMALL_TRIS, OTHER_TRIS = 16000, 6000, 6000
# The simplification (sweep 2026-12-03: the forest gate's fence and cabin, the Fenwood's pines and adit timbering, the
# sea cave's rock pile all drew as heaps of shards). The placed pieces of a base blend are the build's own collapse
# decimates of a hidden master (`meshy_village_build.source`, `meshy_wild_build.ph_source`: Frostbound_Gate's 80,000
# triangles placed at 32,000), and Blender's collapse on these patch-soup meshes tears them. Every simplified piece now
# starts from its hidden master (when the base blend has it, in the same frame) and goes through the village exporter's
# meshoptimizer path (`meshy_walk_export.weld_master`, `lod_uv`, `lod_shape`), the borders locked as that exporter
# does by default (LOCK_BORDER: a Meshy master is a soup of open patches, and freed borders open holes) except on the
# pines, whose needle cards are all border: welded, the UVs kept and the error bounded where that reaches the target;
# where it stalls, at most the piece's cap is kept as it stalled, else positions only (the master welded shut first,
# `meshy_walk_export.weld_copy`, as that exporter's rebake path does) with the master's look baked across (Cycles,
# selected to active). A far piece's target is the smaller of its cap and the count the build placed (never more than
# placed; the caps still take most pieces below it), and nothing goes over its cap; a piece by a spawn or a door
# shows its master up to the close caps.
MASTER_CLOSE_MAX = 100000    # ... up to this many triangles (the Meshy masters are 80,000); above, a UV-path LOD at it
SCAN_CLOSE_MAX = 20000       # ... any other piece's master up to this (a 1.7 m root's is 61,000: its LOD reads alike)
SCAN_CLOSE_PER_M = 6000      # ... and up to this many a metre of its longest side (the Flooded Gallery's 91 fist-sized
                             # rocks by its spawns would be 1.35 M as 14,844-triangle masters), never below the placed
UV_ERRS = (0.012, 0.03, 0.06)  # the UV path's error bounds tried in turn (share of the piece's extent)
PINE_MODELS = ("pine_tall", "pine_short")
TREE_MODELS = PINE_MODELS + ("dead_tree",)   # the forest's trees (its grass, ferns and roots are pieces like any other)
# a tree within TREE_CLOSE_TREES_M whose placed mesh is a build LOD (pine_tall's 11,285-triangle copies) takes the UV
# path from its master at this many (as a tree placed as its master keeps it): all close pines as masters put Gallows
# Wood at 4.04 M, this at about 3.9 M, as the 2026-12-03 build with its shards
TREE_CLOSE_TRIS = 12000
# The pines (round 3, sweep 2026-12-04: the canopies grey triangle shards in both forests, on the 12,000-triangle UV
# LOD by the spawns and the 2,500 and 600 re-baked ones beyond; the village's fix 14 in meshy_walk_export.py came to
# the same): a pine within TREE_CLOSE_TREES_M of a spawn or a door is its whole master on its own Meshy UVs and map;
# every other pine is a crossed-card impostor rendered from that master (pine_impostor: IMPOSTOR_VIEWS vertical cards
# through the trunk, each two-sided, the master rendered square and orthographic along each card's normal in Cycles
# under an even grey sky of IMPOSTOR_SKY, IMPOSTOR_PX a view, alpha mask; the cards' normals lean up by IMPOSTOR_UP),
# two triangles a card side. (The first try, a white sky and the normals leaning 0.75 up, drew the far pines pale grey
# ghosts beside the dark near ones: the moon lit every card as a crown's top.)
PINE_IMPOSTOR = True
IMPOSTOR_VIEWS, IMPOSTOR_PX, IMPOSTOR_SAMPLES, IMPOSTOR_UP, IMPOSTOR_SKY = 3, 512, 16, 0.25, 0.55
# Each card's corner normals lean IMPOSTOR_ROUND of the way out to the corner's side of the trunk (round 3b, sweep
# 2026-12-04: with one normal a card, a card that faced the moon drew as a pale grey strip down the tree, with a
# straight edge at the trunk, beside its dark crossed cards: the Fenwood's adit_side, x 520 / 625 / 720). This dims the
# strips but does not remove them. Tried and reverted: normals without the card's facing (out and up only) removed
# the strips but drew every pine flat pale grey, also with the cards rendered under half the sky.
IMPOSTOR_ROUND = 0.6
TEX_PX = 1024
ALBEDO_TEXEL_M = 0.02
BAKE_MARGIN = 16            # texels the bake extends each island by (4 left the gaps to the mip levels)
UV_PACK_PX = 4.0            # texels between packed islands
UV_MIN_COVER = 0.1          # a fresh unwrap's islands cover at least this share of the map (smart_uv's tries)
# A piece whose own first UV layer is a clean atlas (a Meshy model's, a scan's: the LODs keep it) is baked onto a copy
# of it rather than a fresh unwrap: Smart UV Project cut a scanned cliff into islands of a triangle or two, which drew
# as shards of unrelated colour (sweep 2026-12-03, the rock faces by the Tin Gallery's mouth). Clean: inside the unit
# square, covering ATLAS_MIN_COVER of it, its islands overlapping on at most ATLAS_MAX_OVERLAP of what they cover
# (sampled on an ATLAS_RES grid).
ATLAS_RES, ATLAS_MIN_COVER, ATLAS_MAX_OVERLAP = 256, 0.2, 0.03
# A cave shell's albedo map (sweep 2026-12-03: blocky patchwork on the three caves' rock): its size from its area at
# SHELL_TEXEL_M a texel (SHELL_UV_USE of the packed map covered), at most SHELL_PX_MAX (SHELL_EXTRA_PX for the extra
# pieces and the water), and all of a place's shell maps within SHELL_MB of the viewer's memory (RGBA with mip levels;
# docs/walk-areas.md section 9: 255 MB in all; the sea door's eight 2048 maps were 170 MB of its 188): over it, the
# finest map halves first. The sea door's frozen lake and far shore, which fill its arch's view, keep 2048 where the
# budget allows (SHELL_EXTRA_BIG). MB as section 9 counts them: millions of bytes.
SHELL_TEXEL_M, SHELL_UV_USE, SHELL_PX_MAX, SHELL_EXTRA_PX, SHELL_MB = 0.015, 0.45, 4096, 1024, 150.0
SHELL_EXTRA_BIG = {"HM_Mere": 2048, "HM_FarShore": 2048}
# A cave place's fog: the ink, one value for the three places and for a --no-bake run (docs/walk-areas.md section 4:
# a cave's fog colour is meant to be the ink; the rock's navy-blue fade was the look's sky horizon, sweep 2026-12-03)
CAVE_FOG = "#12141C"
# A cave place's water pieces (the puddles, the engine pits) are baked like the shell, their albedo lifted to at least
# this share of the floor's mean (drawn lit by the cave's few lamps alone they were flat black holes in the floor:
# sweep 2026-12-03, the Tin Gallery mouth and the sinkhole landing; at 0.6 still the black octagon at the mouth, west,
# round 3)
WATER_LIFT = 0.8
LIGHT_SMOOTH_ITERS = 2      # smooth_corner_light's passes over a shell's baked light
CAVE_WATER = ("HM_Water",)
# ... and a cave place's pools (cave_entry's and cave_gallery's `HM_Mere`, a clear water shader with no diffuse part:
# drawn lit it was the flat black octagons on the floor, sweep 2026-12-03 at the mouth and the sinkhole landing), where
# the place's SHELL_EXTRA does not already take it (the sea door's frozen lake)
CAVE_POOLS = ("HM_Mere",)
SHELL_NAMES = ("HM_Ground", "HM_Rock")       # a cave's shell (the name, or the name and a suffix)
# The shell's look in the walker (round 3, sweep 2026-12-04: flat brown card panels with hard edges on the Flooded
# Gallery's walls, a beige cut-out, a harsher tile patchwork, the red-brown band in the Tin Gallery mouth). The viewer's
# lantern samples every unlit map it patches stochastically (apps/walk lantern.ts, wdiStochastic: each hex cell of the
# texture coordinates, about a fifth of the unit square, rotated and offset at random, which suits a tiling scan), so on
# the shell's packed albedo atlas each cell drew another island's texels: the margin's flat fill, the sinkhole's sand.
# So the shell (HM_Ground, HM_Rock*) carries no atlas: each material slot tiles its own scan (tile_source: the
# material's first diffuse map, at the scale its coordinates take there; box-projected along each face's dominant axis
# in object space, or the floor's own UV map, as the material reads it) and the colour of the whole material is in the
# vertices: COLOR_0 is the baked light times the material's albedo there over the scan's mean (Cycles' diffuse colour
# baked to the vertices, smoothed ALBEDO_SMOOTH_ITERS times, the ratio held within TILE_RATIO), and `_TINT` (the
# lantern's albedo grade, LANTERN.tintRef and tintGamma in apps/walk/src/config.ts) the same ratio, so the lantern too
# lights the rock in its own colour. The meshy_cave_build.py caves are written the same way. (Round 3b: the faces'
# material indices are set after the materials are replaced, as `Mesh.materials.clear()` sets them all to 0: round 3
# drew every face of a tiled shell in its first slot's scan, one primitive in the file.)
SHELL_TILE = True
ALBEDO_SMOOTH_ITERS = 3
TILE_RATIO = (0.15, 6.0)
TINT_REF, TINT_GAMMA = 0.26, 0.75
TILE_FALLBACK_SCALE = 0.5   # a slot with no diffuse map of its own: box-projected at this scale on another slot's scan
# A cave place's models (scans, timbers, the Meshy props) keep their lit materials and the place's few lamps, and the
# lantern lights only unlit materials: away from a lamp they drew pure black (round 3: the jagged rock at the gallery's
# upper spawn, the sea door's stalactites, the cube on the fen's floor). Each takes its own base colour as an emission,
# scaled so that the emission alone draws CAVE_PROP_FILL of the brightness of the shell round it (the median of the
# baked shell's drawn luminance, light times the scan's mean, at the PROP_FILL_NEAR nearest shell vertices to its
# bounding box, the least over the objects that share the material), within PROP_FILL_MAX. (Round 3 gave every model
# one strength, 0.08: the pale mine timbers and the boarded doors drew flat grey and brighter than the rock round them,
# and the bat roost's dark guano patch at the mouth, albedo 0.03, stayed a black octagon.) A pine's cards
# (pine_impostor, the woods seen through a cave's mouth) carry their shade in their map and take IMPOSTOR_CAVE_FILL
# flat, as do the trees there (TREE_MODELS): on the shell's brightness the cards by the snowy apron drew white, and with no fill (round 3b's first try)
# they drew as black cut-outs past the Tin Gallery mouth's timbers, as before round 3.
CAVE_PROP_FILL = 0.7
PROP_FILL_NEAR, PROP_FILL_MAX = 24, 4.0
IMPOSTOR_CAVE_FILL = 0.08
# The lantern's light on the rock at walking distance, as the shell's brightness it adds (the models take no lantern):
# CAVE_PROP_FILL is of the shell's baked brightness plus this. (Calibrated on round 3's frames: at a strength of 0.08
# the mine timbers, albedo 0.2, drew a little brighter than the lantern-lit rock beside them, 0.078 to 0.053 linear.)
PROP_FILL_LANTERN = 0.009
# ... over the material's albedo, but never over less than this (linear luminance; round 4): a very dark material draws
# darker than the rock round it, in proportion. Without it the beam engine's iron cylinder at the sinkhole landing
# (albedo 0.019) took strength 0.49 and drew mid-grey like the rock; with it 0.18, and it draws as iron. (Tried in the
# viewer on the live file first: the iron at 0.31 of its strength drew dark iron.)
PROP_FILL_ALB_MIN = 0.05
# A model's material toned before its map is baked (round 4): {scene: {object: {material: linear RGB multiplier}}}.
# The boarded sea door in the Tin Gallery mouth (its pale grey boards, `C_board`) filled the sea spawn's view east flat
# pale green-grey, lit by the moss lamp and its fill: the boards take a weathered wood's brown (redder than the wood
# it means, as the moss lamp's green light is on it: (0.62, 0.45, 0.30) drew olive).
PROP_TONE = {"cave_entry": {"WP_sea_door": {"C_board": (0.70, 0.40, 0.24)}}}
# ... and a baked material's fill strength scaled: {scene: {material: share}} (the door: 0.6, tried in the viewer)
PROP_FILL_SCALE = {"cave_entry": {"WA_WP_sea_door": 0.6}}
# A cave place's floor decals, baked like the shell (albedo map, light in the vertices, unlit, so the lantern lights
# them as it does the floor round them), their albedo lifted to at least DECAL_LIFT of the floor's: the bat roost's
# guano patch at the Tin Gallery mouth, albedo 0.03 and drawn lit, was a black octagon on the lantern-lit floor
# (round 3b, sweep 2026-12-04, the mouth spawn turned east). Their maps are flat, so the lantern's stochastic
# sampler has nothing to scramble.
CAVE_DECALS = ("WP_bat_roost",)
DECAL_LIFT = 0.85
# The cave hull (the box round the shell that held the stills' light in) drawn in the ink, unlit and seen from inside,
# where the shell leaves the night sky in view (round 3: the Flooded Gallery's fen spawn, east; the sea door's navy
# roof void). Each hull is open where the place opens: the gallery's over the sinkhole, the mouth's to the south, the
# sea door's at its arch, so the outside stays in view there.
HULL_DRAWN = ("cave_entry", "cave_gallery", "sea_exit")
# A cave place's other pieces baked like its shell (albedo map, light in the vertices, unlit): the sea door's frozen
# lake and far shore, which the viewer otherwise lit with the cave's few lamps alone (owner, 2026-12-01: the arch's
# view onto the ice was black). They keep packed atlases, so they are written with the lantern off (material extras
# `wdi_lantern: false`, lantern.ts takesLantern), as its stochastic sampler would scramble them as it did the shell.
SHELL_EXTRA = {"sea_exit": ("HM_Mere", "HM_Water_pools", "HM_FarShore", "HM_LakeDrifts", "HM_LakeRidge")}
# The look's moon (HM_Moon, a sun, set by meshy_village_look.apply_moon) takes part in these places' bakes; it is
# never written to the file (a GLB's sun would light the cave's models through the rock).
MOON_BAKE = {"sea_exit"}
# The ambient floor added to a cave place's baked light (linear, before the viewer's exposure), cool like moonlight
# off snow: where no lamp reaches, most of the shell baked to 0 and an 8-bit vertex colour cannot hold less than 1/255,
# so the rock read as a void (owner, 2026-12-01).
WALK_FILL = {"cave_entry": 0.08, "cave_gallery": 0.08, "sea_exit": 0.08}
FILL_TINT = (0.90, 0.97, 1.10)   # the viewer cools dim baked light itself (lantern.ts fill.cool)
# The fill on the walls graded by height (round 4, the Tin Gallery mouth's band): (z0, z1, share at z0, tint at z0).
# On the rock (`HM_Rock*`) the fill is `share` of WALK_FILL at z0 and under, all of it at z1 and over, smoothstep
# between, its hue going from FILL_TINT times `tint` at z0 to FILL_TINT at z1. The band was the lower 3 m of the back
# walls (the `HM_Rock_wall` slot, its warm albedo) lit by the fill alone: a flat red-brown strip with the vault's lip a
# hard line over it, 18 m from the mouth spawn. The lamps' light is left as it was. Tried in the viewer on the live
# file first (the shell's vertex colours changed in the page): a warm fill on the lower wall, the light there twice as
# bright and a green tilt each kept the strip (warmer, brighter or green); less and cooler light at the foot, graded up
# into the vault's, took it away.
WALL_FILL_GRADE = {"cave_entry": (0.0, 3.0, 0.45, (0.72, 1.0, 1.12))}
# A cave place's passage that runs out of the shell (round 4): a rock cap, part of the shell (tiled and baked as
# `HM_Rock`), closing it short of the hull. The Tin Gallery mouth's gallery passage ran to y 21.5 with its end open, and
# the drawn hull's wall at y 21.0 (HULL_DRAWN) showed through it as a jagged navy hole at the end of the passage (the
# gallery spawn, turned north). Each: name, the rock piece whose first slot it takes, the plane's centre (x, y) and
# size (across, up from z0), z0, and how far its surface wanders along y (smooth noise, metres).
PASSAGE_CAPS = {"cave_entry": (dict(name="HM_Rock_cap_gallery", rock="HM_Rock", centre=(1.25, 20.45), size=(9.0, 6.0),
                                    z0=-1.8, rough=0.3),)}
# A cave place's puddles drawn as wet floor (round 4, the Tin Gallery mouth: a flat dark card with a hard edge at the
# mouth spawn). A puddle's baked light is the floor's drawn colour at the nearest floor corner (its light times its
# scan's mean) over the puddle map's mean, and its lantern grade (`_tint`, as the shell's) the floor's albedo there over
# the map's mean: at its edge it draws as the floor round it, lantern or not. Over PUDDLE_FEATHER metres in from the
# edge both go down to PUDDLE_DARK of that (wet ground is darker), smoothstep. (Round 4's first try kept the puddle's
# own baked light inside and the reference grade at the edge: half the floor's brightness, still a card.)
PUDDLE_FEATHER = {"cave_entry": 0.5}
PUDDLE_DARK = 0.7
FLOOR_NAMES = ("HM_Ground", "HM_Mere", "HM_GalleryBoards")
FLOOR_PREFIX = ("HM_Water",)
NOT_DRAWN_PREFIX = ("HM_Section", "HM_Cut", "HM_CaveHull", "HM_StillCam")
DRACO = dict(export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
             export_draco_position_quantization=16, export_draco_texcoord_quantization=16,
             export_draco_color_quantization=10, export_draco_generic_quantization=12)
# (texture coordinates at 16 bits: the shell's tiling coordinates span tens of units, which 14 bits left a texel or two
# of a 1k scan apart from vertex to vertex)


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


def matte_material():
    """A plain white matte surface (a water piece's stand-in while its light is baked)."""
    m = bpy.data.materials.get("WW_matte")
    if m is None:
        m = bpy.data.materials.new("WW_matte")
        m.use_nodes = True
        b = principled(m)
        b.inputs["Base Color"].default_value = (0.8, 0.8, 0.8, 1.0)
        b.inputs["Roughness"].default_value = 1.0
    return m


def ink_material():
    """The cave's ink (CAVE_FOG), unlit, both sides, the lantern off: the drawn hull (HULL_DRAWN)."""
    m = bpy.data.materials.get("WW_ink")
    if m is not None:
        return m
    m = bpy.data.materials.new("WW_ink")
    m.use_nodes = True
    nt = m.node_tree
    for n in [n for n in nt.nodes if n.type != "OUTPUT_MATERIAL"]:
        nt.nodes.remove(n)
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    h = CAVE_FOG.lstrip("#")
    srgb = np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*[float(v) for v in srgb_to_linear(srgb)], 1.0)
    em.inputs["Strength"].default_value = 1.0
    lp = nt.nodes.new("ShaderNodeLightPath")
    ms = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], ms.inputs[0])
    nt.links.new(nt.nodes.new("ShaderNodeBsdfTransparent").outputs[0], ms.inputs[1])
    nt.links.new(em.outputs[0], ms.inputs[2])
    nt.links.new(ms.outputs[0], out.inputs["Surface"])
    m.use_backface_culling = False
    m["wdi_lantern"] = False
    return m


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


def near_stand(o, stands, r: float = 0.0) -> bool:
    """Whether any part of `o` (its bounding box in the plan) comes within TREE_CLOSE_M of a spawn or door."""
    M = o.matrix_world
    xs = [(M @ Vector(c)).x for c in o.bound_box]
    ys = [(M @ Vector(c)).y for c in o.bound_box]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    lim = (TREE_CLOSE_M + r) ** 2
    for qx, qy in stands:
        dx = max(x0 - qx, 0.0, qx - x1)
        dy = max(y0 - qy, 0.0, qy - y1)
        if dx * dx + dy * dy <= lim:
            return True
    return False


def walk_export():
    """The village exporter's meshoptimizer path (imported when first needed: definitions only at its import)."""
    import meshy_walk_export as we  # noqa: E402
    return we


_BOX: dict = {}


def mesh_box(me) -> np.ndarray:
    if me.name not in _BOX:
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        _BOX[me.name] = np.stack([co.min(axis=0), co.max(axis=0)]) if len(co) else np.zeros((2, 3))
    return _BOX[me.name]


def model_meshes() -> dict:
    """{model or master name: the meshes of every object of it}: the hidden masters (`HM_Sources`, named as the
    model) and the placed copies (wdi_model; the near pines' welded masters, their snow skirt sunk, are placed ones)."""
    out = defaultdict(set)
    for ob in bpy.data.objects:
        if ob.type != "MESH":
            continue
        for k in (ob.get("wdi_model"), ob.name):
            if isinstance(k, str) and k:
                out[k].add(ob.data)
    return out


def master_of(o, me, models: dict):
    """The mesh `o`'s placed mesh `me` was decimated from: of the meshes of its model (or of the name before its
    `@<lod>`), the one with the most triangles (more than `me`'s) that has as many material slots and the same box
    (the same frame: the near pines' sunk snow skirt is a frame of its own); None when there is none."""
    n = tris_of(me)
    b = mesh_box(me)
    tol = 0.03 * float(np.ptp(b, axis=0).max()) + 0.01
    best = None
    for k in (o.get("wdi_model"), o.name.split("@")[0]):
        for m in models.get(k, ()) if isinstance(k, str) and k else ():
            if m is me or len(m.materials) != len(me.materials) or tris_of(m) <= n:
                continue
            if np.abs(mesh_box(m) - b).max() > tol:
                continue
            if best is None or tris_of(m) > tris_of(best):
                best = m
    return best


def with_materials(new, mats) -> None:
    """`new`'s slots the placed mesh's own (its grade: the bramble and russet copies)."""
    new.materials.clear()
    for m in mats:
        new.materials.append(m)


def rebake_lod(we, W: dict, name: str, target: int, free: bool, crown=None):
    """The positions-only LOD (the master's look baked across later): the pines' needle cards with their borders free,
    `crown` for their tips, as the master is (welded at 0.1 mm); any other piece with its borders locked on the master
    welded shut first (`meshy_walk_export.weld_copy` at REBAKE_WELDS up to WELD_CAP of its size, as that exporter's
    rebake path), the first that the see-through probe passes (an edge collapse before a clustered one), else the one
    it passes best. (mesh, info)."""
    if free:
        return we.lod_shape(W, name, target, options=0, crown=crown, sloppy=True)
    size = float(np.ptp(W["co"], axis=0).max())
    cands = []
    for d in [d for d in we.REBAKE_WELDS if d <= we.WELD_CAP * size] or [0.0]:
        Wd = W if d == 0.0 else we.weld_copy(W, d)
        me, info = we.lod_shape(Wd, f"{name}~{len(cands)}", target, options=we.LOCK_BORDER, sloppy=True)
        st = we.see_through(W, me)
        info.update(weld_m=d, see_through_pct=st["through_pct"])
        cands.append((me, info, st["through_pct"] + 0.2 * st["miss_pct"]))
    ok = [c for c in cands if c[1]["see_through_pct"] <= we.SEE_MAX and c[1]["tris"] <= we.LOD_SLACK * target]
    pick = min(ok or cands, key=lambda c: ((c[1]["method"] == "sloppy") if ok else 0, c[2]))
    for me, _i, _s in cands:
        if me is not pick[0]:
            bpy.data.meshes.remove(me)
    return pick[0], pick[1]


def simplified(src, target: int, name: str, mats, cap: int, tree: bool = False, crown=None):
    """A copy of `src` (the master) with about `target` triangles and never more than `cap`, never by Blender's
    collapse: the UV path (welded, UVs and maps kept, error bounded: UV_ERRS in turn; the borders locked but on the
    pines, whose needle cards are all border); where it stalls (above 1.6 x the target, or above `cap`), the UV path at
    its stall when that is at most `cap`, else the positions-only path (rebake_lod), marked `ww_rebake_from` (its look
    baked across from `src` in materials()). A pine goes straight to the positions-only path. (mesh, info)."""
    we = walk_export()
    W = we.weld_master(src)
    n0 = len(W["tri"])
    if target >= 0.9 * n0 and n0 <= cap:
        new = src.copy()
        new.name = name
        with_materials(new, mats)
        return new, dict(path="whole", tris=tris_of(new))
    pine = crown is not None
    opts = 0 if pine else we.LOCK_BORDER
    uv_name = src.uv_layers[0].name if len(src.uv_layers) else "UVMap"
    me, info, stall = None, None, None

    def uv(t, err):
        m, i = we.lod_uv(W, name, t, max_err=err, options=opts)
        if m is not None and tris_of(m) > cap:     # inside 1.6 x the target but over the cap: a stall
            i["strict_tris"] = tris_of(m)
            bpy.data.meshes.remove(m)
            m = None
        return m, i

    for err in UV_ERRS:
        me, info = uv(target, err)
        if me is not None:
            break
        stall = info["strict_tris"] if stall is None else min(stall, info["strict_tris"])
    if me is None and not tree and stall is not None and stall <= cap:
        me, info = uv(stall, UV_ERRS[-1])
    if me is None:
        # the positions-only path; over the cap (the crown pass and the clustering land above the target), asked
        # again for less, twice; a tree still over it keeps it (its placed mesh is the build's far heavier LOD)
        t = target
        for _ in range(3):
            me, info = rebake_lod(we, W, name, t, free=pine, crown=crown)
            if tris_of(me) <= cap:
                break
            t = max(1, int(t * cap / tris_of(me) * 0.97))
            if _ < 2:
                bpy.data.meshes.remove(me)
        if tris_of(me) > cap and not tree:
            bpy.data.meshes.remove(me)
            return None, dict(path="stalled", stall=stall)
        me["ww_rebake_from"] = src.name
        me["ww_err"] = float(info.get("error_m") or 0.0)
    if len(me.uv_layers):
        me.uv_layers[0].name = uv_name
    carried = carry_attributes(src, me)
    with_materials(me, mats)
    me.name = name
    return me, dict(path=info.get("path"), method=info.get("method"), tris=tris_of(me), error_m=info.get("error_m"),
                    borders="free" if pine else "locked", weld_m=info.get("weld_m"), stall=stall, attrs=carried)


def pine_impostor(src, mats, name: str):
    """A pine's crossed-card impostor (see PINE_IMPOSTOR) from `src` (its master) with the placed mesh's materials
    `mats`: IMPOSTOR_VIEWS vertical cards through the crown's centre, k x 180 / IMPOSTOR_VIEWS degrees round, each a
    square from the lowest point up as wide as the crown and as high as the tree, two-sided (two faces, culled), its
    view of the master rendered orthographic along its normal (Cycles, a grey sky, no lamp: the colour with its own
    shade), the views side by side in one map whose alpha cuts the cards (alpha mask). (mesh, info)."""
    t0 = time.time()
    co = np.empty(len(src.vertices) * 3)
    src.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(axis=0), co.max(axis=0)
    cx, cy = float(lo[0] + hi[0]) / 2.0, float(lo[1] + hi[1]) / 2.0
    rad = float(np.hypot(co[:, 0] - cx, co[:, 1] - cy).max())
    z0 = float(lo[2])
    side = 1.02 * max(2.0 * rad, float(hi[2] - lo[2]))
    px, nv = IMPOSTOR_PX, IMPOSTOR_VIEWS
    tmp = bpy.data.scenes.new("WW_impostor")
    tmp.render.engine = "CYCLES"
    tmp.cycles.device = "CPU"
    tmp.cycles.samples = IMPOSTOR_SAMPLES
    tmp.cycles.use_denoising = False
    tmp.render.film_transparent = True
    tmp.render.resolution_x = tmp.render.resolution_y = px
    tmp.render.resolution_percentage = 100
    tmp.view_settings.view_transform = "Standard"
    tmp.view_settings.look = "None"
    tmp.view_settings.exposure = 0.0
    tmp.view_settings.gamma = 1.0
    tmp.render.image_settings.file_format = "PNG"
    tmp.render.image_settings.color_mode = "RGBA"
    tmp.render.image_settings.color_depth = "8"
    world = bpy.data.worlds.new("WW_impostor_sky")
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bg.inputs["Strength"].default_value = IMPOSTOR_SKY
    tmp.world = world
    sme = src.copy()
    with_materials(sme, mats)
    tree = bpy.data.objects.new("WW_impostor_tree", sme)
    tmp.collection.objects.link(tree)
    cam_d = bpy.data.cameras.new("WW_impostor_cam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = side
    cam_d.clip_start, cam_d.clip_end = 0.01, 4.0 * rad + 20.0
    cam = bpy.data.objects.new("WW_impostor_cam", cam_d)
    tmp.collection.objects.link(cam)
    tmp.camera = cam
    up = Vector((0.0, 0.0, 1.0))
    centre = Vector((cx, cy, z0 + side / 2.0))
    atlas = np.zeros((px, px * nv, 4), np.float32)
    rights, looks = [], []
    folder = bpy.app.tempdir or os.path.join(ROOT, "tools", "blender", "build")
    try:
        for k in range(nv):
            a = math.pi * k / nv
            d = Vector((math.cos(a), math.sin(a), 0.0))
            cam.location = centre - d * (rad + 10.0)
            cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
            right = d.cross(up).normalized()
            rights.append(right)
            looks.append(d)
            tmp.render.filepath = os.path.join(folder, f"ww_imp_{os.getpid()}_{k}.png")
            bpy.ops.render.render(write_still=True, scene=tmp.name)
            im = bpy.data.images.load(tmp.render.filepath)
            v = np.empty(px * px * 4, np.float32)
            im.pixels.foreach_get(v)
            atlas[:, k * px:(k + 1) * px] = v.reshape(px, px, 4)
            bpy.data.images.remove(im)
            try:
                os.remove(tmp.render.filepath)
            except OSError:
                pass
    finally:
        bpy.data.objects.remove(tree, do_unlink=True)
        bpy.data.meshes.remove(sme)
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.cameras.remove(cam_d)
        bpy.data.scenes.remove(tmp)
        bpy.data.worlds.remove(world)
    solid = atlas[..., 3] >= 0.5
    cover = float(solid.mean())
    if solid.any():   # the colour under the cut-out the crown's own (no halo in the smaller mip levels)
        atlas[~solid, :3] = atlas[solid, :3].mean(axis=0)
    img = bpy.data.images.new(f"WI_{name}_albedo", px * nv, px, alpha=True)
    img.alpha_mode = "STRAIGHT"
    img.pixels.foreach_set(atlas.ravel())
    img.pack()
    # the cards: per view a front face (towards its camera) and a back face, its own UV third of the map
    verts, faces, uvs, nrm = [], [], [], []
    base = Vector((cx, cy, z0))
    for k, (r, d) in enumerate(zip(rights, looks)):
        c = [base - r * side / 2.0, base + r * side / 2.0, base + r * side / 2.0 + up * side,
             base - r * side / 2.0 + up * side]
        u = [(k / nv, 0.0), ((k + 1) / nv, 0.0), ((k + 1) / nv, 1.0), (k / nv, 1.0)]
        i0 = len(verts)
        verts.extend(c + c)
        for order, facing in (((0, 1, 2, 3), -d), ((4, 7, 6, 5), d)):
            faces.append(tuple(i0 + j for j in order))
            n = (facing * (1.0 - IMPOSTOR_UP) + up * IMPOSTOR_UP).normalized()
            for j in order:
                uvs.append(u[j % 4])
                out = r if j % 4 in (1, 2) else -r   # the corner's side of the trunk (IMPOSTOR_ROUND)
                nrm.append(tuple((n * (1.0 - IMPOSTOR_ROUND) + out * IMPOSTOR_ROUND).normalized()))
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uvs, np.float32).ravel())
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.normals_split_custom_set(nrm)
    nm = bpy.data.materials.new(f"WF_impostor_{name}")
    nm.use_nodes = True
    nt = nm.node_tree
    bsdf = principled(nm)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    rnd = nt.nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    nt.links.new(tex.outputs["Alpha"], rnd.inputs[0])
    nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.9
    nm.surface_render_method = "DITHERED"
    nm.use_backface_culling = True
    nm["ww_impostor"] = True
    me.materials.append(nm)
    return me, dict(path="impostor", tris=tris_of(me), side_m=round(side, 2), cover=round(cover, 3),
                    seconds=round(time.time() - t0, 1))


CARRY_TYPES = {"FLOAT": ("value", 1), "FLOAT_VECTOR": ("vector", 3), "FLOAT_COLOR": ("color", 4),
               "BYTE_COLOR": ("color", 4)}


def carry_attributes(src, dst) -> list:
    """`src`'s (the master's) point and corner attributes that a material may read (colours, floats, vectors: not its
    UVs, not position) written onto `dst` (a meshoptimizer LOD, which keeps positions and UVs only) by nearest vertex,
    in the point domain, colour attributes as colour attributes with `src`'s active and render ones. The scanned rocks'
    materials multiply their map by a Color Attribute node (Poly Haven rock_07: its ambient occlusion); read on a LOD
    without it, the node gave 0 and the bake was black (sweep 2026-12-03, the rock piles by every cave spawn).
    The names carried."""
    uv_names = {u.name for u in src.uv_layers}
    want = [a for a in src.attributes if not a.name.startswith(".") and a.name not in uv_names and a.name != "position"
            and a.domain in ("POINT", "CORNER") and a.data_type in CARRY_TYPES and a.name not in dst.attributes]
    if not want or not len(src.vertices) or not len(dst.vertices):
        return []
    from mathutils.kdtree import KDTree
    sco = np.empty(len(src.vertices) * 3)
    src.vertices.foreach_get("co", sco)
    sco = sco.reshape(-1, 3)
    kd = KDTree(len(sco))
    for i, c in enumerate(sco):
        kd.insert(c, i)
    kd.balance()
    dco = np.empty(len(dst.vertices) * 3)
    dst.vertices.foreach_get("co", dco)
    near = np.array([kd.find(c)[1] for c in dco.reshape(-1, 3)], np.int64)
    lv = None
    color_names = {c.name for c in src.color_attributes}
    out = []
    for a in want:
        key, k = CARRY_TYPES[a.data_type]
        v = np.empty(len(a.data) * k, np.float64)
        a.data.foreach_get(key, v)
        v = v.reshape(-1, k)
        if a.domain == "CORNER":   # one value a vertex: the mean of its corners
            if lv is None:
                lv = np.empty(len(src.loops), np.int64)
                src.loops.foreach_get("vertex_index", lv)
            acc = np.zeros((len(sco), k))
            np.add.at(acc, lv, v)
            v = acc / np.maximum(np.bincount(lv, minlength=len(sco)), 1)[:, None]
        if a.name in color_names:
            na = dst.color_attributes.new(a.name, a.data_type, "POINT")
        else:
            na = dst.attributes.new(a.name, a.data_type, "POINT")
        na.data.foreach_set(key, v[near].astype(np.float32).ravel())
        out.append(a.name)
    for which in ("active_color_index", "render_color_index"):
        i = getattr(src.color_attributes, which, -1)
        if 0 <= i < len(src.color_attributes):
            j = dst.color_attributes.find(src.color_attributes[i].name)
            if j >= 0:
                setattr(dst.color_attributes, which, j)
    return out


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


def uv_tris(me, layer: str) -> np.ndarray:
    """`me`'s triangles in its UV layer `layer`: (n, 3, 2)."""
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    if not n or layer not in me.uv_layers:
        return np.zeros((0, 3, 2))
    u = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[layer].data.foreach_get("uv", u)
    t = np.empty(n * 3, np.int64)
    me.loop_triangles.foreach_get("loops", t)
    return u.reshape(-1, 2)[t].reshape(-1, 3, 2).astype(np.float64)


def uv_layout_stats(T: np.ndarray) -> dict:
    """The UV triangles' bounds and the share of the unit square they cover (their areas summed)."""
    if not len(T):
        return dict(lo=[0.0, 0.0], hi=[0.0, 0.0], area=0.0)
    a, b, c = T[:, 0], T[:, 1], T[:, 2]
    ar = 0.5 * np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1]))
    flat = T.reshape(-1, 2)
    return dict(lo=[float(v) for v in flat.min(axis=0)], hi=[float(v) for v in flat.max(axis=0)],
                area=float(ar.sum()))


def uv_layout_ok(st: dict, eps: float = 1e-3) -> bool:
    """A layout a bake can fill: inside the unit square, and covering some of it."""
    return min(st["lo"]) >= -eps and max(st["hi"]) <= 1.0 + eps and st["area"] > 1e-4


def uv_overlap_share(T: np.ndarray, res: int = ATLAS_RES) -> tuple[float, float]:
    """(covered, overlap): the share of a res x res grid of sample points (texel centres) inside some UV triangle,
    and the share of those inside more than one (a strict inside test, so two triangles that share an edge do not
    count twice). Triangles spanning at most 4 x 4 samples are tested together, the larger one by one."""
    if not len(T):
        return 0.0, 0.0
    P = T * res - 0.5                                   # sample (i, j) sits at (i, j) in these units
    lo = np.ceil(P.min(axis=1)).astype(np.int64)
    hi = np.floor(P.max(axis=1)).astype(np.int64)
    lo = np.clip(lo, 0, res - 1)
    hi = np.clip(hi, -1, res - 1)
    span = hi - lo + 1
    cells = []

    def inside(tri, x, y):
        a, b, c = tri[..., 0, :], tri[..., 1, :], tri[..., 2, :]
        d = (b[..., 0] - a[..., 0]) * (c[..., 1] - a[..., 1]) - (c[..., 0] - a[..., 0]) * (b[..., 1] - a[..., 1])
        s = np.sign(d)
        e0 = ((b[..., 0] - a[..., 0]) * (y - a[..., 1]) - (b[..., 1] - a[..., 1]) * (x - a[..., 0])) * s
        e1 = ((c[..., 0] - b[..., 0]) * (y - b[..., 1]) - (c[..., 1] - b[..., 1]) * (x - b[..., 0])) * s
        e2 = ((a[..., 0] - c[..., 0]) * (y - c[..., 1]) - (a[..., 1] - c[..., 1]) * (x - c[..., 0])) * s
        return (e0 > 0) & (e1 > 0) & (e2 > 0) & (s != 0)

    small = (span[:, 0] <= 4) & (span[:, 1] <= 4) & (span[:, 0] > 0) & (span[:, 1] > 0)
    if small.any():
        k = np.arange(4)
        gx = lo[small, 0][:, None, None] + k[None, :, None]
        gy = lo[small, 1][:, None, None] + k[None, None, :]
        ok = (gx <= hi[small, 0][:, None, None]) & (gy <= hi[small, 1][:, None, None])
        ok &= inside(P[small][:, None, None], gx.astype(np.float64), gy.astype(np.float64))
        cells.append((gy * res + gx)[ok])
    for i in np.nonzero(~small & (span[:, 0] > 0) & (span[:, 1] > 0))[0]:
        gx, gy = np.meshgrid(np.arange(lo[i, 0], hi[i, 0] + 1), np.arange(lo[i, 1], hi[i, 1] + 1), indexing="ij")
        ok = inside(P[i], gx.astype(np.float64), gy.astype(np.float64))
        cells.append((gy * res + gx)[ok])
    if not cells:
        return 0.0, 0.0
    cnt = np.bincount(np.concatenate(cells), minlength=res * res)
    covered = int((cnt > 0).sum())
    return covered / float(res * res), (float((cnt > 1).sum()) / covered if covered else 0.0)


def atlas_ok(me, layer: str) -> tuple[bool, dict]:
    """Whether `me`'s UV layer `layer` (a Meshy model's or a scan's own atlas, which the LODs keep) can take the bake:
    inside the unit square, covering at least ATLAS_MIN_COVER of it, and its islands overlapping on at most
    ATLAS_MAX_OVERLAP of what they cover (tiled or mirrored UVs would bake two places into one texel)."""
    T = uv_tris(me, layer)
    st = uv_layout_stats(T)
    if not uv_layout_ok(st):
        return False, st
    st["covered"], st["overlap"] = uv_overlap_share(T)
    return st["covered"] >= ATLAS_MIN_COVER and st["overlap"] <= ATLAS_MAX_OVERLAP, st


def smart_uv(o, layer: str, px: int = 1024, cube: bool = False) -> None:
    """Fresh UVs on `layer` for a map of `px`: Smart UV Project (or, `cube`, a cube projection: a cave shell's rock,
    whose Smart UV islands were a few faces each), then the islands packed again UV_PACK_PX texels apart.
    Smart UV Project's own margin (0.004 of the square round each of 1,500 islands) left 69 % of a shell's map empty
    and each island a few texels, which drew as a patchwork of flat blocks (sweep 2026-12-03: the Flooded Gallery's
    vault; the village exporter's unwrap packs likewise, meshy_walk_export.Bakery.unwrap).
    Each try is checked (uv_layout_ok): pack_islands with a margin of a few texels of a small map (4 of 64 is 6 % of
    the square round each of a scanned rock's hundreds of islands) shrank the islands to nothing and threw some past
    the square (a hollow log's to 12.5), and the bake drew nothing: black maps on every small piece (sweep 2026-12-03).
    In turn: packed UV_PACK_PX texels apart, packed a texel apart, Smart UV Project's own margin, Smart UV Project
    alone; the first in the square covering UV_MIN_COVER of it, else the one in the square that covers most.
    The mesh's active UV layer is left as it was: a material's UV Map node with no name reads the active one, so the
    bake read the cave floor's tiled ground maps through the new layer, and the brown floor baked as snow (sweep
    2026-12-03, cave_entry and cave_gallery)."""
    in_view(o)
    me = o.data
    prev = me.uv_layers.active.name if me.uv_layers.active is not None else None
    uv = me.uv_layers.get(layer) or me.uv_layers.new(name=layer)
    me.uv_layers.active = uv
    for ob in bpy.context.view_layer.objects:
        ob.select_set(False)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    tries = [("pack", UV_PACK_PX), ("pack", 1.0), ("margin", 0.004), ("raw", 0.0)]
    best, got = None, None
    for kind, k in tries:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        if cube and kind == "pack":
            bpy.ops.uv.cube_project(cube_size=1.0, scale_to_bounds=False)
        else:
            bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=k if kind == "margin" else 0.0,
                                     area_weight=0.0, scale_to_bounds=False)
        if kind == "pack":
            try:
                bpy.ops.uv.select_all(action="SELECT")
                bpy.ops.uv.pack_islands(rotate=True, scale=True, merge_overlap=False, margin_method="FRACTION",
                                        margin=k / max(64, int(px)), shape_method="AABB")
            except (RuntimeError, TypeError) as e:   # an operator this Blender lacks: the next try
                log(f"unwrap {o.name}: pack_islands failed ({e})")
                bpy.ops.object.mode_set(mode="OBJECT")
                continue
        bpy.ops.object.mode_set(mode="OBJECT")
        st = uv_layout_stats(uv_tris(me, layer))
        st["how"] = f"{kind}{'' if kind == 'raw' else ' ' + format(k, 'g')}"
        if uv_layout_ok(st) and st["area"] >= UV_MIN_COVER:
            got = st
            break
        if uv_layout_ok(st) and (best is None or st["area"] > best[1]["area"]):
            best = (np.empty(len(me.loops) * 2, np.float32), st)
            uv.data.foreach_get("uv", best[0])
    if got is None and best is not None:   # none covered enough: the best in the square back
        uv.data.foreach_set("uv", best[0])
        got = best[1]
    if got is None:
        log(f"unwrap {o.name}: no layout in the square ({st})")
    elif got["how"] != tries[0][0] + " " + format(tries[0][1], "g"):
        log(f"unwrap {o.name}: {got['how']} (covers {got['area']:.3f})")
    if prev is not None and prev in me.uv_layers:
        me.uv_layers.active = me.uv_layers[prev]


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


def map_mb(px: int) -> float:
    """A square RGBA map with its mip levels in the viewer's memory, in millions of bytes (section 9's MB)."""
    return px * px * 4 * 4 / 3 / 1e6


def shell_px_plan(objs, extra, rect=None) -> dict:
    """Each shell piece's map size (see SHELL_TEXEL_M): {name: px}. With `rect`, the floor (`HM_Ground`, mapped
    top-down over it) is sized by the rectangle (the whole map covered) rather than by its area."""
    plan, area = {}, {}
    for o in objs:
        s = max(o.matrix_world.to_scale())
        a = mesh_area(o.data) * s * s
        big = [v for k, v in SHELL_EXTRA_BIG.items() if o.name.startswith(k)]
        cap = (big[0] if big else SHELL_EXTRA_PX) if o.name.startswith(extra) else SHELL_PX_MAX
        want = math.sqrt(max(a, 1.0) / SHELL_UV_USE) / SHELL_TEXEL_M
        if rect is not None and o.name.startswith("HM_Ground"):
            a = (rect[2] - rect[0]) * (rect[3] - rect[1])
            want = math.sqrt(max(a, 1.0)) / SHELL_TEXEL_M
        plan[o.name] = int(max(256, min(cap, 2 ** math.ceil(math.log2(want)))))
        area[o.name] = a
    while sum(map_mb(p) for p in plan.values()) > SHELL_MB:
        # the finest map (the least area a texel) halves
        k = min((k for k in plan if plan[k] > 256), key=lambda k: area[k] / plan[k] ** 2, default=None)
        if k is None:
            break
        plan[k] //= 2
    return plan


def lift_albedo(img, floor_rgb) -> None:
    """Texels darker than `floor_rgb`'s luminance raised to it (scaled up at most 4 x, and never below `floor_rgb`;
    a black texel takes it). Values as `Image.pixels` holds them (a byte image's: sRGB-encoded)."""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    lum_w = np.array([0.2126, 0.7152, 0.0722], np.float32)
    f = np.asarray(floor_rgb, np.float32)
    L0 = float(f @ lum_w)
    lum = px[:, :3] @ lum_w
    dark = lum < L0
    k = np.where(lum[dark] > 1e-4, L0 / np.maximum(lum[dark], 1e-4), 0.0)[:, None]
    mixed = np.where(k > 0.0, px[dark, :3] * np.minimum(k, 4.0), f[None, :])
    px[dark, :3] = np.maximum(mixed, f[None, :])
    img.pixels.foreach_set(px.ravel())


def image_mean(img) -> list:
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    return [float(v) for v in px.reshape(-1, 4)[:, :3].mean(axis=0)]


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


def bake_object(o, img, uv: str, mats, light: bool, samples: int, source=None, extrusion: float = 0.0,
                post=None) -> float:
    """Cycles: bake `mats` of `o` into `img` on its UV set `uv`: the albedo, or with `light` the diffuse light
    (direct, indirect, colour). With `source` (an object), selected to active: rays from `o`'s faces, pushed out by
    `extrusion`, cast back onto `source` (a simplified tree's look taken from its master). `post(img)` runs on the
    pixels before the image is packed."""
    t = time.time()
    sc = bpy.context.scene
    sc.cycles.samples = samples if light else 4
    log(f"bake {'light' if light else 'albedo'} {o.name}: {img.size[0]} px, {len(o.data.polygons)} faces, "
        f"{len(mats)} materials" + (f", from {source.data.name}" if source is not None else ""))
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
    kw = {}
    if source is not None:
        in_view(source)
        source.select_set(True)
        kw = dict(use_selected_to_active=True, cage_extrusion=float(extrusion), max_ray_distance=4.0 * float(extrusion))
    vl.objects.active = o
    o.select_set(True)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT", "COLOR"} if light else {"COLOR"},
                        margin=BAKE_MARGIN, margin_type="EXTEND", uv_layer=uv, use_clear=True, target="IMAGE_TEXTURES",
                        **kw)
    fill_unbaked(img)
    if post is not None:
        post(img)
    img.pack()
    return time.time() - t


def bake_vertex_light(o, mats, samples: int, name: str = "WalkLight", passes=("DIRECT", "INDIRECT")) -> float:
    """Cycles: the diffuse light (direct and indirect, without the surface's colour) at each corner of `o`, into its
    colour attribute `name` (float, linear); with `passes` ("COLOR",) the surface's diffuse colour (its albedo)."""
    t = time.time()
    sc = bpy.context.scene
    sc.cycles.samples = samples
    me = o.data
    attr = me.color_attributes.get(name) or me.color_attributes.new(name, "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find(name)
    log(f"bake {'+'.join(passes).lower()} {o.name} to {name}: {len(me.loops)} corners, {samples} samples")
    vl = in_view(o)
    for ob in vl.objects:
        ob.select_set(False)
    vl.objects.active = o
    o.select_set(True)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=set(passes), target="VERTEX_COLORS", use_clear=True)
    return time.time() - t


def smooth_corner_light(o, iters: int = LIGHT_SMOOTH_ITERS, name: str = "WalkLight") -> None:
    """`o`'s WalkLight (one Cycles sample set a face corner) made one value a vertex, the mean of its corners, then
    smoothed `iters` times with its neighbours (half its own, half theirs). Each corner was baked on its own, so the
    48-sample noise differed corner to corner and every face of the rock drew a shade of its own: the mosaic of square
    patches over the caves' vaults (sweep 2026-12-03; the albedo alone is smooth)."""
    me = o.data
    attr = me.color_attributes[name]
    nl, nv = len(me.loops), len(me.vertices)
    if not nl or not nv:
        return
    c = np.empty(nl * 4, np.float32)
    attr.data.foreach_get("color", c)
    c = c.reshape(-1, 4).astype(np.float64)
    lv = np.empty(nl, np.int64)
    me.loops.foreach_get("vertex_index", lv)
    acc = np.zeros((nv, 4))
    np.add.at(acc, lv, c)
    cnt = np.bincount(lv, minlength=nv).astype(np.float64)
    v = acc / np.maximum(cnt, 1.0)[:, None]
    ev = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    deg = np.bincount(ev.ravel(), minlength=nv).astype(np.float64)
    for _ in range(iters):
        nb = np.zeros_like(v)
        np.add.at(nb, ev[:, 0], v[ev[:, 1]])
        np.add.at(nb, ev[:, 1], v[ev[:, 0]])
        has = deg > 0
        v[has] = 0.5 * v[has] + 0.5 * nb[has] / deg[has, None]
    attr.data.foreach_set("color", v[lv].astype(np.float32).ravel())


def q_moon_on(look: dict) -> bool:
    return bool(look.get("moon", {}).get("on", True))


def passage_cap(spec: dict):
    """A rock cap across a passage's end (PASSAGE_CAPS): a grid facing -y at the spec's centre, its points wandering
    along y by smooth noise, with the first material of the rock piece `spec["rock"]`; linked to the scene. None when
    that piece is missing."""
    from mathutils import noise
    rock = bpy.data.objects.get(spec["rock"])
    if rock is None or rock.type != "MESH" or not rock.data.materials:
        log(f"passage cap {spec['name']}: no {spec['rock']}")
        return None
    (cx, cy), (w, h), z0, rough = spec["centre"], spec["size"], spec["z0"], spec["rough"]
    nx, nz = max(2, int(round(w / 0.25))), max(2, int(round(h / 0.25)))
    verts, faces = [], []
    for j in range(nz + 1):
        for i in range(nx + 1):
            x, z = cx - w / 2 + w * i / nx, z0 + h * j / nz
            dy = rough * noise.noise(Vector((x * 0.55, z * 0.55, 3.7)))
            verts.append((x, cy + dy, z))
    for j in range(nz):
        for i in range(nx):
            a = j * (nx + 1) + i
            faces.append((a, a + 1, a + nx + 2, a + nx + 1))   # wound so the normal faces -y, down the passage
    me = bpy.data.meshes.new(spec["name"])
    me.from_pydata(verts, [], faces)
    me.update()
    me.materials.append(rock.data.materials[0])
    me.shade_smooth()
    o = bpy.data.objects.new(spec["name"], me)
    bpy.context.scene.collection.objects.link(o)
    return o


def add_fill(o, fill: float, grade=None) -> tuple[float, float]:
    """Add the ambient floor `fill` (luminance, FILL_TINT's hue) to `o`'s WalkLight, graded by each corner's height
    with `grade` (WALL_FILL_GRADE's (z0, z1, share, tint)); returns the share of corners below 1/255 before and
    after."""
    attr = o.data.color_attributes["WalkLight"]
    n = len(attr.data)
    c = np.empty(n * 4, dtype=np.float32)
    attr.data.foreach_get("color", c)
    c = c.reshape(-1, 4)
    lum = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    tint = np.array(FILL_TINT, dtype=np.float32)
    tint /= float(tint @ lum)
    dark0 = float(((c[:, :3] @ lum) < 1.0 / 255.0).mean()) if n else 0.0
    if grade is not None and n:
        z0, z1, share, low = grade
        t = np.clip((corner_world(o)[:, 2] - z0) / max(z1 - z0, 1e-6), 0.0, 1.0)
        t = (t * t * (3.0 - 2.0 * t))[:, None]
        low_tint = tint * np.array(low, dtype=np.float32)
        low_tint /= float(low_tint @ lum)
        c[:, :3] += (fill * (share + (1.0 - share) * t) * ((1.0 - t) * low_tint + t * tint)).astype(np.float32)
    else:
        c[:, :3] += fill * tint
    attr.data.foreach_set("color", c.ravel())
    dark1 = float(((c[:, :3] @ lum) < 1.0 / 255.0).mean()) if n else 0.0
    return dark0, dark1


# ================================================================ the shell's tiling scans (SHELL_TILE)


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1.0 / 2.4) - 0.055)


def tile_sources(m) -> list:
    """The scans a shell material tiles (see SHELL_TILE): each diffuse map in node order (one entry an
    image), the scale its coordinates take on the way in (Vector Math SCALE, a Mapping's scale) and what they are
    (`box`: object coordinates, the map box-projected; `uv`: the mesh's UV map). [dict(image, scale, mode, nodes)],
    `nodes` every image node of that map; empty when it has no diffuse map."""
    if m is None or not m.use_nodes or m.node_tree is None:
        return []
    out = {}
    for n in m.node_tree.nodes:
        if n.type != "TEX_IMAGE" or n.image is None:
            continue
        low = n.image.name.lower()
        if "diff" not in low or "nor" in low or not n.image.size[0]:   # (size 0: its file is missing)
            continue
        if n.image.name in out:
            out[n.image.name]["nodes"].append(n.name)
            continue
        scale, mode = 1.0, ("box" if n.projection == "BOX" else "uv")
        sock = n.inputs["Vector"]
        for _ in range(6):
            if not sock.is_linked:
                break
            f = sock.links[0].from_node
            if f.type == "VECT_MATH" and f.operation == "SCALE":
                scale *= float(f.inputs["Scale"].default_value)
                sock = f.inputs[0]
            elif f.type == "MAPPING":
                scale *= float(f.inputs["Scale"].default_value[0])
                sock = f.inputs["Vector"]
            elif f.type == "TEX_COORD":
                mode = "uv" if sock.links[0].from_socket.name == "UV" else "box"
                break
            elif f.type == "UVMAP":
                mode = "uv"
                break
            else:
                break
        out[n.image.name] = dict(image=n.image, scale=float(scale), mode=mode, nodes=[n.name])
    return list(out.values())


def tile_source(m):
    """A shell material's first scan (tile_sources), or None when it has none."""
    s = tile_sources(m)
    return s[0] if s else None


def image_mean_linear(img) -> np.ndarray:
    """An image's mean colour in linear light (a byte image's pixels are as encoded: sRGB for a scan)."""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    rgb = px.reshape(-1, 4)[:, :3].astype(np.float64)
    if not img.is_float and img.colorspace_settings.name.lower().startswith("srgb"):
        rgb = srgb_to_linear(rgb)
    return rgb.mean(axis=0)


def loop_polys(me) -> np.ndarray:
    """The polygon of each loop."""
    tot = np.empty(len(me.polygons), np.int64)
    me.polygons.foreach_get("loop_total", tot)
    return np.repeat(np.arange(len(me.polygons)), tot)


def tile_uvs(o, layer: str, srcs: list) -> dict:
    """`o`'s UV layer `layer` for its slots' scans `srcs` (tile_source, None where a slot has none): a `uv` slot its
    mesh's first UV map times the scale; a `box` slot (or none) each face's corners in object space on the two axes
    across its dominant normal axis, times the scale. The UV layers it had are left as they were. Counts by mode."""
    me = o.data
    nl = len(me.loops)
    lp = loop_polys(me)
    mi = np.empty(len(me.polygons), np.int64)
    me.polygons.foreach_get("material_index", mi)
    nrm = np.empty(len(me.polygons) * 3)
    me.polygons.foreach_get("normal", nrm)
    axis = np.abs(nrm.reshape(-1, 3)).argmax(axis=1)[lp]
    lv = np.empty(nl, np.int64)
    me.loops.foreach_get("vertex_index", lv)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    P = co.reshape(-1, 3)[lv]
    box = np.where(axis[:, None] == 0, P[:, [1, 2]], np.where(axis[:, None] == 1, P[:, [0, 2]], P[:, [0, 1]]))
    base = None
    first = next((u.name for u in me.uv_layers if u.name != layer), None)
    if first is not None:
        base = np.empty(nl * 2, np.float32)
        me.uv_layers[first].data.foreach_get("uv", base)
        base = base.reshape(-1, 2).astype(np.float64)
    known = [s for s in srcs if s is not None]
    uv = np.zeros((nl, 2))
    counts = defaultdict(int)
    lmi = mi[lp]
    for k in range(max(1, len(srcs))):
        sel = lmi == k if len(srcs) > 1 else np.ones(nl, bool)
        s = srcs[k] if k < len(srcs) and srcs[k] is not None else None
        scale = s["scale"] if s else (known[0]["scale"] if known else TILE_FALLBACK_SCALE)
        if s and s["mode"] == "uv" and base is not None:
            uv[sel] = base[sel] * scale
            counts["uv"] += int(sel.sum())
        else:
            uv[sel] = box[sel] * scale
            counts["box"] += int(sel.sum())
    out = me.uv_layers.get(layer) or me.uv_layers.new(name=layer)
    out.data.foreach_set("uv", uv.astype(np.float32).ravel())
    return dict(counts)


def corner_world(o) -> np.ndarray:
    """Each face corner's position in world space."""
    me = o.data
    lv = np.empty(len(me.loops), np.int64)
    me.loops.foreach_get("vertex_index", lv)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    M = np.array(o.matrix_world)
    return (co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3])[lv]


def corner_values(me, name: str) -> np.ndarray:
    a = me.color_attributes[name]
    c = np.empty(len(a.data) * 4, np.float32)
    a.data.foreach_get("color", c)
    return c.reshape(-1, 4).astype(np.float64)


def tile_shell(o, means: list) -> dict:
    """The shell piece `o` (its light in `WalkLight`, its smoothed albedo in `WalkAlbedo`, one value a vertex) made to
    carry its scans (see SHELL_TILE): WalkLight times the albedo over the mean of its corner's slot's scan (`means`,
    linear RGB a slot), the ratio within TILE_RATIO, and the lantern's grade `_tint` (a point attribute) from the same
    ratio. WalkAlbedo is removed. Stats."""
    me = o.data
    L = corner_values(me, "WalkLight")
    A = corner_values(me, "WalkAlbedo")[:, :3]
    mi = np.empty(len(me.polygons), np.int64)
    me.polygons.foreach_get("material_index", mi)
    M = np.asarray(means, np.float64).reshape(-1, 3)
    D = M[np.clip(mi[loop_polys(me)], 0, len(M) - 1)]
    R = np.clip(A / np.maximum(D, 1e-4), TILE_RATIO[0], TILE_RATIO[1])
    L[:, :3] *= R
    me.color_attributes["WalkLight"].data.foreach_set("color", L.astype(np.float32).ravel())
    lv = np.empty(len(me.loops), np.int64)
    me.loops.foreach_get("vertex_index", lv)
    nv = len(me.vertices)
    acc = np.zeros((nv, 3))
    np.add.at(acc, lv, R)
    Rv = acc / np.maximum(np.bincount(lv, minlength=nv), 1)[:, None]
    tint = TINT_REF * Rv ** (1.0 / TINT_GAMMA)
    if "_tint" in me.attributes:
        me.attributes.remove(me.attributes["_tint"])
    me.attributes.new("_tint", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", tint.astype(np.float32).ravel())
    me.color_attributes.remove(me.color_attributes["WalkAlbedo"])
    i = me.color_attributes.find("WalkLight")
    me.color_attributes.active_color_index = i
    me.color_attributes.render_color_index = i
    lum = np.array([0.2126, 0.7152, 0.0722])
    rl = R @ lum
    return dict(ratio_p5=round(float(np.percentile(rl, 5)), 3), ratio_p50=round(float(np.median(rl)), 3),
                ratio_p95=round(float(np.percentile(rl, 95)), 3),
                clipped=round(float(((A / np.maximum(D, 1e-4) @ lum) > TILE_RATIO[1]).mean()), 4),
                albedo_mean=[round(float(v), 4) for v in A.mean(axis=0)])


def puddle_feather(o, img, floor_drawn, feather: float) -> dict:
    """The puddle piece `o` (its map `img`) drawn as the wet floor round it (PUDDLE_FEATHER): each vertex's light is the
    floor's drawn colour at the nearest floor corner over the map's mean, and its `_tint` (the lantern's grade) the
    floor's albedo there over the map's mean; both times 1 at the puddle's edge, going down to PUDDLE_DARK at `feather`
    metres in (along its edges, smoothstep). `floor_drawn` is (corner positions, drawn linear RGB, albedo linear RGB)
    of the floor. Stats."""
    import bmesh
    me = o.data
    nv = len(me.vertices)
    if not nv:
        return {}
    bm = bmesh.new()
    bm.from_mesh(me)
    rim = np.zeros(nv, bool)
    for v in bm.verts:
        rim[v.index] = v.is_boundary
    bm.free()
    ev = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    co = np.empty(nv * 3)
    me.vertices.foreach_get("co", co)
    M = np.array(o.matrix_world)
    P = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
    el = np.linalg.norm(P[ev[:, 0]] - P[ev[:, 1]], axis=1)
    d = np.where(rim, 0.0, np.inf)
    for _ in range(200):   # the distance in from the edge, along the edges
        d0 = d.copy()
        np.minimum.at(d, ev[:, 0], d[ev[:, 1]] + el)
        np.minimum.at(d, ev[:, 1], d[ev[:, 0]] + el)
        if np.array_equal(d, d0):
            break
    d[~np.isfinite(d)] = feather
    t = np.clip(d / feather, 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    k = (1.0 - t) + t * PUDDLE_DARK
    fp, frgb, falb = floor_drawn
    kd = KDTree(len(fp))
    for i, p in enumerate(fp):
        kd.insert(Vector(p), i)
    kd.balance()
    near = np.array([kd.find(Vector(p))[1] for p in P])
    dm = np.maximum(image_mean_linear(img), 1e-4)
    light = k[:, None] * frgb[near] / dm
    ratio = np.clip(k[:, None] * falb[near] / dm, TILE_RATIO[0], TILE_RATIO[1])
    lv = np.empty(len(me.loops), np.int64)
    me.loops.foreach_get("vertex_index", lv)
    L = corner_values(me, "WalkLight")
    lum = np.array([0.2126, 0.7152, 0.0722])
    own = float((L[:, :3] @ lum).mean())
    L[:, :3] = light[lv]
    me.color_attributes["WalkLight"].data.foreach_set("color", L.astype(np.float32).ravel())
    tint = TINT_REF * ratio ** (1.0 / TINT_GAMMA)
    if "_tint" in me.attributes:
        me.attributes.remove(me.attributes["_tint"])
    me.attributes.new("_tint", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", tint.astype(np.float32).ravel())
    return dict(vertices=nv, rim=int(rim.sum()), inside=int((t >= 1.0).sum()), own_light=round(own, 4),
                light=round(float((light @ lum).mean()), 4), ratio_p50=round(float(np.median(ratio @ lum)), 3))


def toned_material(m, rgb):
    """A copy of `m` whose base colour is multiplied by `rgb` (linear; PROP_TONE), for the albedo bake."""
    t = m.copy()
    t.name = f"{m.name}@tone"
    b = principled(t)
    if b is None:
        return m
    bc = b.inputs["Base Color"]
    if bc.is_linked:
        src = bc.links[0].from_socket
        mix = t.node_tree.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        t.node_tree.links.new(src, mix.inputs["A"])
        mix.inputs["B"].default_value = (*[float(v) for v in rgb], 1.0)
        t.node_tree.links.new(mix.outputs["Result"], bc)
    else:
        bc.default_value = (*[float(c) * float(v) for c, v in zip(bc.default_value[:3], rgb)], bc.default_value[3])
    return t


def material_albedo(m):
    """A lit material's base colour luminance (linear): its map's mean, or its constant; None without a Principled."""
    b = principled(m)
    if b is None:
        return None
    bc = b.inputs["Base Color"]
    lum = np.array([0.2126, 0.7152, 0.0722])
    if bc.is_linked:
        f = bc.links[0].from_node
        if f.type != "TEX_IMAGE" or f.image is None or not f.image.size[0]:
            return None
        return float(image_mean_linear(f.image) @ lum)
    return float(np.asarray(bc.default_value[:3]) @ lum)


def prop_fill(m, k: float) -> bool:
    """A lit material's own base colour (its map, or its constant) added as an emission of strength `k` (see
    CAVE_PROP_FILL); False when it has no Principled or already emits."""
    b = principled(m)
    if b is None:
        return False
    ec, es = b.inputs["Emission Color"], b.inputs["Emission Strength"]
    if ec.is_linked or (es.default_value > 0.0 and max(ec.default_value[:3]) > 0.0):
        return False
    bc = b.inputs["Base Color"]
    if bc.is_linked:
        f = bc.links[0].from_node
        if f.type != "TEX_IMAGE":
            return False
        m.node_tree.links.new(f.outputs["Color"], ec)
    else:
        ec.default_value = tuple(bc.default_value)
    es.default_value = float(k)
    return True


def view_bvh(objs, centres, r: float = 8.0):
    """A BVH of what is drawn within `r` (in the plan) of `centres`, the plants' alpha cards left out (the walker sees
    through them), in world space; None when nothing is there."""
    verts, tris, off = [], [], 0
    for o in objs:
        mats = [m for m in o.data.materials if m is not None]
        if mats and all(m.name.startswith("WF_") for m in mats):
            continue
        M = o.matrix_world
        bb = [M @ Vector(c) for c in o.bound_box]
        xa, xb = min(v.x for v in bb), max(v.x for v in bb)
        ya, yb = min(v.y for v in bb), max(v.y for v in bb)
        if not any(max(xa - cx, 0.0, cx - xb) ** 2 + max(ya - cy, 0.0, cy - yb) ** 2 <= r * r for cx, cy in centres):
            continue
        me = o.data
        me.calc_loop_triangles()
        if not len(me.loop_triangles):
            continue
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3) @ np.array(M.to_3x3()).T + np.array(M.translation)
        t = np.empty(len(me.loop_triangles) * 3, np.int64)
        me.loop_triangles.foreach_get("vertices", t)
        verts.append(co)
        tris.append(t.reshape(-1, 3) + off)
        off += len(co)
    if not verts:
        return None
    return BVHTree.FromPolygons(np.concatenate(verts).tolist(), np.concatenate(tris).tolist(), all_triangles=True)


def clearance(bvh, x: float, y: float, z: float, far: float = 3.0, n: int = 32) -> float:
    """The nearest drawn surface round (x, y) at eye and chest height over the floor z (metres, `far` at most)."""
    best = far
    if bvh is None:
        return best
    for h in (CHEST_M, EYE_M):
        o = Vector((x, y, z + h))
        for k in range(n):
            a = 2.0 * math.pi * k / n
            hit = bvh.ray_cast(o, Vector((math.cos(a), math.sin(a), 0.0)), far)
            if hit[0] is not None:
                best = min(best, hit[3])
    return best


def inside_drawn(bvh, x: float, y: float, z: float) -> bool:
    """(x, y) at chest or eye height over the floor z is inside something drawn: the first surface straight above is
    seen from its back (its normal points up, away from the point), as from inside a boulder or a wall."""
    if bvh is None:
        return False
    for h in (CHEST_M, EYE_M):
        hit = bvh.ray_cast(Vector((x, y, z + h)), Vector((0.0, 0.0, 1.0)), 50.0)
        if hit[0] is not None and hit[1].z > 0.0:
            return True
    return False


def in_sight(bvh, a: tuple, b: tuple) -> bool:
    """Nothing drawn between the points a and b ((x, y, floor z) each) at chest and eye height."""
    if bvh is None:
        return True
    for h in (CHEST_M, EYE_M):
        p, q = Vector((a[0], a[1], a[2] + h)), Vector((b[0], b[1], b[2] + h))
        d = q - p
        if d.length > 1e-6 and bvh.ray_cast(p, d.normalized(), d.length)[0] is not None:
            return False
    return True


def view_run(bvh, x: float, y: float, z: float, facing: str, far: float = 50.0) -> float:
    """Metres clear at eye height along `facing` (the least of three rays, 10 degrees either side and straight)."""
    if bvh is None:
        return far
    best = far
    for da in (-10.0, 0.0, 10.0):
        a = math.radians(FACING[facing] + da)
        hit = bvh.ray_cast(Vector((x, y, z + EYE_M)), Vector((math.cos(a), math.sin(a), 0.0)), far)
        if hit[0] is not None:
            best = min(best, hit[3])
    return best


def spawn_facing(bvh, x: float, y: float, z: float, facing: str) -> tuple:
    """The facing a spawn arrives with, and the clear run along it (rooms commit 267f2d61's rule)."""
    facing = facing if facing in FACING else "n"
    runs = {f: view_run(bvh, x, y, z, f) for f in FACING_TURN[facing]}
    for f in FACING_TURN[facing]:
        if runs[f] >= SPAWN_VIEW_M:
            return f, runs[f]
    f = max(FACING_TURN[facing], key=lambda k: runs[k])
    return f, runs[f]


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
        if not self.cave:   # a teal light (the moss and the drowned adit's glow) on the snow (TEAL_LIGHT)
            toned = []
            for o in lights:
                c = tuple(o.data.color)
                if c[0] < TEAL_LIGHT[0] * min(c[1], c[2]):
                    o.data = o.data.copy()
                    lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
                    cool = np.array(TEAL_LIGHT[1]) * lum / float(np.dot(TEAL_LIGHT[1], (0.2126, 0.7152, 0.0722)))
                    o.data.color = tuple(float(v) for v in TEAL_LIGHT[2] * np.array(c) + (1 - TEAL_LIGHT[2]) * cool)
                    o.data.energy *= TEAL_LIGHT[3]
                    toned.append(o.name)
            self.rep["teal_lights_toned"] = toned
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
        caps = []
        for spec in PASSAGE_CAPS.get(self.scene_id, ()):   # a passage's end closed short of the hull (PASSAGE_CAPS)
            cap = passage_cap(spec)
            if cap is not None:
                self.objs.append(cap)
                caps.append(dict(name=cap.name, triangles=tris_of(cap.data), material=cap.data.materials[0].name))
        self.rep["passage_caps"] = caps
        log(f"{len(self.objs)} meshes drawn, {len(dropped)} left out, {len(self.lights)} lights")

    # ------------------------------------------------------------ 3. geometry
    def geometry(self):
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
        cache = {}       # (source mesh, target, slots) -> the mesh every such group shares
        lods = []        # the report's row of each new mesh
        paths = defaultdict(int)

        def lod(o0, me, master, target, tree, group=(), cap=None):
            """The mesh for the instances of `me` at `target` triangles and at most `cap` (None: the whole master, as
            the close caps allow, for the instances `group`), from the master."""
            src = master or me
            mats = list(me.materials)
            want = tris_of(src) if target is None else target
            if str(o0.get("wdi_part", "")).startswith("meshy:") or tree:
                top = MASTER_CLOSE_MAX
            else:
                size = max((max(o.dimensions) for o in group), default=0.0)
                top = min(SCAN_CLOSE_MAX, max(1000, int(SCAN_CLOSE_PER_M * size)))
            if target is None and tris_of(src) > top:
                want = max(tris_of(me), top)
            cap = want if cap is None else cap
            key = (src.name, want, cap, tuple(m.name if m else "" for m in mats))
            if key in cache:
                return cache[key]
            if src is me and want >= tris_of(me):
                cache[key] = me
                return me
            crown = walk_export().PINE_CROWN if tree and o0.get("wdi_model") in PINE_MODELS else None
            new, info = simplified(src, want, f"{src.name}@ww{want}", mats, cap, tree=tree, crown=crown)
            if new is None:     # nothing at most the cap: the placed mesh as the build made it
                new = me
            paths[info["path"]] += 1
            lods.append(dict(mesh=new.name, source=src.name, placed=me.name, master=master is not None, target=want,
                             **info))
            cache[key] = new
            return new

        models = model_meshes()
        for mname, users in by_mesh.items():
            me = users[0].data
            n = tris_of(me)
            before += n * len(users)
            o0 = users[0]
            if o0.name.startswith(SHELL_NAMES) or o0.name.startswith(FLOOR_NAMES) or o0.name.startswith(FLOOR_PREFIX):
                after += n * len(users)
                continue
            master = master_of(o0, me, models)
            if o0 in forest_objs:
                close, near, far = [], [], []
                for o in users:
                    p = o.matrix_world.translation
                    inside = x0 - TREE_FAR_M <= p.x <= x1 + TREE_FAR_M and y0 - TREE_FAR_M <= p.y <= y1 + TREE_FAR_M
                    if near_stand(o, stands, TREE_CLOSE_TREES_M - TREE_CLOSE_M):
                        close.append(o)
                    else:
                        (near if inside else far).append(o)
                n_close += len(close)
                tree = o0.get("wdi_model") in TREE_MODELS
                if PINE_IMPOSTOR and o0.get("wdi_model") in PINE_MODELS:
                    # the whole master by the walker, the cards beyond (PINE_IMPOSTOR)
                    src = master or me
                    if close:
                        whole = tris_of(src)
                        new = lod(o0, me, master, whole, tree=True, group=close, cap=whole)
                        for o in close:
                            o.data = new
                        after += tris_of(new) * len(close)
                    rest = near + far
                    if rest:
                        key = ("impostor", src.name, tuple(m.name if m else "" for m in me.materials))
                        if key not in cache:
                            imp, info = pine_impostor(src, list(me.materials), f"{src.name}@imp")
                            cache[key] = imp
                            paths["impostor"] += 1
                            lods.append(dict(mesh=imp.name, source=src.name, placed=me.name,
                                             master=master is not None, target=tris_of(imp), objects=len(rest),
                                             **info))
                            log(f"impostor {imp.name}: {info}")
                        for o in rest:
                            o.data = cache[key]
                        after += tris_of(cache[key]) * len(rest)
                    continue
                close_t = max(n, TREE_CLOSE_TRIS)
                for group, target, cap in ((close, close_t, close_t), (near, min(TREE_TRIS, n), TREE_TRIS),
                                           (far, min(TREE_FAR_TRIS, n), TREE_FAR_TRIS)):
                    if group:
                        # the grass, ferns and roots by the walker: the placed mesh (their masters put the forests
                        # over budget, and the build's LOD of them never sharded)
                        new = me if group is close and not tree else lod(o0, me, master, target, tree=tree,
                                                                        group=group, cap=cap)
                        for o in group:
                            o.data = new
                        after += tris_of(new) * len(group)
                continue
            cap = (MODEL_TRIS if n > 30000 else MODEL_SMALL_TRIS) if o0.get("wdi_model") else OTHER_TRIS
            # a piece the walker stands beside keeps its master: the collapse decimate broke the Tin Mine, the
            # scanned rocks and the pickaxe into shards at arm's length (owner, 2026-12-03)
            close = [o for o in users if near_stand(o, stands)]
            rest = [o for o in users if o not in close]
            n_close += len(close)
            for group, target in ((close, None), (rest, min(cap, n))):
                if group:
                    new = lod(o0, me, master, target, tree=False, group=group, cap=None if target is None else cap)
                    for o in group:
                        o.data = new
                    after += tris_of(new) * len(group)
        self.rep["triangles_before"], self.rep["triangles_after"] = before, after
        self.rep["kept_master_close"] = dict(count=n_close, radius_m=TREE_CLOSE_M, trees_radius_m=TREE_CLOSE_TREES_M)
        self.rep["trees_close"] = self.rep["kept_master_close"]     # the old key, kept for readers of older reports
        self.rep["simplified"] = dict(paths=dict(paths), meshes=lods)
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
        self.rep["cycles_device"] = walk_export().cycles_device(sc)   # the CPU unless WDI_CYCLES_DEVICE names a GPU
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
            own = SHELL_EXTRA.get(self.scene_id, ())
            water_names = CAVE_WATER + tuple(n for n in CAVE_POOLS if n not in own)
            extra = own + water_names + CAVE_DECALS
            shell = SHELL_NAMES + extra
            fill = WALK_FILL.get(self.scene_id, 0.0)
            fills = {}
            # the floor first (the water's albedo is lifted towards its mean), the water last
            pieces = sorted((o for o in self.objs if o.name.startswith(shell)),
                            key=lambda o: (not o.name.startswith("HM_Ground"), o.name.startswith(water_names), o.name))
            # the rock and the floor tile their scans (SHELL_TILE); the water and the sea door's lake keep a map
            tiled = {}
            if SHELL_TILE:
                for o in pieces:
                    if o.name.startswith(SHELL_NAMES):
                        srcs = [tile_sources(s.material) for s in o.material_slots]
                        if any(srcs):
                            tiled[o.name] = srcs
            plan = shell_px_plan([o for o in pieces if o.name not in tiled], extra, self.rect)
            self.rep["shell_maps"] = dict(px=plan, mb=round(sum(map_mb(p) for p in plan.values()), 1))
            floor_rgb, means, done = None, {}, []
            tiles_rep = {}
            shell_pts, shell_lum = [], []   # the drawn shell's brightness by place, for the models' fill
            # every bake first, with every material still the build's own (an unlit replacement is transparent to the
            # bake's rays: the floor replaced first let the rock's light bake through it); then the materials
            for o in pieces:
                if o.data.users > 1:
                    o.data = o.data.copy()
                me = o.data
                mats = [s.material for s in o.material_slots if s.material]
                water = o.name.startswith(water_names)
                img = None
                if o.name in tiled:
                    # the albedo, one value a vertex (smoothed), for the scans' colour (tile_shell)
                    bake_s += bake_vertex_light(o, mats, 4, name="WalkAlbedo", passes=("COLOR",))
                    smooth_corner_light(o, ALBEDO_SMOOTH_ITERS, name="WalkAlbedo")
                    if o.name.startswith("HM_Ground") and floor_rgb is None:
                        # the floor's albedo inside the walk's rectangle only (round 3b: the whole ground's mean took
                        # in the 90 x 82 m snowy apron round the Tin Gallery mouth, and the lifted water drew as pale
                        # grey cards, 0.51 against the Flooded Gallery's 0.25)
                        A = corner_values(me, "WalkAlbedo")[:, :3]
                        P = corner_world(o)
                        x0, y0, x1, y1 = self.rect
                        ins = (P[:, 0] >= x0) & (P[:, 0] <= x1) & (P[:, 1] >= y0) & (P[:, 1] <= y1)
                        a = A[ins].mean(axis=0) if ins.sum() >= 64 else A.mean(axis=0)
                        floor_rgb = [float(v) for v in linear_to_srgb(a)]
                        self.rep["floor_rgb"] = dict(srgb=[round(v, 4) for v in floor_rgb], corners_inside=int(ins.sum()),
                                                     corners=len(A))
                else:
                    px = plan[o.name]
                    img = bpy.data.images.new(f"WL_{o.name}", px, px, alpha=False)
                    # a cube projection packed; the floor (HM_Ground) top-down over the walk's rectangle, as before the
                    # 2026-12-03 fix pass: packed whole, the 90 x 82 m ground (its snowy apron round the mouth
                    # included) left the walk's 30 x 21 m a tenth of the map, and the floor drew pale and smeared
                    # (sweep 2026-12-03, cave_entry and cave_gallery: "brown dirt to white"); beyond the rectangle
                    # the map repeats, as it did
                    if o.name.startswith("HM_Ground"):
                        planar_uv(o, "WalkBake", self.rect)
                    else:
                        smart_uv(o, "WalkBake", px, cube=True)
                    lift = None
                    k_lift = WATER_LIFT if water else DECAL_LIFT if o.name.startswith(CAVE_DECALS) else 0.0
                    if k_lift > 0.0 and floor_rgb is not None:
                        lift = (lambda im, f=[k_lift * c for c in floor_rgb]: lift_albedo(im, f))
                    bake_s += bake_object(o, img, "WalkBake", mats, False, 4, post=lift)
                    means[o.name] = image_mean(img)
                    if o.name.startswith("HM_Ground") and floor_rgb is None:
                        floor_rgb = means[o.name]
                if water:
                    # the light a matte surface there would take: the water's own shader has no diffuse part, so its
                    # diffuse light baked to 0 and the puddles stayed black under the fill
                    me.materials.clear()
                    me.materials.append(matte_material())
                light_s += bake_vertex_light(o, mats, self.a.bake_samples)
                smooth_corner_light(o)
                if fill > 0.0:
                    grade = WALL_FILL_GRADE.get(self.scene_id) if o.name.startswith("HM_Rock") else None
                    d0, d1 = add_fill(o, fill, grade)
                    fills[o.name] = dict(dark_before=round(d0, 4), dark_after=round(d1, 4))
                done.append((o, img))
                log(f"shell bakes {o.name}: {'tiled' if img is None else str(img.size[0]) + ' px'}, "
                    f"{light_s:.0f}s light so far")
            floor_drawn, puddles_rep = None, {}
            for o, img in done:
                me = o.data
                if img is None:
                    # one material a slot, its first scan (a slot with none takes the first slot's that has one)
                    slots = tiled[o.name]
                    known = next(x[0] for x in slots if x)
                    use = [x[0] if x else known for x in slots] or [known]
                    new_mi = np.empty(len(me.polygons), np.int64)
                    me.polygons.foreach_get("material_index", new_mi)
                    new_mi = np.clip(new_mi, 0, len(use) - 1)
                    scan_means = [image_mean_linear(x["image"]) for x in use]
                    row = dict(scans=[x["image"].name for x in use], scale=[round(x["scale"], 4) for x in use],
                               mode=[x["mode"] for x in use], uv=tile_uvs(o, "WalkTile", use),
                               scan_mean=[[round(float(v), 4) for v in mm] for mm in scan_means],
                               faces=np.bincount(new_mi, minlength=len(use)).tolist())
                    row.update(tile_shell(o, scan_means))
                    lum_w = np.array([0.2126, 0.7152, 0.0722])
                    D = np.array([float(np.dot(mm, lum_w)) for mm in scan_means])[new_mi[loop_polys(me)]]
                    tiles_rep[o.name] = row
                    new = [baked_material(f"WT_{o.name}_{k}", x["image"], "WalkTile", unlit=True,
                                          light_attr="WalkLight") for k, x in enumerate(use)]
                    me.materials.clear()   # (which sets every face's index to 0: so the indices after it; until
                    for nm in new:         # round 3b every face of a tiled shell drew its first slot's scan)
                        me.materials.append(nm)
                    me.polygons.foreach_set("material_index", new_mi)
                    keep = "WalkTile"
                    if o.name.startswith("HM_Ground") and floor_drawn is None:   # the puddles' edge (PUDDLE_FEATHER)
                        M3 = np.asarray(scan_means, np.float64).reshape(-1, 3)[new_mi[loop_polys(me)]]
                        lvf = np.empty(len(me.loops), np.int64)
                        me.loops.foreach_get("vertex_index", lvf)
                        tf = np.empty(len(me.vertices) * 3, np.float32)
                        me.attributes["_tint"].data.foreach_get("vector", tf)
                        Rf = (tf.reshape(-1, 3).astype(np.float64)[lvf] / TINT_REF) ** TINT_GAMMA
                        floor_drawn = (corner_world(o), corner_values(me, "WalkLight")[:, :3] * M3, Rf * M3)
                else:
                    D = float(np.dot(image_mean_linear(img), [0.2126, 0.7152, 0.0722]))
                    nm = baked_material(f"WL_{o.name}", img, "WalkBake", unlit=True, light_attr="WalkLight")
                    if o.name.startswith(own):   # an atlas the lantern's sampler would scramble (SHELL_EXTRA)
                        nm["wdi_lantern"] = False
                    me.materials.clear()
                    me.materials.append(nm)
                    keep = "WalkBake"
                    feather = PUDDLE_FEATHER.get(self.scene_id, 0.0)
                    if feather > 0.0 and o.name.startswith(CAVE_WATER) and floor_drawn is not None:
                        puddles_rep[o.name] = puddle_feather(o, img, floor_drawn, feather)
                for uvl in [u.name for u in me.uv_layers if u.name != keep]:
                    me.uv_layers.remove(me.uv_layers[uvl])
                o["wdi_shell_baked"] = True
                n_bakes += 1
                # what the shell draws there (light times the map's mean), for the models' fill (CAVE_PROP_FILL)
                Lc = corner_values(me, "WalkLight")[:, :3] @ np.array([0.2126, 0.7152, 0.0722])
                shell_pts.append(corner_world(o))
                shell_lum.append(Lc * D)
            self.shell_light = (np.concatenate(shell_pts), np.concatenate(shell_lum)) if shell_pts else None
            self.rep["shell_tiles"] = tiles_rep
            self.rep["puddles_feathered"] = puddles_rep
            self.rep["fill"] = dict(luminance=fill, tint=list(FILL_TINT), objects=fills,
                                    moon_in_bake=self.scene_id in MOON_BAKE and q_moon_on(self.look))
        n_rebaked = n_atlas = 0
        black = []
        for mname, users in by_mesh.items():
            o = users[0]
            if o.get("wdi_shell_baked"):
                continue
            me = o.data
            tones = PROP_TONE.get(self.scene_id, {}).get(o.name.split(".")[0])
            if tones:   # a material toned before the bake (PROP_TONE)
                for i, m in enumerate(me.materials):
                    if m is not None and m.name in tones:
                        me.materials[i] = toned_material(m, tones[m.name])
                        self.rep.setdefault("toned", []).append(f"{o.name}: {m.name} x {list(tones[m.name])}")
            need = []
            rebake = me.get("ww_rebake_from")   # a positions-only LOD (simplified()): every map baked from its master
            orig = list(me.materials)
            for i, m in enumerate(me.materials):
                if m is not None and m.get("ww_impostor"):   # a pine's cards (pine_impostor): as made
                    continue
                k = kinds.get(m.name) if m else "const"
                if m is not None and k is None:
                    k = kinds[m.name] = classify(m)
                if rebake and k in ("img", "foliage", "bake"):
                    need.append(i)
                elif k == "rgb":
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
                px = self.a.shell_px or 2048
                planar_uv(o, "WalkBake", self.rect)
            else:
                area = sum(p.area for p in me.polygons if p.material_index in need) * max(o.matrix_world.to_scale()) ** 2
                px = int(2 ** math.ceil(math.log2(max(64.0, math.sqrt(max(area, 1e-4)) / ALBEDO_TEXEL_M))))
                px = max(64, min(TEX_PX if len(me.polygons) >= 1000 else 256, px))   # a far LOD: 256 at most
                first = me.uv_layers[0].name if len(me.uv_layers) else None
                atlas, ast = atlas_ok(me, first) if first and first != "WalkBake" else (False, None)
                if atlas:    # the piece's own atlas (see ATLAS_MIN_COVER), copied
                    u = np.empty(len(me.loops) * 2, np.float32)
                    me.uv_layers[first].data.foreach_get("uv", u)
                    wb = me.uv_layers.get("WalkBake") or me.uv_layers.new(name="WalkBake")
                    wb.data.foreach_set("uv", u)
                    me.uv_layers.active = me.uv_layers[first]
                    n_atlas += 1
                else:
                    smart_uv(o, "WalkBake", px)
                if first:
                    me.uv_layers[first].active_render = True
            img = bpy.data.images.new(f"WA_{me.name}", px, px, alpha=False)
            # every material of the object takes the target (Cycles wants one in each); only `need` is replaced
            mats = list({m.name: m for m in me.materials if m is not None}.values())
            src = None
            if rebake:   # the master, with this mesh's own materials, where this instance stands
                sme = bpy.data.meshes[rebake].copy()
                with_materials(sme, orig)
                src = bpy.data.objects.new("WW_bake_source", sme)
                src.matrix_world = o.matrix_world.copy()
                self.sc.collection.objects.link(src)
                smooth = np.empty(len(me.polygons), bool)
                me.polygons.foreach_get("use_smooth", smooth)
                me.shade_flat()   # rays along the face normals (as the village's rebake: thin parts' normals cancel)
            try:
                ext = min(0.6, max(0.03, 1.5 * float(me.get("ww_err", 0.0)) * max(o.matrix_world.to_scale())))
                bake_s += bake_object(o, img, "WalkBake", mats, False, 4, source=src, extrusion=ext)
            except RuntimeError as e:   # written down, and the faces take the grey stand-in
                self.rep.setdefault("bake_failed", []).append(f"{o.name}: {e}")
                log("BAKE FAILED", o.name, e)
                grey = bpy.data.materials.get("WW_grey") or bpy.data.materials.new("WW_grey")
                for i in need:
                    me.materials[i] = grey
                continue
            finally:
                if src is not None:
                    bpy.data.objects.remove(src, do_unlink=True)
                    bpy.data.meshes.remove(sme)
                    me.polygons.foreach_set("use_smooth", smooth)
            n_rebaked += 1 if src is not None else 0
            if max(image_mean(img)) < 1e-3:   # nothing baked (the 2026-12-03 sweep's black rocks): written down
                black.append(me.name)
                log("BLACK MAP", o.name, me.name)
            nm = baked_material(f"WA_{me.name}", img, "WalkBake", unlit=False)
            for i in need:
                me.materials[i] = nm
            n_bakes += 1
        # the kept maps at TEX_PX at most
        scaled = 0
        for img in bpy.data.images:
            if img.size[0] > TEX_PX or img.size[1] > TEX_PX:
                if img.name.startswith(("WL_", "WA_HM_Ground", "WI_")):
                    continue
                w, h = img.size
                f = TEX_PX / max(w, h)
                img.scale(max(1, int(w * f)), max(1, int(h * f)))
                scaled += 1
        if self.cave and CAVE_PROP_FILL > 0.0 and getattr(self, "shell_light", None) is not None:
            # the models' own colour as an emission, CAVE_PROP_FILL of the shell's brightness round them
            pts, lum = self.shell_light
            kd = KDTree(len(pts))
            for i, p in enumerate(pts):
                kd.insert(Vector(p), i)
            kd.balance()
            near, trees = {}, set()
            for o in self.objs:
                if o.get("wdi_shell_baked") or o.type != "MESH":
                    continue
                if o.get("wdi_model") in TREE_MODELS:   # the woods past the mouth: flat (IMPOSTOR_CAVE_FILL)
                    trees.update(m.name for m in o.data.materials if m is not None)
                bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
                probe = bb + [sum(bb, Vector()) / 8.0]
                vals = [lum[i] for q in probe for (_, i, _) in kd.find_n(q, PROP_FILL_NEAR)]
                here = float(np.median(vals)) if vals else 0.0
                for m in o.data.materials:
                    if m is not None:
                        near[m.name] = min(near.get(m.name, math.inf), here)
            rows, filled = {}, 0
            for name, here in near.items():
                m = bpy.data.materials[name]
                alb = material_albedo(m)
                if alb is None:
                    continue
                k = min(PROP_FILL_MAX, CAVE_PROP_FILL * (here + PROP_FILL_LANTERN) / max(alb, PROP_FILL_ALB_MIN))
                k *= PROP_FILL_SCALE.get(self.scene_id, {}).get(name, 1.0)
                if m.get("ww_impostor") or name in trees:   # a pine's cards, a tree: flat (IMPOSTOR_CAVE_FILL)
                    k = IMPOSTOR_CAVE_FILL
                if prop_fill(m, k):
                    filled += 1
                    rows[name] = dict(shell=round(here, 4), albedo=round(alb, 4), strength=round(k, 3))
            self.rep["prop_fill"] = dict(share=CAVE_PROP_FILL, materials=filled, of=len(near), each=rows)
        self.rep["bakes"] = dict(count=n_bakes, albedo_s=round(bake_s, 1), light_s=round(light_s, 1),
                                 maps_scaled=scaled, rebaked_from_master=n_rebaked, on_own_atlas=n_atlas,
                                 black=black)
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
        self.coll_bvh = BVHTree.FromPolygons(verts, faces, all_triangles=True)
        self.rep["collision"] = dict(triangles=len(faces), ground_triangles=ground_tris, blocks=blocks, floor_misses=miss,
                                     ground_z=[round(lo, 3), round(hi, 3)])
        log("collision", self.rep["collision"])

    def floor_at(self, x, y) -> float:
        """The collision floor's height at its grid node nearest (x, y)."""
        x0, y0, nx, ny = self.grid
        i = min(nx, max(0, int(round((x - x0) / GRID_M))))
        j = min(ny, max(0, int(round((y - y0) / GRID_M))))
        return float(self.hz[j, i])

    def surface_at(self, x, y) -> float:
        """The collision mesh's height under (x, y): a ray down from 1.5 m over the nearest grid node, as walk_index's
        stand_on_ground looks (the floor runs straight between the nodes, so a point off a node is not at its height);
        the node's height when the ray misses."""
        z = self.floor_at(x, y)
        hit = self.coll_bvh.ray_cast(Vector((x, y, z + 1.5)), Vector((0.0, 0.0, -1.0)), 10.0)
        return float(hit[0].z) if hit[0] is not None else z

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
        root["fog_color"] = CAVE_FOG if self.cave else [round(float(v), 4) for v in q["sky"]["horizon"][:3]]
        root["fog_density"] = float(q["fog"]["density"])
        if self.cave:
            root["wdi_indoor"] = True
            root["wdi_lantern"] = True
        root["wdi_light_mode"] = "COMPAT"
        root["wdi_look"] = f"tools/blender/meshy_looks/{self.look_file}"
        self.root = root
        W, H = self.W, self.H
        spawns, portals = [], []
        doors = [tile_centre(W, H, p["x"], p["y"]) for p in self.game["portals"] if p.get("to") and p.get("toSpawn")]
        centres = [tile_centre(W, H, s["x"], s["y"]) for s in self.game["spawns"]]
        bvh = view_bvh(self.objs, centres)
        for s in self.game["spawns"]:
            x, y = tile_centre(W, H, s["x"], s["y"])
            x, y, room0, room = self.spawn_place(bvh, x, y, doors)
            z = self.surface_at(x, y) + SPAWN_LIFT
            e = bpy.data.objects.new(f"Spawn_{self.scene_id}_{s['id']}", None)
            sc.collection.objects.link(e)
            scene_facing = s.get("facing", "n")
            facing, run = spawn_facing(bvh, x, y, z, scene_facing)
            theta = FACING[facing]
            e.location = (x, y, z)
            e.rotation_euler = (0.0, 0.0, math.radians(theta - 90.0))   # local +Y (glTF -Z) along the facing
            e["wdi_spawn"] = SPAWN_WORDS.get((self.scene_id, s["id"]), s["id"].replace("_", " ").capitalize())
            e["wdi_district"] = self.game["name"]
            e["wdi_facing"] = facing
            e["wdi_facing_deg"] = theta
            row = dict(id=e.name[6:], xy=[round(x, 3), round(y, 3)], z=round(z, 3), facing=facing,
                       clear_ahead_m=round(run, 2), room_m=round(room, 2))
            if facing != scene_facing:     # only a turned spawn gets the extra
                e["wdi_facing_scene"] = scene_facing
                row["facing_scene"] = scene_facing
            cx, cy = tile_centre(W, H, s["x"], s["y"])
            if (x, y) != (cx, cy):
                e["wdi_nudged_m"] = round(math.hypot(x - cx, y - cy), 3)
                row.update(nudged_from=[round(cx, 3), round(cy, 3)], room_before_m=round(room0, 2))
            e.parent = root
            spawns.append(row)
        for p in self.game["portals"]:
            if not p.get("to") or not p.get("toSpawn"):
                continue
            x, y = tile_centre(W, H, p["x"], p["y"])
            z = self.surface_at(x, y) + 0.02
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

    def spawn_place(self, bvh, x: float, y: float, doors) -> tuple:
        """(x, y, room before, room after): the tile centre, or the most clear point within SPAWN_NUDGE_M of it when
        something drawn stands within SPAWN_ROOM_M (see SPAWN_ROOM_M); never a point inside something drawn, or with
        something drawn between it and the tile centre."""
        z0 = self.surface_at(x, y)
        room0 = clearance(bvh, x, y, z0)
        if room0 >= SPAWN_ROOM_M:
            return x, y, room0, room0
        door0 = min((math.hypot(x - dx, y - dy) for dx, dy in doors), default=math.inf)
        in0 = inside_drawn(bvh, x, y, z0)
        steps = np.linspace(-SPAWN_NUDGE_M, SPAWN_NUDGE_M, 7)
        best = (room0, 0.0, x, y)
        for ox in steps:
            for oy in steps:
                if ox == 0.0 and oy == 0.0:
                    continue
                px, py = x + float(ox), y + float(oy)
                z = self.surface_at(px, py)
                if abs(z - z0) > SPAWN_STEP_M:
                    continue
                if (inside_drawn(bvh, px, py, z) and not in0) or not in_sight(bvh, (x, y, z0), (px, py, z)):
                    continue
                door = min((math.hypot(px - dx, py - dy) for dx, dy in doors), default=math.inf)
                if door < min(SPAWN_PORTAL_M, door0):
                    continue
                if door0 <= SPAWN_PROMPT_M and door > SPAWN_PROMPT_M:   # the door's prompt kept (SPAWN_PROMPT_M)
                    continue
                room = clearance(bvh, px, py, z)
                off = math.hypot(ox, oy)
                if room > best[0] + 1e-6 or (abs(room - best[0]) <= 1e-6 and off < best[1]):
                    best = (room, off, px, py)
        if best[0] < room0 + 0.25:     # no real gain: the tile centre stays
            return x, y, room0, room0
        return best[2], best[3], room0, best[0]

    # ------------------------------------------------------------ the hierarchy and the file
    def hierarchy(self):
        sc = self.sc
        root = self.root
        keep = set(self.objs) | set(self.lights) | {root, self.coll} | set(root.children)
        hull = bpy.data.objects.get("HM_CaveHull") if self.cave and self.scene_id in HULL_DRAWN else None
        if hull is not None and hull.type == "MESH":   # the ink round the shell (HULL_DRAWN)
            hull.data = hull.data.copy()
            hull.modifiers.clear()
            hull.data.materials.clear()
            hull.data.materials.append(ink_material())
            hull.hide_render = False
            hull.visible_camera = True
            if sc.collection not in hull.users_collection:
                sc.collection.objects.link(hull)
            keep.add(hull)
            self.rep["hull_drawn"] = dict(name=hull.name, triangles=tris_of(hull.data))
        else:
            hull = None
        for o in self.objs + self.lights + ([hull] if hull else []):   # loose from parents not kept, where they stand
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
        for o in self.lights + ([hull] if hull else []):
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
                mi = np.empty(len(o.data.polygons), np.int64)
                o.data.polygons.foreach_get("material_index", mi)
                log(f"shell {o.name}: colour attributes {[a.name for a in o.data.color_attributes]}, "
                    f"materials {[m.name for m in o.data.materials]}, faces a material {np.bincount(mi).tolist()}")
        bpy.ops.export_scene.gltf(
            filepath=out, export_format="GLB", use_active_scene=True, use_renderable=True,
            export_apply=False, export_gpu_instances=True, export_extras=True, export_yup=True,
            export_image_format="WEBP", export_image_quality=80, export_lights=True,
            export_import_convert_lighting_mode="COMPAT", export_animations=False, export_cameras=False,
            export_vertex_color="MATERIAL", export_all_vertex_colors=False,
            export_active_vertex_color_when_no_material=False, export_tangents=False,
            export_attributes=True, **DRACO)   # the shell's `_tint` (SHELL_TILE): only names starting with "_"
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
    p.add_argument("--shell-px", type=int, default=None,
                   help="the forests' ground map (default 2048); not used in a cave place, whose shell maps are "
                        "sized by area (SHELL_PX_MAX at most, SHELL_MB in all)")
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
