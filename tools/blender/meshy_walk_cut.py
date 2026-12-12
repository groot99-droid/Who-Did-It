"""The HollowMere village cut into section files: one GLB per section of `walk_areas/village_cut.json`, split at write
time from the export-ready blend (a --keep-blend run's `hollowmere_walk_export.blend`), whole objects, nothing
clipped, every section in village coordinates. docs/walk-areas.md is the contract the files obey.

    bash bl.sh -b --factory-startup -P tools/blender/meshy_walk_export.py -- \
        --base-blend tools/blender/build/hollowmere_walk_export.blend --gates tools/blender/meshy_gates/undermere_gates.json \
        --cut tools/blender/walk_areas/village_cut.json [--cut-out tools/blender/build/village_cut] [--cut-sections id,...]

For each section the blend is opened afresh (nothing is ever saved into it), the cave gates are added as in the
single gated file (`--gates`), and then:

  1. the objects: walk_cut.plan_section's tiers (own objects whole, the near band, the gate rules, the ring, the ground
     to ground_m, the cliffs, the landmarks as stand-ins, the trees beyond the ring as cards);
  2. the new barriers (drystone walls, the railway fences, the boulders at the end of the line) and the seven seam
     devices (four Frostbound gates, the box-built gates, the level crossing's decking, the stile), the section's own
     and, without collision, every other file's within its ring (new_pieces);
  3. the collision: today's HM_Collision cropped to the polygon grown by 1.5 m, a tall plane on every edge of the
     polygon (the seam walls are part of it), a second plane 0.28 m inside every drystone wall, a box over every fence
     and boulder line on the section's side, the level crossing's decking;
  4. the seam nodes (Portal_seam_*, Spawn_overworld_seam_*) by walk_cut.seam_nodes, the section's own spawns, portals
     and cave mouths, its lights (at most 24, nearest first);
  5. `Area_village_<key>` with the contract's extras and `HM_Collision_village_<key>`, written as
     `walk-village_<key>.glb` with the single file's export settings;
  6. the file is imported again and its collision triangles (decoded from Draco) written beside it as
     `<file>.collision.f32`, so that the checkers (walk_index.py, check_areas.mjs with --decoded-collision) run the
     seam-wall and closed-edge rules on the real file.

Without --cut the exporter runs as before: the single file is written byte for byte as it was.
"""

from __future__ import annotations

import json
import math
import os
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import walk_cut as wc  # noqa: E402

SMALL_PIECE_M = 5.0      # a closed collision piece this small across (a trunk shell, a rock, a crate) ...
EDGE_CLEAR_M = 1.0       # ... is left out when it stands this close to the section's edge
CROP_M = 1.5             # the collision keeps what lies within this of the polygon (the build list, step 5)
CARD_PX = (256, 512)
FENCE_TOP, ROCK_TOP = 1.25, 1.0   # a box over a fence or a boulder line reaches this far above the ground
DECK_OVER_BED = 0.08
STANDIN_RATIO, STANDIN_MIN = 0.05, 500
SPECIES = ("pine_tall", "pine_short", "dead_tree")
# fix 13 (look sweep 2026-12-03). The walker's points of a section (walker_points): its spawns (district, door, gate
# arrivals) and its own seam arrivals and portals. A tree of the near tier whose trunk stands within the exporter's
# TREE_CLOSE_M of one takes the exporter's `@walk_close` copy; a section over its triangle target (`tris_target` of the
# section or the cut, else TRIS_TARGET: docs/walk-areas.md section 9) trades the far trees for that: the near trees
# farthest from every walker's point (beyond TREE_KEEP_M) take the far mesh, then the far trees beyond CARD_KEEP_M
# take the card, farthest first, until it is under the target or none is left
TRIS_TARGET = 2_000_000
TREE_KEEP_M, CARD_KEEP_M = 20.0, 40.0
# ... a seam arrival's first view (the exporter's spawn_view for the seams): kept when the eye's view along its facing
# and SEAM_VIEW_SPREAD either side runs SEAM_VIEW_M clear of the trunks in the file (TRUNK_R about their axes), else
# turned by SEAM_TURN_STEP up to SEAM_TURN_MAX (docs/walk-areas.md section 6: the arrival faces the direction of travel
# within 15 degrees). fix 13b (review 2026-12-03): no tree is ever left out at an arrival (the neighbour's ring still
# draws it: a seam look mismatch); a trunk still in the way after the clearest turn within SEAM_TURN_MAX is logged
SEAM_VIEW_M, SEAM_VIEW_SPREAD = 2.0, 25.0
# fix 14 (look sweep round 3, 2026-12-04: the pines' canopies grey triangle shards at 5-40 m, everywhere). A pine of
# the near tier takes, by its distance d to the nearest walker's point of the section: d <= the exporter's TREE_CLOSE_M,
# the exporter's close copy (now the pine's whole master on its own Meshy map, meshy_walk_export.TREE_CLOSE_FULL);
# TREE_CLOSE_M < d <= IMPOSTOR_M, the impostor; beyond, the near mesh as before. The impostor (impostor_mesh) is
# IMPOSTOR_VIEWS vertical cards through the trunk's axis, each showing the master as seen square to it (an orthographic
# Workbench render of the close mesh's own map, flat, IMPOSTOR_PPM pixels a metre, the colour bled out under the
# cut-out so the mip levels keep no dark fringe), both faces one-sided with normals tilted up and out of the axis
# (three.js turns a double-sided face's normal on its back); cut at the alpha (MASK). The far cards beyond the ring and
# the budget's trade (trade_far_trees) take the same impostor
IMPOSTOR_M = 40.0
IMPOSTOR_VIEWS = 4
IMPOSTOR_PPM = 36.0
IMPOSTOR_MAX_PX = 1024
IMPOSTOR_SPECIES = ("pine_tall", "pine_short")
# fix 14b (review of round 3): the card's own facing in the normal made the impostors view-dependent (front-lit
# 12-16 % brighter than the live pines, back-lit 15-18 % darker) and drew a hard vertical edge where two crossed cards
# of unlike facing meet; the facing is now small, the up lower, and the atlas's colour scaled by IMPOSTOR_SHADE (the
# master's needles shade one another, the flat render does not) to the master's on-screen luminance
IMPOSTOR_NORMAL = (0.70, 0.10, 0.20)   # (out of the axis, the card's own facing, up) before normalising
IMPOSTOR_SHADE = 0.90                  # the atlas's colour times this (the alpha kept)
IMPOSTOR_BLEED = 3                     # rounds of colour bled under the transparent texels ...
IMPOSTOR_FILL = 0.5                    # ... the rest this share of the opaque texels' mean (a coarse mip's fringe dark)
CLOSE_KEEP_M = 8.0                     # over the triangle target, close pines farther than this take the impostor
SEAM_TURN_MAX, SEAM_TURN_STEP = 12.0, 4.0
TRUNK_R = 0.45
# fix 15 (look sweep round 4, 2026-12-05: arrivals facing rock, banks, trunks and walls point-blank: the square's
# south side, the manor's front door, the tavern's alley, the platform, the West Woods' banks and trunks). Every spawn
# of a section is measured on the written section's own meshes and collision (arrival_views): its walkable run along
# the facing (walk_run: the eye's way over the ground in ARRIVAL_STEP_M steps, ended by a climb of more than
# ARRIVAL_CLIMB_M in a step, by a drawn surface at ARRIVAL_HEIGHTS over the ground or by the collision at 1 m), the
# least of the facing and ARRIVAL_SPREAD either side. Under ARRIVAL_RUN_M the spawn turns (and, where its kind lets
# it, moves) to the smallest change that gives that much: a seam arrival only turns, at most SEAM_TURN_MAX (the
# contract's 15 degrees, docs/walk-areas.md section 6: its place is the contract's); a district spawn turns up to
# DISTRICT_TURN_MAX (its wdi_sees words stay true) and moves up to MOVE_MAX_M; a door spawn (Spawn_overworld_<id> with
# its own Portal_ov.<id>) turns up to DOOR_TURN_MAX (never back into its door) and moves only within DOOR_REACH_M of
# its door portal (or its first distance, where that is more); the scene's other spawns (the square's ten, the drops)
# turn freely and move up to MOVE_MAX_M; a cave mouth's arrival is measured only (the gates' own placement: a turn of
# 15 degrees, and a move of 1.5 m, each brought the Swallow gate's pillar and lantern into the frame, round-4 sweep).
# A moved spawn stands where the capsule can (spawn_stands) and PORTAL_KEEP_M from every portal of the file
ARRIVAL_RUN_M = 6.0
ARRIVAL_FAR_M = 12.0
ARRIVAL_STEP_M = 0.25
ARRIVAL_CLIMB_M = 0.3
ARRIVAL_HEIGHTS = (0.5, 1.6)
ARRIVAL_SPREAD = (-10.0, 0.0, 10.0)
# ... and, for every kind but the seams (whose place and facing the contract fixes), the frame's sides: the runs at
# ARRIVAL_SIDE either side reach ARRIVAL_SIDE_M (a wall or a trunk filling half the frame within 5 m, beside a clear
# middle, read as point-blank in the round-4 frames: the barn's door turned along its wall, the square's south side)
ARRIVAL_SIDE = (-30.0, -20.0, 20.0, 30.0)
ARRIVAL_SIDE_M = 5.0
DISTRICT_TURN_MAX, DOOR_TURN_MAX, SCENE_TURN_MAX, MOUTH_TURN_MAX = 60.0, 90.0, 180.0, 0.0
TURN_STEP = 15.0
MOVE_MAX_M = 1.5
DOOR_REACH_M = 1.9
PORTAL_KEEP_M = 1.2
VIEW_REACH_M = ARRIVAL_FAR_M + 4.0
CAPSULE_R, STEP_H, BODY_H, VIS_CLEAR_M = 0.3, 0.35, 1.75, 0.45
# ... and a seam whose arrivals still look into trees (the Mass path's, in the woods on both sides) carries
# `clear_m` in the cut: every tree whose mesh the arrivals' walkable runs (both sides, the facing and ARRIVAL_SPREAD)
# meet within that many metres is left out of every section (clear_seam_trees: the same list in every file, so the
# look across the seam stays equal), and its trunk shell leaves the collision (CLEAR_SHELL_M round its trunk)
CLEAR_SHELL_M = 1.2
# fix 15b (look sweep round 4: the drystone walls' hedge tops read as triangle shards; the Meshy master's own hedge is
# thin shard faces, the same on every LOD): the hedge on every drystone wall mesh (local z over HEDGE_Z0) shades as one
# mass: its corner normals turned toward the hedge's volume normal (HEDGE_UP up, the rest out from the wall's middle
# plane), fully over HEDGE_Z0 + HEDGE_BAND (soften_hedge); no triangle is added or moved
HEDGE_MESHES = ("drystone_wall@walk", "drystone_wall@walk_mid")
HEDGE_Z0, HEDGE_BAND, HEDGE_UP = 0.95, 0.15, 0.75


def log(*a):
    print("[walk_cut %6.1fs]" % (time.time() - T0), *a, flush=True)


T0 = time.time()


# ------------------------------------------------------------------------------------------------ small helpers

def world_box(o):
    M = o.matrix_world
    c = np.array([tuple(M @ Vector(b)) for b in o.bound_box])
    return c.min(0), c.max(0)


def tris_of(me) -> int:
    return sum(len(p.vertices) - 2 for p in me.polygons)


def under(root):
    return [root] + list(root.children_recursive)


def reparent(o, parent):
    mw = o.matrix_world.copy()
    o.parent = parent
    o.matrix_world = mw


def mesh_bvh(objs):
    verts, polys, n = [], [], 0
    for o in objs:
        me = o.data
        M = o.matrix_world
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        co = co @ np.array(M.to_3x3()).T + np.array(M.translation)
        verts.append(co)
        polys.extend([n + i for i in p.vertices] for p in me.polygons)
        n += len(co)
    if not verts:
        return None
    return BVHTree.FromPolygons(np.concatenate(verts).tolist(), polys)


def ground_at(bvh, x, y, top=80.0, default=0.0):
    h = bvh.ray_cast(Vector((x, y, top)), Vector((0, 0, -1)), top + 60.0)
    return float(h[0].z) if h[0] is not None else default


def local_dims(me):
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    return co.min(0), co.max(0)


def rep_uv(me):
    """A UV point on the model's largest face: the box-built pieces take their colour from there (no new colour)."""
    best, area = None, -1.0
    uv = me.uv_layers.active
    for p in me.polygons:
        if p.area > area:
            area, best = p.area, p
    if uv is None or best is None:
        return (0.5, 0.5)
    pts = np.array([uv.data[li].uv[:] for li in best.loop_indices])
    return tuple(pts.mean(0))


def box_mesh(name, boxes, mat, uv, metres=None):
    """One mesh of boxes: each (centre xyz, size along (u, v, z), yaw degrees of u), in world coordinates, all UVs in a
    small patch round `uv` of the material's own image; fix 13 (the gates, posts, stile and decking flat untextured
    slabs at the seams): with `metres` (a tiled material's repeat), each face's UVs are its own metres along the box's
    axes (the long axis along u on the sides and the top) over that repeat (box_uv)."""
    bm = bmesh.new()
    lay = bm.loops.layers.uv.new("UVMap")
    for (cx, cy, cz), (su, sv, sz), yaw in boxes:
        a = math.radians(yaw)
        u, v = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        vs = []
        for du in (-0.5, 0.5):
            for dv in (-0.5, 0.5):
                for dz in (-0.5, 0.5):
                    vs.append(bm.verts.new((cx + u[0] * su * du + v[0] * sv * dv, cy + u[1] * su * du + v[1] * sv * dv,
                                            cz + sz * dz)))
        for fi, f in enumerate(((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5))):
            face = bm.faces.new([vs[i] for i in f])
            for k, lp in enumerate(face.loops):
                if metres:
                    lp[lay].uv = box_uv(tuple(lp.vert.co), u, v, fi, metres)
                else:
                    lp[lay].uv = (uv[0] + 0.004 * (k in (1, 2)), uv[1] + 0.004 * (k in (2, 3)))
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    return me


def box_uv(p, u, v, face_index, metres):
    """fix 13: a box corner's tiled UV: its world position along the box's axes (a = along u, b = along v, c = up), in
    repeats of `metres`; the faces in box_mesh's order: 0, 1 the ends across u (b, c), 2, 3 the sides across v (a, c),
    4, 5 the bottom and the top (a, b)."""
    a = p[0] * u[0] + p[1] * u[1]
    b = p[0] * v[0] + p[1] * v[1]
    c = p[2]
    s, t = ((b, c), (b, c), (a, c), (a, c), (a, b), (a, b))[face_index]
    return (s / metres, t / metres)


def walker_points(cut: dict, sid: str, spawn_xy=()) -> list:
    """fix 13: where the walker stands in section `sid`: the given spawn points (x, y) and the section's own seam
    arrivals and portals (walk_cut.seam_nodes), [(x, y)]."""
    pts = [(float(x), float(y)) for x, y in spawn_xy]
    for seam_id, sides in wc.all_seam_nodes(cut).items():
        for side in ("a", "b"):
            if sides[side]["section"] != sid:
                continue
            pts += [(float(q["xy"][0]), float(q["xy"][1])) for q in sides[side]["arrivals"] + sides[side]["portals"]]
    return pts


def ray_circles(x: float, y: float, deg: float, circles, far: float = 50.0):
    """fix 13: the first of the circles (name, cx, cy, r) a 2D ray from (x, y) along `deg` (counter-clockwise from
    east) meets: (distance, name), or (far, None)."""
    dx, dy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    best = (far, None)
    for name, cx, cy, r in circles:
        ox, oy = x - cx, y - cy
        b = ox * dx + oy * dy
        c = ox * ox + oy * oy - r * r
        if c <= 0.0:
            return (0.0, name)             # standing inside its reach
        disc = b * b - c
        if disc < 0.0 or b > 0.0:
            continue
        t = -b - math.sqrt(disc)
        if 0.0 <= t < best[0]:
            best = (t, name)
    return best


def seam_view(x: float, y: float, facing: float, circles) -> tuple:
    """fix 13: (facing, clear run, blocking trunk or None) for a seam arrival: its facing kept when the view along it
    and SEAM_VIEW_SPREAD either side runs SEAM_VIEW_M clear of the trunks, else the first of the turns by SEAM_TURN_STEP
    up to SEAM_TURN_MAX that does, else the clearest turn and the trunk nearest on its view."""
    turns = [0.0]
    k = SEAM_TURN_STEP
    while k <= SEAM_TURN_MAX + 1e-9:
        turns += [k, -k]
        k += SEAM_TURN_STEP
    runs = []
    for t in turns:
        hits = [ray_circles(x, y, facing + t + d, circles) for d in (-SEAM_VIEW_SPREAD, 0.0, SEAM_VIEW_SPREAD)]
        run, who = min(hits)
        if run >= SEAM_VIEW_M:
            return facing + t, run, None
        runs.append((run, t, who))
    run, t, who = max(runs, key=lambda q: q[0])
    return facing + t, run, who


def walk_run(vis, coll, x: float, y: float, z: float, deg: float, far: float = ARRIVAL_FAR_M) -> tuple:
    """fix 15: (metres, what) the walker can see and walk ahead from (x, y) standing at z along `deg` (counter-
    clockwise from east): steps of ARRIVAL_STEP_M over the collision's ground (a ray down from 2.2 m over the last
    ground), ended by a climb of more than ARRIVAL_CLIMB_M in a step (a bank, a rock, a wall's top), by no ground (the
    water, the edge), or by a drawn surface (`vis`) met by the segment from the last step to this one at
    ARRIVAL_HEIGHTS over the ground, or by the collision met at 1 m (a wall, a shell, the section's edge)."""
    dx, dy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    g, px, py, s = z, x, y, 0.0
    down = Vector((0.0, 0.0, -1.0))
    while s < far - 1e-9:
        s += ARRIVAL_STEP_M
        qx, qy = x + dx * s, y + dy * s
        h = coll.ray_cast(Vector((qx, qy, g + 2.2)), down, 6.0)
        if h[0] is None:
            return s - ARRIVAL_STEP_M, "no ground"
        ng = h[0].z
        if ng - g > ARRIVAL_CLIMB_M:
            return s - ARRIVAL_STEP_M, "climb"
        for bvh, heights in ((vis, ARRIVAL_HEIGHTS), (coll, (1.0,))):
            if bvh is None:
                continue
            for hh in heights:
                a = Vector((px, py, g + hh))
                d = Vector((qx, qy, ng + hh)) - a
                L = d.length
                hit = bvh.ray_cast(a, d / L, L)
                if hit[0] is not None:
                    return s - ARRIVAL_STEP_M + hit[3] * ARRIVAL_STEP_M / L, ("surface" if bvh is vis else "collision")
        g, px, py = ng, qx, qy
    return far, None


def view_run(vis, coll, x: float, y: float, z: float, deg: float, sides: bool = False) -> float:  # noqa: D401
    """fix 15: the least walkable run of the facing and ARRIVAL_SPREAD either side; with `sides`, a run that also needs
    ARRIVAL_SIDE_M at ARRIVAL_SIDE (else it counts as the shortest side run, so it never passes ARRIVAL_RUN_M)."""
    r = min(walk_run(vis, coll, x, y, z, deg + d, ARRIVAL_FAR_M)[0] for d in ARRIVAL_SPREAD)
    if sides and r >= ARRIVAL_RUN_M:
        side = min(walk_run(vis, coll, x, y, z, deg + d, ARRIVAL_SIDE_M)[0] for d in ARRIVAL_SIDE)
        if side < ARRIVAL_SIDE_M - 1e-6:
            return min(r, ARRIVAL_RUN_M - 0.01 - (ARRIVAL_SIDE_M - side))
    return r


def turn_list(limit: float, step: float) -> list:
    """fix 15: 0, then +-step, +-2 step ... up to +-limit (180 once)."""
    out, k = [0.0], step
    while k <= limit + 1e-9:
        out += [k] if abs(k - 180.0) < 1e-9 else [k, -k]
        k += step
    return out


def spawn_stands(coll, vis, x: float, y: float, z_ref: float):
    """fix 15: the floor z where the viewer's capsule can stand at (x, y) within a step of z_ref, else None: a floor no
    steeper than 45 degrees under a ray from 0.6 m over z_ref, not inside a shell (6 of 8 level rays at 1 m meet one
    from inside), at most 2 of 8 level rays at 1 m meet the collision within 1 m (the contract check's clearance), room
    for the body, no collision within the capsule's radius at three heights, and no drawn surface within VIS_CLEAR_M of
    the body (the exporter's spawn_clear)."""
    hit = coll.ray_cast(Vector((x, y, z_ref + 0.6)), Vector((0.0, 0.0, -1.0)), 3.0)
    if hit[0] is None or hit[1].z < 0.7 or abs(hit[0].z - z_ref) > STEP_H:
        return None
    z = hit[0].z
    inside = near = 0
    for k in range(8):
        a = k * math.pi / 4
        d = Vector((math.cos(a), math.sin(a), 0.0))
        h = coll.ray_cast(Vector((x, y, z + 1.0)), d, 40.0)
        if h[0] is not None and h[1].dot(d) > 0.0:
            inside += 1
        if h[0] is not None and h[3] <= 1.0:
            near += 1
    if inside >= 6 or near > 2:
        return None
    if coll.ray_cast(Vector((x, y, z + 0.05)), Vector((0.0, 0.0, 1.0)), BODY_H)[0] is not None:
        return None
    for hz in (STEP_H + 0.05, 0.9, 1.5):
        for k in range(16):
            a = k * math.pi / 8
            if coll.ray_cast(Vector((x, y, z + hz)), Vector((math.cos(a), math.sin(a), 0.0)), CAPSULE_R)[0] is not None:
                return None
    if vis is not None:
        for hz in (0.6, 1.0, 1.6):
            if vis.find_nearest(Vector((x, y, z + hz)), VIS_CLEAR_M)[0] is not None:
                return None
    return z


def spawn_kind(o, portal_names) -> str:
    """fix 15: seam, mouth, door, scene or district."""
    n = o.name
    if o.get("wdi_seam"):
        return "seam"
    if n.startswith("Spawn_overworld_mouth_"):
        return "mouth"
    if n.startswith("Spawn_overworld_"):
        return "door" if "Portal_ov." + n[len("Spawn_overworld_"):] in portal_names else "scene"
    return "district"


_view_run = view_run


def best_view(vis, coll, x, y, z, base, kind, door_xy=None, door_reach=None, portals=(), poly=None):
    """fix 15: (x, y, z, facing, run, moved_m, turned_deg) for one spawn: the facing kept when its run reaches
    ARRIVAL_RUN_M; else the smallest turn of its kind that does, at its place; else (kinds that may move) the nearest
    standing place within reach with the smallest turn that does; else the longest run found, when it beats the first
    by half a metre."""
    limit = {"seam": SEAM_TURN_MAX, "district": DISTRICT_TURN_MAX, "door": DOOR_TURN_MAX, "scene": SCENE_TURN_MAX,
             "mouth": MOUTH_TURN_MAX}[kind]
    step = SEAM_TURN_STEP if kind == "seam" else TURN_STEP
    turns = turn_list(limit, step)
    sd = kind != "seam"

    def view_run(vis_, coll_, x_, y_, z_, deg_):
        return _view_run(vis_, coll_, x_, y_, z_, deg_, sd)
    run0 = view_run(vis, coll, x, y, z, base)
    best = (run0, 0.0, 0.0, x, y, z)
    if run0 >= ARRIVAL_RUN_M or kind == "mouth":
        return x, y, z, base, run0, 0.0, 0.0
    for t in turns[1:]:
        r = view_run(vis, coll, x, y, z, base + t)
        if r >= ARRIVAL_RUN_M:
            return x, y, z, base + t, r, 0.0, t
        if r > best[0]:
            best = (r, t, 0.0, x, y, z)
    if kind != "seam":
        for rad in (0.5, 1.0, 1.5):
            if rad > MOVE_MAX_M + 1e-9:
                break
            found = None
            for k in range(12):
                a = k * math.pi / 6
                xx, yy = x + rad * math.cos(a), y + rad * math.sin(a)
                if poly is not None and not wc.poly_contains(poly, xx, yy):
                    continue
                if door_xy is not None and math.hypot(xx - door_xy[0], yy - door_xy[1]) > door_reach + 1e-9:
                    continue
                if min((math.hypot(xx - px, yy - py) for px, py in portals), default=1e9) < PORTAL_KEEP_M:
                    continue
                zz = spawn_stands(coll, vis, xx, yy, z)
                if zz is None:
                    continue
                for t in turns:
                    r = view_run(vis, coll, xx, yy, zz, base + t)
                    if r >= ARRIVAL_RUN_M and (found is None or abs(t) < abs(found[1])):
                        found = (r, t, rad, xx, yy, zz)
                        break
                    if r > best[0]:
                        best = (r, t, rad, xx, yy, zz)
            if found is not None:
                r, t, rad, xx, yy, zz = found
                return xx, yy, zz, base + t, r, rad, t
    r, t, rad, xx, yy, zz = best
    if r >= run0 + 0.5:
        return xx, yy, zz, base + t, r, rad, t
    return x, y, z, base, run0, 0.0, 0.0


def arrival_views(X, root, sid, poly, cbvh) -> dict:
    """fix 15: every spawn of the section turned (and moved, by its kind) to a walkable run of ARRIVAL_RUN_M
    (best_view), measured on this file's own drawn meshes (within VIEW_REACH_M of its spawns) and collision."""
    t0 = time.time()
    bpy.context.view_layer.update()       # the seam nodes were just made: their world matrices
    spawns = [o for o in under(root) if o.type == "EMPTY" and o.name.startswith("Spawn_")]
    portals = {o.name: tuple(o.matrix_world.translation)[:2] for o in under(root)
               if o.type == "EMPTY" and o.name.startswith("Portal_")}
    pts = [tuple(o.matrix_world.translation)[:2] for o in spawns]
    objs = []
    for o in under(root):
        if o.type != "MESH" or o.name.startswith("HM_Collision"):
            continue
        lo, hi = world_box(o)
        if min((wc.rect_point_dist(lo[:2], hi[:2], x, y) for x, y in pts), default=1e9) <= VIEW_REACH_M:
            objs.append(o)
    vis = mesh_bvh(objs)
    rows = {}
    for o in spawns:
        kind = spawn_kind(o, portals)
        t = o.matrix_world.translation
        x, y = t.x, t.y
        zh = cbvh.ray_cast(Vector((x, y, t.z + 0.6)), Vector((0.0, 0.0, -1.0)), 3.0)
        z = zh[0].z if zh[0] is not None else t.z - 0.05
        face0 = float(o.get("wdi_facing_deg", math.degrees(o.matrix_world.to_euler().z) + 90.0))
        base = face0
        if kind == "seam" and o.get("wdi_facing_seam") is not None:
            base = float(o["wdi_facing_seam"])      # fix 13's turn undone: this pass decides from the travel facing
        door_xy = door_reach = None
        if kind == "door":
            door_xy = portals["Portal_ov." + o.name[len("Spawn_overworld_"):]]
            door_reach = max(DOOR_REACH_M, math.hypot(x - door_xy[0], y - door_xy[1]))
        others = [p for n, p in portals.items()]
        nx, ny, nz, face, run, moved, turned = best_view(vis, cbvh, x, y, z, base, kind, door_xy, door_reach,
                                                         others, poly)
        run_first = view_run(vis, cbvh, x, y, z, face0, kind != "seam")
        rec = dict(kind=kind, run_m=round(run, 2), first_run_m=round(run_first, 2), turned_deg=round(turned, 1),
                   moved_m=round(moved, 2))
        changed = moved > 0.0 or abs(face - face0) > 1e-6
        if changed:
            o["wdi_facing_cut_from"] = round(((face0 + 180.0) % 360.0) - 180.0, 3)
            if kind == "seam":
                o["wdi_facing_seam"] = round(((base + 180.0) % 360.0) - 180.0, 3)
            loc = o.matrix_world.translation.copy()
            if moved > 0.0:
                o["wdi_moved_cut_m"] = round(moved, 2)
                loc = Vector((nx, ny, nz + 0.05))
            o["wdi_facing_deg"] = round(((face + 180.0) % 360.0) - 180.0, 3)
            o.rotation_mode = "XYZ"
            o.matrix_world = Matrix.Translation(loc) @ Matrix.Rotation(math.radians(face - 90.0), 4, "Z")
            if door_xy is not None:
                rec["door_m"] = round(math.hypot(nx - door_xy[0], ny - door_xy[1]), 2)
            log("arrival view", o.name, kind, "run %.2f -> %.2f m" % (run_first, run), "turned %.0f deg" % turned,
                "moved %.2f m" % moved)
        rows[o.name] = rec
    short = sorted(n for n, r in rows.items() if r["run_m"] < ARRIVAL_RUN_M)
    return dict(spawns=rows, under_run=short, view_objects=len(objs), seconds=round(time.time() - t0, 1))


def seam_arrival_points(cut: dict, seam: dict) -> list:
    """fix 15: both sides' arrivals of one seam: [(x, y, facing_deg)]."""
    sides = wc.seam_nodes(seam, wc.sections_by_id(cut), cut.get("scene", "overworld"))
    return [(q["xy"][0], q["xy"][1], q["facing_deg"]) for s in ("a", "b") for q in sides[s]["arrivals"]]


def clear_seam_trees(E, X, cut, root, coll) -> dict:
    """fix 15: the trees in the way of the arrivals of every seam that carries `clear_m`: each arrival's walkable run
    (walk_run over the full collision's ground, against the trees' own meshes only) at its facing and ARRIVAL_SPREAD
    either side, the first tree met within clear_m taken out and the runs measured again, until none is met. The
    objects are removed from the blend (the same in every section's run); returns {"trees": [...], "trunks": [(x,
    y)]} for the collision (CLEAR_SHELL_M) and the report."""
    out = dict(trees=[], trunks=[])
    seams = [m for m in cut["seams"] if float(m.get("clear_m", 0.0)) > 0.0]
    if not seams:
        return out
    cbvh = mesh_bvh([coll])
    trees = [o for o in under(root) if o.type == "MESH" and X.cat.get(o.name) in wc.TREE_CATS]
    for seam in seams:
        reach = float(seam["clear_m"])
        c, _n, _t = wc.seam_frame(seam)
        near = [o for o in trees if o.name in bpy.data.objects
                and wc.rect_point_dist(world_box(o)[0][:2], world_box(o)[1][:2], *c) <= reach + 6.0]
        gone = set()
        for _round in range(12):
            live = [o for o in near if o.name not in gone]
            if not live:
                break
            owners = []
            for o in live:
                owners += [o.name] * len(o.data.polygons)
            tb = mesh_bvh(live)
            hit_any = None
            for ax, ay, face in seam_arrival_points(cut, seam):
                zh = cbvh.ray_cast(Vector((ax, ay, 80.0)), Vector((0.0, 0.0, -1.0)), 200.0)
                if zh[0] is None:
                    continue
                for d in ARRIVAL_SPREAD:
                    hit = first_tree(tb, cbvh, ax, ay, zh[0].z, face + d, reach)
                    if hit is not None:
                        hit_any = owners[hit]
                        break
                if hit_any:
                    break
            if hit_any is None:
                break
            gone.add(hit_any)
        for name in sorted(gone):
            o = bpy.data.objects[name]
            tx, ty = trunk_xy(E, o, {})
            out["trees"].append(dict(seam=seam["id"], tree=name, trunk=[round(tx, 2), round(ty, 2)]))
            out["trunks"].append((tx, ty))
            bpy.data.objects.remove(o, do_unlink=True)
        log("seam", seam["id"], "clear_m", reach, ": trees left out", sorted(gone))
    return out


def first_tree(tb, cbvh, x, y, z, deg, far):
    """fix 15: the polygon index of the first tree surface the walkable run from (x, y, z) along deg meets within
    `far` (segments at ARRIVAL_HEIGHTS over the collision's ground), else None."""
    dx, dy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    g, px, py, s = z, x, y, 0.0
    while s < far - 1e-9:
        s += ARRIVAL_STEP_M
        qx, qy = x + dx * s, y + dy * s
        h = cbvh.ray_cast(Vector((qx, qy, g + 2.2)), Vector((0.0, 0.0, -1.0)), 6.0)
        ng = h[0].z if h[0] is not None and h[0].z - g <= ARRIVAL_CLIMB_M else g
        for hh in ARRIVAL_HEIGHTS:
            a = Vector((px, py, g + hh))
            d = Vector((qx, qy, ng + hh)) - a
            L = d.length
            hit = tb.ray_cast(a, d / L, L)
            if hit[0] is not None:
                return hit[2]
        g, px, py = ng, qx, qy
    return None


def soften_hedge(me, z0: float = HEDGE_Z0, band: float = HEDGE_BAND, up: float = HEDGE_UP) -> dict:
    """fix 15b: the hedge on a drystone wall mesh (local z over z0; the wall's long axis x or y) shades as one mass:
    each corner normal blended toward the hedge's volume normal (`up` up, the rest out from the wall's middle plane),
    fully over z0 + band. Custom normals only: no vertex moves, no triangle is added."""
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0)
    ax = 1 if (hi[0] - lo[0]) >= (hi[1] - lo[1]) else 0     # the axis across the wall
    mid, half = (lo[ax] + hi[ax]) / 2.0, max(1e-3, (hi[ax] - lo[ax]) / 2.0)
    ln = np.empty(len(me.loops) * 3)
    me.corner_normals.foreach_get("vector", ln)
    ln = ln.reshape(-1, 3)
    lv = np.empty(len(me.loops), np.int64)
    me.loops.foreach_get("vertex_index", lv)
    p = co[lv]
    w = np.clip((p[:, 2] - z0) / band, 0.0, 1.0)[:, None]
    vol = np.zeros_like(p)
    vol[:, ax] = np.clip((p[:, ax] - mid) / half, -1.0, 1.0) * (1.0 - up)
    vol[:, 2] = up
    vol /= np.linalg.norm(vol, axis=1, keepdims=True)
    new = ln * (1.0 - w) + vol * w
    new /= np.maximum(np.linalg.norm(new, axis=1, keepdims=True), 1e-9)
    me.normals_split_custom_set(new.tolist())
    me["wdi_hedge_soft"] = True
    return dict(mesh=me.name, loops=len(lv), hedge_loops=int((w[:, 0] > 0).sum()))


def demote_order(trees, pts, keep_m: float) -> list:
    """fix 13: the trees (name, x, y) farther than keep_m from every walker's point, farthest first: [(metres, name)]."""
    out = []
    for name, x, y in trees:
        d = min((math.hypot(x - a, y - b) for a, b in pts), default=1e9)
        if d > keep_m:
            out.append((d, name))
    return sorted(out, reverse=True)


def tree_kind(d: float, close_m: float, imp_m: float = IMPOSTOR_M) -> str:
    """fix 14: a near pine's mesh by its distance `d` to the section's nearest walker's point: close, impostor, near."""
    if d <= close_m:
        return "close"
    if d <= imp_m:
        return "impostor"
    return "near"


def impostor_layout(r_m: float, h_m: float, views: int = IMPOSTOR_VIEWS, ppm: float = IMPOSTOR_PPM,
                    max_px: int = IMPOSTOR_MAX_PX) -> dict:
    """fix 14: the impostor atlas for a tree of crown radius `r_m` (from the trunk's axis) and height `h_m`: each view's
    cell (w, h) in pixels (multiples of 8) and metres, the grid (cols, rows) and the atlas size, never over `max_px` a
    side (the exporter's guard: 1024; the pixels a metre lowered to fit)."""
    cols = int(math.ceil(math.sqrt(views)))
    rows = int(math.ceil(views / cols))
    ppm = min(ppm, (max_px // cols - 8) / (2.0 * r_m * 1.02), (max_px // rows - 8) / (h_m * 1.02))
    cw = int(math.ceil(2.0 * r_m * 1.02 * ppm / 8.0)) * 8
    ch = int(math.ceil(h_m * 1.02 * ppm / 8.0)) * 8
    return dict(cell_px=(cw, ch), cell_m=(cw / ppm, ch / ppm), grid=(cols, rows), atlas_px=(cols * cw, rows * ch))


def impostor_cards(axis, z0: float, lay: dict, views: int = IMPOSTOR_VIEWS) -> list:
    """fix 14: the impostor's cards: for view k, its plane through the axis (x, y) at k x 180 / views degrees, the
    corners (x, y, z) of its front face (seen from +normal, counter-clockwise), their atlas UVs, the plane's normal and
    its along vector. The view's camera looks along -normal; its image's right is along -along (see render_impostors)."""
    cx, cy = axis
    wm, hm = lay["cell_m"]
    cols, rows = lay["grid"]
    out = []
    for k in range(views):
        th = math.radians(k * 180.0 / views)
        a = (math.cos(th), math.sin(th))
        n = (-math.sin(th), math.cos(th))
        col, row = k % cols, k // cols
        u0, u1 = col / cols, (col + 1) / cols
        v0, v1 = row / rows, (row + 1) / rows
        # seen from +n the image's right is -a: the corner at +a is the image's left
        corners = [(cx + a[0] * wm / 2, cy + a[1] * wm / 2, z0), (cx - a[0] * wm / 2, cy - a[1] * wm / 2, z0),
                   (cx - a[0] * wm / 2, cy - a[1] * wm / 2, z0 + hm), (cx + a[0] * wm / 2, cy + a[1] * wm / 2, z0 + hm)]
        uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        out.append(dict(corners=corners, uvs=uvs, normal=n, along=a))
    return out


def impostor_normal(side: float, card_n, along, sign: float, w=IMPOSTOR_NORMAL) -> tuple:
    """fix 14: a corner's normal: out of the axis (`sign` along the card), the face's own facing (`side` x the card's
    normal), up; normalised."""
    x = w[0] * sign * along[0] + w[1] * side * card_n[0]
    y = w[0] * sign * along[1] + w[1] * side * card_n[1]
    z = w[2]
    k = math.sqrt(x * x + y * y + z * z)
    return (x / k, y / k, z / k)


def shifted(arr: np.ndarray, dy: int, dx: int) -> np.ndarray:
    """fix 14b: `arr` moved by (dy, dx) texels with zeros (False) coming in at the edges: np.roll wrapped one side's
    texels onto the other, across the atlas's edges."""
    p = max(abs(dy), abs(dx))
    pad = [(p, p), (p, p)] + [(0, 0)] * (arr.ndim - 2)
    q = np.pad(arr, pad)
    h, w = arr.shape[:2]
    return q[p - dy:p - dy + h, p - dx:p - dx + w]


def bleed(rgba: np.ndarray, rounds: int = IMPOSTOR_BLEED, fill: float = IMPOSTOR_FILL) -> np.ndarray:
    """fix 14: the colour of the opaque texels (alpha over 0.5 / 255) carried out under the transparent ones, `rounds`
    rounds (their 8-neighbours' mean), the rest `fill` x the opaque mean (look sweep: a light bleed showed as pale
    bands and blots where a coarse mip of an edge-on card passes the cut); the alpha kept. fix 14b: nothing comes in
    across the image's edges (padded, not wrapped); render_impostors bleeds each view's cell on its own."""
    a = rgba.copy()
    valid = a[..., 3] > 0.002
    if not valid.any():
        return a
    rgb = np.where(valid[..., None], a[..., :3], 0.0)
    for _ in range(rounds):
        if valid.all():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(valid.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == 0 and dx == 0:
                    continue
                sv = shifted(valid, dy, dx)
                acc += shifted(rgb, dy, dx) * sv[..., None]
                cnt += sv
        grow = (~valid) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][:, None]
        valid = valid | grow
    if not valid.all():
        rgb[~valid] = rgb[a[..., 3] > 0.002].mean(axis=0) * fill
    a[..., :3] = rgb
    return a


# ------------------------------------------------------------------------------------------------ the cards

def card_png(sp, out_dir):
    return os.path.join(out_dir, "cards", sp + ".png")


def render_cards(out_dir) -> dict:
    """One alpha image a tree species, its far mesh seen from the side (Workbench, flat, its own texture), rendered
    once into <out>/cards/ and reused by every section."""
    done = {}
    os.makedirs(os.path.join(out_dir, "cards"), exist_ok=True)
    for sp in SPECIES:
        me = bpy.data.meshes.get(sp + "@walk_far")
        if me is None:
            continue
        path = card_png(sp, out_dir)
        lo, hi = local_dims(me)
        done[sp] = dict(lo=lo.tolist(), hi=hi.tolist())
        if os.path.exists(path):
            continue
        sc = bpy.data.scenes.new("HM_CardScene")
        ob = bpy.data.objects.new("card_src", me)
        sc.collection.objects.link(ob)
        cam = bpy.data.cameras.new("card_cam")
        cam.type = "ORTHO"
        w, h = float(hi[0] - lo[0]), float(hi[2] - lo[2])
        cam.ortho_scale = max(h, 2.0 * max(w, float(hi[1] - lo[1])))
        co = bpy.data.objects.new("card_cam", cam)
        sc.collection.objects.link(co)
        cx, cz = (lo[0] + hi[0]) / 2.0, (lo[2] + hi[2]) / 2.0
        co.location = (cx, float(lo[1]) - 50.0, cz)
        co.rotation_euler = (math.radians(90.0), 0.0, 0.0)
        sc.camera = co
        sc.render.engine = "BLENDER_WORKBENCH"
        sc.display.shading.light = "FLAT"
        sc.display.shading.color_type = "TEXTURE"
        sc.render.film_transparent = True
        sc.render.resolution_x, sc.render.resolution_y = CARD_PX
        sc.render.resolution_percentage = 100
        sc.view_settings.view_transform = "Standard"
        sc.render.image_settings.file_format = "PNG"
        sc.render.image_settings.color_mode = "RGBA"
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True, scene=sc.name)
        bpy.data.objects.remove(ob)
        bpy.data.objects.remove(co)
        bpy.data.cameras.remove(cam)
        bpy.data.scenes.remove(sc)
        log("card", sp, path)
    return done


def card_mesh(E, sp, out_dir, info):
    """Crossed quads (4 triangles) over the far mesh's side view, with the card image cut at its alpha (MASK)."""
    name = "HM_Card_" + sp
    if name in bpy.data.meshes:
        return bpy.data.meshes[name]
    lo, hi = info["lo"], info["hi"]
    h = hi[2] - lo[2]
    s = max(h, 2.0 * max(hi[0] - lo[0], hi[1] - lo[1]))
    cx, cy, cz = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2
    hw, hh = s / 4.0, s / 2.0
    V, F, UV = [], [], []
    for ax in ((1, 0), (0, 1)):
        b = len(V)
        for du, dz in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            V.append((cx + ax[0] * hw * du, cy + ax[1] * hw * du, cz + hh * dz))
            UV.append(((du + 1) / 2, (dz + 1) / 2))
        F.append((b, b + 1, b + 2, b + 3))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V, [], F)
    uvl = me.uv_layers.new(name="UVMap")
    for p in me.polygons:
        for li in p.loop_indices:
            uvl.data[li].uv = UV[me.loops[li].vertex_index]
    img = bpy.data.images.load(card_png(sp, out_dir))
    img.pack()
    img.name = "HM_Card_" + sp
    mat = bpy.data.materials.new("HM_Card_" + sp)
    E.gltf_material(mat, base=img, rough=0.9, alpha_mask=True)
    me.materials.append(mat)
    return me


def impostor_source(sp: str, sunk: bool):
    """fix 14: the mesh the species' impostor is rendered from: the exporter's close copy (the whole master,
    TREE_CLOSE_FULL), else its near mesh; the `_sunk` copies for the sunk variant. None without one."""
    for base in ("%s@walk_close" % sp, "%s@walk_near" % sp):
        me = bpy.data.meshes.get(base + ("_sunk" if sunk else ""))
        if me is not None and me.materials and me.materials[0] is not None:
            return me
    return None


def trunk_axis(E, sp: str, me) -> tuple:
    """fix 14: the bare trunk's axis (x, y) in the mesh's frame: the median of its vertices in the species' bare-trunk
    band (the exporter's TRUNK_BAND), else the middle of its box."""
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    band = getattr(E, "TRUNK_BAND", {}).get(sp)
    if band:
        sel = co[(co[:, 2] > band[0]) & (co[:, 2] < band[1])]
        if len(sel):
            return float(np.median(sel[:, 0])), float(np.median(sel[:, 1]))
    lo, hi = co.min(0), co.max(0)
    return float(lo[0] + hi[0]) / 2.0, float(lo[1] + hi[1]) / 2.0


def impostor_key(tris: int) -> str:
    """fix 14b: the atlas cache's key: the source's triangles and every parameter the atlas depends on (a reused atlas
    from other parameters went unnoticed in round 3)."""
    import hashlib
    sig = repr((tris, IMPOSTOR_VIEWS, IMPOSTOR_PPM, IMPOSTOR_MAX_PX, IMPOSTOR_SHADE, IMPOSTOR_BLEED, IMPOSTOR_FILL,
                "cellbleed-pad-1"))
    return "%d_%s" % (tris, hashlib.sha1(sig.encode()).hexdigest()[:8])


def render_impostors(E, out_dir) -> dict:
    """fix 14: one atlas a species (and its sunk variant), IMPOSTOR_VIEWS orthographic views of impostor_source square
    to impostor_cards' planes (Workbench, flat, its own map, Standard view), the colour bled under the cut-out
    (bleed), written once into <out>/impostors/ (the name carries impostor_key: the source's triangles and the
    parameters) and reused by every section.
    {key: dict(png, axis, z0, layout, source, sunk)}, key the species or `<species>_sunk`."""
    done = {}
    os.makedirs(os.path.join(out_dir, "impostors"), exist_ok=True)
    for sp in IMPOSTOR_SPECIES:
        for sunk in (False, True):
            src = impostor_source(sp, sunk)
            if src is None:
                continue
            key = sp + ("_sunk" if sunk else "")
            axis = trunk_axis(E, sp, src)
            co = np.empty(len(src.vertices) * 3)
            src.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            r = float(np.percentile(np.hypot(co[:, 0] - axis[0], co[:, 1] - axis[1]), 99.7))
            z0, z1 = float(co[:, 2].min()), float(co[:, 2].max())
            lay = impostor_layout(r, z1 - z0)
            cards = impostor_cards(axis, z0, lay)
            png = os.path.join(out_dir, "impostors", "%s_%s.png" % (key, impostor_key(tris_of(src))))
            done[key] = dict(png=png, axis=axis, z0=z0, layout=lay, source=src.name, sunk=sunk, cards=cards)
            if os.path.exists(png):
                continue
            cw, ch = lay["cell_px"]
            wm, hm = lay["cell_m"]
            cols, rows = lay["grid"]
            atlas = np.zeros((rows * ch, cols * cw, 4), np.float32)
            sc = bpy.data.scenes.new("HM_ImpScene")
            ob = bpy.data.objects.new("imp_src", src)
            sc.collection.objects.link(ob)
            cam = bpy.data.cameras.new("imp_cam")
            cam.type = "ORTHO"
            cam.ortho_scale = max(wm, hm)
            cam.clip_start, cam.clip_end = 0.1, 400.0
            co_ = bpy.data.objects.new("imp_cam", cam)
            sc.collection.objects.link(co_)
            sc.camera = co_
            sc.render.engine = "BLENDER_WORKBENCH"
            sc.display.shading.light = "FLAT"
            sc.display.shading.color_type = "TEXTURE"
            sc.render.film_transparent = True
            sc.render.resolution_x, sc.render.resolution_y = cw, ch
            sc.render.resolution_percentage = 100
            sc.view_settings.view_transform = "Standard"
            sc.render.image_settings.file_format = "PNG"
            sc.render.image_settings.color_mode = "RGBA"
            tmp = os.path.join(out_dir, "impostors", "_view.png")
            sc.render.filepath = tmp
            for k, c in enumerate(cards):
                n = Vector((c["normal"][0], c["normal"][1], 0.0))
                centre = Vector((axis[0], axis[1], z0 + hm / 2.0))
                co_.location = centre + n * 150.0
                co_.rotation_euler = (-n).to_track_quat("-Z", "Y").to_euler()
                bpy.ops.render.render(write_still=True, scene=sc.name)
                img = bpy.data.images.load(tmp, check_existing=False)
                px = np.array(img.pixels[:], np.float32).reshape(ch, cw, 4)
                bpy.data.images.remove(img)
                px[..., :3] *= IMPOSTOR_SHADE
                col, row = k % cols, k // cols
                atlas[row * ch:(row + 1) * ch, col * cw:(col + 1) * cw] = bleed(px)   # fix 14b: a cell at a time
            os.remove(tmp)
            out = bpy.data.images.new("HM_imp_tmp", cols * cw, rows * ch, alpha=True)
            out.pixels.foreach_set(atlas.ravel())
            out.filepath_raw = png
            out.file_format = "PNG"
            out.save()
            bpy.data.images.remove(out)
            bpy.data.objects.remove(ob)
            bpy.data.objects.remove(co_)
            bpy.data.cameras.remove(cam)
            bpy.data.scenes.remove(sc)
            cover = float((atlas[..., 3] > 0.5).mean())
            done[key]["cover"] = round(cover, 3)
            log("impostor", key, "from", src.name, tris_of(src), "tris", "%dx%d" % (cols * cw, rows * ch),
                "cover %.3f" % cover, png)
    return done


def impostor_mesh(E, key: str, info: dict):
    """fix 14: the impostor's mesh: each card two one-sided quads (front and back, 4 triangles), their corners'
    normals by impostor_normal, on the atlas (MASK, back faces culled)."""
    name = "HM_Imp_" + key
    if name in bpy.data.meshes:
        return bpy.data.meshes[name]
    V, F, UV, N = [], [], [], []
    for c in info["cards"]:
        n, a = c["normal"], c["along"]
        signs = (1.0, -1.0, -1.0, 1.0)  # the corners' side of the axis along the card (impostor_cards' order)
        for side in (1.0, -1.0):
            b = len(V)
            order = (0, 1, 2, 3) if side > 0 else (1, 0, 3, 2)
            for i in order:
                V.append(c["corners"][i])
                UV.append(c["uvs"][i])
                N.append(impostor_normal(side, n, a, signs[i]))
            F.append((b, b + 1, b + 2, b + 3))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V, [], F)
    uvl = me.uv_layers.new(name="UVMap")
    for p in me.polygons:
        for li in p.loop_indices:
            uvl.data[li].uv = UV[me.loops[li].vertex_index]
    me.normals_split_custom_set([N[me.loops[li].vertex_index] for li in range(len(me.loops))])
    img = bpy.data.images.load(info["png"], check_existing=False)
    img.pack()
    img.name = name
    mat = bpy.data.materials.new(name)
    E.gltf_material(mat, base=img, rough=1.0, alpha_mask=True, cull=True)
    # no specular (KHR_materials_specular 0): a card seen edge-on caught the grazing Fresnel sheen as a pale line the
    # height of the tree (look check of the smoke frames)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
    me.materials.append(mat)
    return me


# ------------------------------------------------------------------------------------------------ stand-ins, images

class Images:
    def __init__(self):
        self.cache = {}

    def scaled(self, img, div):
        key = (img.name, div)
        if key not in self.cache:
            w, h = img.size
            im = img.copy()
            im.name = "%s@%d" % (img.name, div)
            im.scale(max(8, w // div), max(8, h // div))
            self.cache[key] = im
        return self.cache[key]


def base_image(mat):
    if not mat or not mat.use_nodes:
        return None
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            s = n.inputs["Base Color"]
            stack = [l.from_node for l in s.links]
            while stack:
                m = stack.pop()
                if m.type == "TEX_IMAGE" and m.image is not None:
                    return m.image
                for i in m.inputs:
                    stack.extend(l.from_node for l in i.links)
    return None


def standin_mesh(E, o, imgs, cache):
    """A 5 % copy of the object's mesh (at least 500 triangles), UVs kept, each material a plain base colour at a
    quarter of the side (the build list's step 2)."""
    key = o.data.name
    if key in cache:
        return cache[key]
    n = tris_of(o.data)
    ratio = 1.0 if n <= STANDIN_MIN else max(STANDIN_RATIO, STANDIN_MIN / n)
    tmp = bpy.data.objects.new("HM_tmp_standin", o.data)
    bpy.context.scene.collection.objects.link(tmp)
    if ratio < 1.0:
        md = tmp.modifiers.new("dec", "DECIMATE")
        md.decimate_type = "COLLAPSE"
        md.ratio = ratio
        md.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    me.name = key + "@standin"
    for i, m in enumerate(me.materials):
        mk = "standin:" + (m.name if m else "")
        if mk not in cache:
            m2 = bpy.data.materials.new((m.name if m else "x") + "@standin")
            img = base_image(m)
            if img is not None:
                E.gltf_material(m2, base=imgs.scaled(img, 4), rough=0.85)
            else:
                col = (0.5, 0.5, 0.5)
                if m and m.use_nodes:
                    b = next((x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED"), None)
                    if b is not None:
                        col = tuple(b.inputs["Base Color"].default_value[:3])
                E.gltf_material(m2, base=col, rough=0.85)
            cache[mk] = m2
        me.materials[i] = cache[mk]
    cache[key] = me
    return me


# ------------------------------------------------------------------------------------------------ the collision

def crop_mask(poly, grow):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    cell = 0.5
    x0, y0 = min(xs) - grow - 2, min(ys) - grow - 2
    nx, ny = int((max(xs) - x0 + grow + 2) / cell) + 1, int((max(ys) - y0 + grow + 2) / cell) + 1
    gx = x0 + (np.arange(nx) + 0.5) * cell
    gy = y0 + (np.arange(ny) + 0.5) * cell
    X, Y = np.meshgrid(gx, gy, indexing="ij")
    inside = np.zeros(X.shape, bool)
    dist = np.full(X.shape, np.inf)
    P = np.array(poly, float)
    for k in range(len(P)):
        a, b = P[k], P[(k + 1) % len(P)]
        crosses = (a[1] > Y) != (b[1] > Y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xc = a[0] + (Y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
        inside ^= crosses & (xc > X)
        d = b - a
        L2 = float(d @ d)
        t = np.clip(((X - a[0]) * d[0] + (Y - a[1]) * d[1]) / L2, 0, 1)
        dist = np.minimum(dist, np.hypot(X - a[0] - t * d[0], Y - a[1] - t * d[1]))
    mask = inside | (dist <= grow + cell)
    return mask, x0, y0, cell


def build_collision(cut, sec, coll, edge, extra_boxes, ground_bvh, cleared=()):
    """Today's collision cropped to the polygon grown by CROP_M, the edge planes and the boxes. Returns the mesh.
    fix 15: the small closed pieces (trunk shells) within CLEAR_SHELL_M of a tree cleared at a seam (`cleared`, its
    trunks in plan) go with the tree."""
    me = coll.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    M = coll.matrix_world
    co = co @ np.array(M.to_3x3()).T + np.array(M.translation)
    mask, x0, y0, cell = crop_mask(sec["polygon"], CROP_M)
    ix = np.clip(((co[:, 0] - x0) / cell).astype(int), 0, mask.shape[0] - 1)
    iy = np.clip(((co[:, 1] - y0) / cell).astype(int), 0, mask.shape[1] - 1)
    vin = mask[ix, iy] & (co[:, 0] >= x0) & (co[:, 1] >= y0)
    faces = []
    for p in me.polygons:
        vi = list(p.vertices)
        if vin[vi].any():
            faces.append(vi)
            continue
        c = co[vi]
        lo, hi = c.min(0), c.max(0)
        if (hi[0] - lo[0] > 6 or hi[1] - lo[1] > 6) and wc.rect_poly_dist(sec["polygon"], lo, hi) <= CROP_M:
            faces.append(vi)
    # small closed pieces (trunk shells) that stand within EDGE_CLEAR_M of the edge go: the edge plane closes there,
    # and a shell between the edge rule's ray start and the wall would stand in front of the wall (docs/walk-areas.md,
    # section 4: the wall's face within 0.3 m of the edge, nothing nearer)
    parent = {}

    def find(x):
        while parent.get(x, x) != x:
            parent[x] = parent.get(parent[x], parent[x])
            x = parent[x]
        return x

    for f in faces:
        r0 = find(f[0])
        for v in f[1:]:
            r = find(v)
            if r != r0:
                parent[r] = r0
    comp = {}
    for k, f in enumerate(faces):
        comp.setdefault(find(f[0]), []).append(k)
    drop = set()
    n_clear_drop = 0
    for ks in comp.values():
        vs = co[sorted({i for k in ks for i in faces[k]})]
        lo, hi = vs.min(0), vs.max(0)
        diag = math.hypot(hi[0] - lo[0], hi[1] - lo[1])
        if diag < SMALL_PIECE_M and wc.edge_dist(sec["polygon"], (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2) < diag / 2 + EDGE_CLEAR_M:
            drop.update(ks)
        elif diag < SMALL_PIECE_M and any(math.hypot((lo[0] + hi[0]) / 2 - tx, (lo[1] + hi[1]) / 2 - ty) <= CLEAR_SHELL_M
                                          for tx, ty in cleared):
            drop.update(ks)
            n_clear_drop += 1
    faces = [f for k, f in enumerate(faces) if k not in drop]
    used = sorted({i for f in faces for i in f})
    remap = {v: k for k, v in enumerate(used)}
    V = co[used].tolist()
    F = [[remap[i] for i in f] for f in faces]
    n_crop = sum(len(f) - 2 for f in F)

    def quad(a, b, z0, z1):
        k = len(V)
        V.extend([(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)])
        F.append([k, k + 1, k + 2, k + 3])

    for w in edge["walls"]:
        a, b = w["a"], w["b"]
        if w["inset"]:
            nx, ny = w["nrm"]
            a = (a[0] + nx * w["inset"], a[1] + ny * w["inset"])
            b = (b[0] + nx * w["inset"], b[1] + ny * w["inset"])
        quad(a, b, wc.WALL_LO, wc.WALL_HI)

    def box(corners_xy, z0, z1):
        k = len(V)
        for x, y in corners_xy:
            V.append((x, y, z0))
        for x, y in corners_xy:
            V.append((x, y, z1))
        for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            F.append([k + i for i in f])

    nbox = 0
    for bx in edge["boxes"]:
        o, u, nrm = bx["o"], bx["u"], bx["nrm"]
        s0, s1 = bx["s"]
        top = FENCE_TOP if bx["why"].startswith(("b03", "b07", "b08")) else ROCK_TOP
        steps = max(1, int(math.ceil((s1 - s0) / 7.75)))
        for j in range(steps):
            a, b = s0 + (s1 - s0) * j / steps, s0 + (s1 - s0) * (j + 1) / steps
            cs = [(o[0] + u[0] * s + nrm[0] * n, o[1] + u[1] * s + nrm[1] * n)
                  for s, n in ((a, bx["n"][0]), (b, bx["n"][0]), (b, bx["n"][1]), (a, bx["n"][1]))]
            zs = [ground_at(ground_bvh, x, y) for x, y in cs]
            zs.append(ground_at(ground_bvh, sum(c[0] for c in cs) / 4, sum(c[1] for c in cs) / 4))
            box(cs, min(zs) - 0.3, max(zs) + top)
            nbox += 1
    for cs, z0, z1 in extra_boxes:
        box(cs, z0, z1)
        nbox += 1
    out = bpy.data.meshes.new("HM_Collision_" + sec["id"])
    out.from_pydata(V, [], F)
    out.update()
    return out, dict(cropped_tris=n_crop, small_pieces_dropped_at_edge=len(drop), edge_planes=len(edge["walls"]), boxes=nbox,
                     tris=tris_of(out), shells_cleared=n_clear_drop)


# ------------------------------------------------------------------------------------------------ one section

def place_model(E, me, name, centre, yaw_deg, scale_along, z, parent, coll_target):
    lo, hi = local_dims(me)
    long_x = (hi[0] - lo[0]) >= (hi[1] - lo[1])
    yaw = math.radians(yaw_deg - (0.0 if long_x else 90.0))
    S = Vector((scale_along, 1.0, 1.0)) if long_x else Vector((1.0, scale_along, 1.0))
    c = Vector(((lo[0] + hi[0]) / 2 * S.x, (lo[1] + hi[1]) / 2 * S.y, lo[2]))
    R = Matrix.Rotation(yaw, 4, "Z")
    off = R.to_3x3() @ c
    o = bpy.data.objects.new(name, me)
    coll_target.objects.link(o)
    o.matrix_world = Matrix.Translation((centre[0] - off.x, centre[1] - off.y, z - off.z)) @ R @ Matrix.Diagonal((*S, 1.0))
    if parent is not None:
        reparent(o, parent)
    return o


def cut_section(E, X, cut, sec, args, cards, imps=None):
    t0 = time.time()
    sid = sec["id"]
    P = sec["polygon"]
    root = bpy.data.objects.get("Area_village")
    coll = bpy.data.objects.get("HM_Collision")
    target = root.users_collection[0]
    bpy.context.view_layer.update()
    ground_bvh = mesh_bvh([coll])
    info = dict(section=sid, tiers={})
    # fix 15: the trees in the way of the arrivals of a seam with clear_m leave every section (the same list each run)
    cleared = clear_seam_trees(E, X, cut, root, coll)
    info["cleared_trees"] = cleared["trees"]
    # fix 15b: the drystone walls' hedge tops shade as one mass (custom normals; no triangle added)
    info["hedge_soft"] = [soften_hedge(m) for m in (bpy.data.meshes.get(k) for k in HEDGE_MESHES)
                          if m is not None and not m.get("wdi_hedge_soft")]
    # ---- the inventory and the plan
    inv, trunks = [], []
    for o in under(root):
        if o.type != "MESH" or o.name == "HM_Gate_pieces":
            continue
        lo, hi = world_box(o)
        t = o.matrix_world.translation
        cat = X.cat.get(o.name, "misc")
        inv.append(dict(name=o.name, cat=cat, lo=lo.tolist(), hi=hi.tolist(), loc=(t.x, t.y, t.z), tris=tris_of(o.data)))
        if cat in wc.TREE_CATS:
            trunks.append((o.name, t.x, t.y, 0.45))
    plan = wc.plan_section(cut, sid, inv)
    # ---- the models of the new barriers, before anything is removed
    mesh = {k: bpy.data.meshes.get(k) for k in ("drystone_wall@walk", "split_rail_fence@walk", "boulder_set@walk",
                                                 "Frostbound_Gate@walk")}
    for k, m in mesh.items():
        if m is None:
            raise RuntimeError("cut: no mesh %s in the blend" % k)
    dims = {}
    for k in ("drystone_wall@walk", "split_rail_fence@walk", "boulder_set@walk"):
        lo, hi = local_dims(mesh[k])
        dims[k] = (float(max(hi[0] - lo[0], hi[1] - lo[1])), float(min(hi[0] - lo[0], hi[1] - lo[1])))
    paddock = bpy.data.objects.get("Frostbound_Gate@0.002")
    gate_scale = paddock.matrix_world.to_scale()[0] if paddock else 0.85
    mat_timber = bpy.data.materials.get("split_rail_fence")
    mat_stone = bpy.data.materials.get("drystone_wall")
    uv_timber, uv_stone = rep_uv(mesh["split_rail_fence@walk"]), rep_uv(mesh["drystone_wall@walk"])
    tiled = tiled_materials(E)            # fix 13
    mesh["gate_near"] = bpy.data.meshes.get("Frostbound_Gate@walk_mid")
    info["seam_gate_mesh"] = (mesh["gate_near"] or mesh["Frostbound_Gate@walk"]).name
    info["tiled"] = {k: [m.name, round(r, 3)] for k, (m, r) in tiled.items()}
    # ---- the objects
    imgs, scache = Images(), {}
    groups = {}

    def group(name):
        if name not in groups:
            groups[name] = X.empty(name, parent=root)
        return groups[name]

    # fix 13: the walker's points of this section (its spawns inside the polygon, its own seam arrivals and portals)
    walk_pts = walker_points(cut, sid, [tuple(o.matrix_world.translation)[:2] for o in under(root)
                                        if o.name.startswith("Spawn_") and wc.poly_contains(P, *tuple(o.matrix_world.translation)[:2])])
    close_m = float(getattr(E, "TREE_CLOSE_M", 12.0))
    info["walker_points"] = len(walk_pts)

    imps = imps or {}

    def tree_mesh(sp, kind, o):
        """the species' `@walk_<kind>` mesh, its `_sunk` copy for a tree the original sank (exporter fix 6); fix 13b:
        None for a sunk tree when there is no `_sunk` copy of that kind (it keeps its mesh: no snow mound back).
        fix 14: kind "impostor", the species' impostor (its sunk one for a sunk tree), None without one."""
        if kind == "impostor":
            key = sp + ("_sunk" if o.get("wdi_sunk_src") else "")
            return impostor_mesh(E, key, imps[key]) if key in imps else None
        base = "%s@walk_%s" % (sp, kind)
        if o.get("wdi_sunk_src"):
            return bpy.data.meshes.get(base + "_sunk")
        return bpy.data.meshes.get(base)

    counts = {}
    n_close = n_imp = 0
    for o in [o for o in under(root) if o.type == "MESH" and o.name != "HM_Gate_pieces"]:
        tier = plan.get(o.name)
        if tier is None:
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        counts[tier] = counts.get(tier, 0) + 1
        sp = o.get("wdi_model") or o.name.split("@")[0].split(".")[0]
        if tier in ("tree_near", "tree_far"):
            kind = "near" if tier == "tree_near" else "far"
            # a near tree keeps the exporter's close copy by a spawn or a door (meshy_walk_export fix 12); fix 13: and
            # takes it within TREE_CLOSE_M of this file's walker's points (the seams' arrivals too)
            t = o.matrix_world.translation
            d_walk = min((math.hypot(t.x - a, t.y - b) for a, b in walk_pts), default=1e9)
            if sp in IMPOSTOR_SPECIES:
                # fix 14: a pine by this file's walker's points: close (the whole master) or the impostor, whatever its
                # tier (a far pine that close too); else its tier's mesh
                k14 = tree_kind(d_walk, close_m)
                if k14 != "near" and tree_mesh(sp, k14, o) is not None:
                    kind = k14
            elif tier == "tree_near" and d_walk <= close_m and tree_mesh(sp, "close", o) is not None:
                kind = "close"
            # (fix 12's close copy by the exporter's own points stays, but for the pines: this file's points decide)
            keep = (tier == "tree_near" and o.data.name.startswith(sp + "@walk_close") and sp not in IMPOSTOR_SPECIES)
            want = tree_mesh(sp, kind, o)
            if want is not None and o.data != want and not keep:
                o.data = want
                reparent(o, group("I_%s_cut_%s" % (sp, kind)))
            n_close += o.data.name.startswith(sp + "@walk_close")
            n_imp += o.data.name.startswith("HM_Imp_")
        elif tier == "tree_card":
            if tree_mesh(sp, "impostor", o) is not None:   # fix 14: the impostor in place of the far mesh's card
                o.data = tree_mesh(sp, "impostor", o)
                reparent(o, group("I_%s_cut_impostor" % sp))
            elif sp in cards:
                o.data = card_mesh(E, sp, args.cut_out, cards[sp])
                reparent(o, group("I_card_" + sp))
            else:
                bpy.data.objects.remove(o, do_unlink=True)
        elif tier == "standin":
            o.data = standin_mesh(E, o, imgs, scache)
            if o.data.users > 1:
                o.data = o.data.copy()        # each stand-in its own node: a shared mesh would be written instanced
            if o.parent is not None and o.parent.name.startswith("I_"):
                reparent(o, root)
            o["wdi_standin"] = True
    # half-size ground images where no full-size piece shares the material
    full_mats = {s.material for o in bpy.context.scene.objects if o.type == "MESH" and plan.get(o.name) != "ground_half"
                 for s in o.material_slots if s.material}
    halved = 0
    for o in bpy.context.scene.objects:
        if o.type == "MESH" and plan.get(o.name) == "ground_half":
            for s in o.material_slots:
                m = s.material
                if m is None or m in full_mats or m.get("wdi_cut_half"):
                    continue
                for n in m.node_tree.nodes:
                    if n.type == "TEX_IMAGE" and n.image is not None:
                        n.image = imgs.scaled(n.image, 2)
                m["wdi_cut_half"] = True
                halved += 1
    info["tiers"] = counts
    info["trees_close"] = n_close
    info["trees_impostor"] = n_imp
    info["ground_materials_halved"] = halved
    # ---- fix 13: the seam arrivals' first views (seam_view): turned up to SEAM_TURN_MAX (the contract's 15 degrees)
    # off a trunk in the way; fix 13b: a trunk still in the way is logged, never left out (seam look mismatch)
    seam_face, blocked = {}, []
    tcache = {}
    circles = [(o.name,) + trunk_xy(E, o, tcache) + (TRUNK_R,) for o in under(root)
               if o.type == "MESH" and X.cat.get(o.name) in wc.TREE_CATS and plan.get(o.name) in ("tree_near", "tree_far")]
    for seam_id, sides in wc.all_seam_nodes(cut).items():
        for side in ("a", "b"):
            if sides[side]["section"] != sid:
                continue
            for q in sides[side]["arrivals"]:
                f, run, who = seam_view(q["xy"][0], q["xy"][1], q["facing_deg"], circles)
                if who is not None:
                    blocked.append(dict(arrival=q["name"], tree=who, run_m=round(run, 2),
                                        turned_deg=round(f - q["facing_deg"], 1)))
                    log("seam arrival", q["name"], "view meets the trunk of", who, "at %.2f m" % run,
                        "after the clearest turn of %.1f deg (kept: no tree is left out)" % (f - q["facing_deg"]))
                if abs(f - q["facing_deg"]) > 1e-6:
                    seam_face[q["name"]] = f
    info["seam_arrivals_turned"] = {k: round(v, 1) for k, v in seam_face.items()}
    info["seam_arrivals_blocked"] = blocked
    # ---- the cave gates' kit: the faces of the gates in this section or its ring
    kit = bpy.data.objects.get("HM_Gate_pieces")
    if kit is not None and getattr(args, "gates", None):
        with open(args.gates, encoding="utf-8") as fh:
            G = json.load(fh)["gates"]
        mouths = [(g["id"], g["mouth"][0], g["mouth"][1]) for g in G]
        keep = {g for g, x, y in mouths if wc.poly_dist(P, x, y) <= sec["ring_m"]}
        if not keep:
            bpy.data.objects.remove(kit, do_unlink=True)
        else:
            bm = bmesh.new()
            bm.from_mesh(kit.data)
            gone = []
            for f in bm.faces:
                c = f.calc_center_median()
                near = min(mouths, key=lambda m: (m[1] - c.x) ** 2 + (m[2] - c.y) ** 2)
                if near[0] not in keep:
                    gone.append(f)
            bmesh.ops.delete(bm, geom=gone, context="FACES")
            bm.to_mesh(kit.data)
            bm.free()
            kit["wdi_gate"] = ",".join(sorted(keep))
        info["gate_kits"] = sorted(keep)
    # ---- the new barrier pieces and the seam devices
    pieces = wc.barrier_pieces(cut, dims, trunks)
    new_own = new_other = 0
    extra_boxes = []
    per_bar = {}
    # meshy_walk_export fix 12: a drystone piece whose centre lies within the exporter's NEAR_KIT_M of a spawn of this
    # section (district, door and gate arrivals inside its polygon) takes the `@walk_mid` copy, as the exporter's own
    # walls by a spawn do
    # fix 13b (review 2026-12-03): the drystone barrier pieces' mid copy stays keyed on the section's spawns only, as
    # before fix 13 (the seam points drive the close trees and the gate, not the kits' mid tiers: budget)
    near_pts = [tuple(o.matrix_world.translation)[:2] for o in under(root) if o.name.startswith("Spawn_")]
    near_pts = [(x, y) for x, y in near_pts if wc.poly_dist(P, x, y) <= 0.0]
    mid_m = getattr(E, "NEAR_KIT_M", {}).get("drystone_wall")
    mid_wall = bpy.data.meshes.get("drystone_wall@walk_mid")
    n_mid = 0
    for p in pieces:
        own = sid in p["sections"]
        half = p["length"] / 2 + 1.0
        lo = (p["centre"][0] - half, p["centre"][1] - half)
        hi = (p["centre"][0] + half, p["centre"][1] + half)
        if not own and not (sec["new_pieces"] and wc.rect_poly_dist(P, lo, hi) <= sec["ring_m"]):
            continue
        if p["kind"] in ("box_gate", "box_post"):
            a, b = p["a"], p["b"]
            z = min(ground_at(ground_bvh, *a), ground_at(ground_bvh, *b))
            wood_m, wood_r = tiled.get("wood", (mat_timber, None))
            me = gate_leaves_mesh("HM_Cut_%s" % p["barrier"], a, b, z, wood_m, uv_timber, leaves=(p["kind"] == "box_gate"),
                                  metres=wood_r)
            o = bpy.data.objects.new(me.name, me)
            target.objects.link(o)
            o.parent = root
        else:
            m = mesh[p["model"]]
            gname = "I_cut_%s_%d" % (p["barrier"], (p["index"] - 1) // int(cut.get("barrier_group_pieces", 6)))
            if (p["model"] == "drystone_wall@walk" and mid_wall is not None and mid_m and near_pts
                    and min(math.hypot(p["centre"][0] - x, p["centre"][1] - y) for x, y in near_pts)
                    <= mid_m):
                m, gname = mid_wall, gname + "_mid"
                n_mid += 1
            u = (math.cos(math.radians(p["yaw_deg"])), math.sin(math.radians(p["yaw_deg"])))
            ends = [(p["centre"][0] + u[0] * p["length"] / 2 * s, p["centre"][1] + u[1] * p["length"] / 2 * s) for s in (-1, 0, 1)]
            z = min(ground_at(ground_bvh, x, y) for x, y in ends) - 0.05
            o = place_model(E, m, "HM_Cut_%s_%d" % (p["barrier"], p["index"]), p["centre"], p["yaw_deg"], p["scale"], z,
                            group(gname), target)
        o["wdi_cut_piece"] = p["barrier"]
        X.cat[o.name] = "walls_fences_gates"
        per_bar[p["barrier"]] = per_bar.get(p["barrier"], 0) + 1
        new_own += own
        new_other += not own
    for seam in cut["seams"]:
        own = sid in (seam["a"], seam["b"])
        c, n, t = wc.seam_frame(seam)
        w = float(seam["width_m"])
        if not own and not (sec["new_pieces"] and wc.poly_dist(P, *c) <= sec["ring_m"] + w):
            continue
        objs, boxes = seam_device(E, seam, c, n, t, w, mesh, gate_scale, ground_bvh, mat_timber, uv_timber,
                                  mat_stone, uv_stone, target, root, tiled)
        for o in objs:
            o["wdi_seam_device"] = seam["id"]
            X.cat[o.name] = "walls_fences_gates"
        if own and sid == seam["a"]:
            extra_boxes += boxes
    info["new_pieces"] = dict(own=new_own, others=new_other, by_barrier=per_bar, drystone_mid=n_mid)
    # ---- fix 13: over the section's triangle target, the far trees pay for the near detail (demote_order)
    info["budget"] = trade_far_trees(E, X, cut, sec, root, walk_pts, cards, args, group, tree_mesh)
    # ---- lights: within the polygon and its ring, at most max_lights, nearest first
    lights = sorted((wc.poly_dist(P, o.location.x, o.location.y), o.name) for o in under(root) if o.type == "LIGHT")
    keep_l = {n for d, n in lights if d <= sec["ring_m"]}
    keep_l = set(sorted(keep_l, key=lambda n: dict((b, a) for a, b in lights)[n])[:int(args.max_lights)])
    for o in [o for o in under(root) if o.type == "LIGHT" and o.name not in keep_l]:
        bpy.data.objects.remove(o, do_unlink=True)
    info["lights"] = len(keep_l)
    # ---- spawns and portals of the section
    for o in [o for o in under(root) if o.type == "EMPTY" and o.name.startswith(("Spawn_", "Portal_"))]:
        t = o.matrix_world.translation
        if not wc.poly_contains(P, t.x, t.y):
            bpy.data.objects.remove(o, do_unlink=True)
        elif "wdi_area" in o:
            o["wdi_area"] = sid
    # ---- the collision
    edge = wc.edge_walls(cut, sid, dims)
    me, cinfo = build_collision(cut, sec, coll, edge, extra_boxes, ground_bvh, cleared["trunks"])
    bpy.data.objects.remove(coll, do_unlink=True)
    cob = bpy.data.objects.new(me.name, me)
    X.collection().objects.link(cob)
    cob["wdi_collision"] = True
    cob["wdi_note"] = "hide this mesh: the section's own coordinates (the village's)"
    info["collision"] = cinfo
    bpy.context.view_layer.update()
    cbvh = mesh_bvh([cob])
    # ---- the seam nodes
    nodes = wc.all_seam_nodes(cut)
    n_nodes = 0
    for seam in cut["seams"]:
        for side in ("a", "b"):
            if seam[side] != sid:
                continue
            for p in nodes[seam["id"]][side]["portals"]:
                e = bpy.data.objects.new(p["name"], None)
                target.objects.link(e)
                e.empty_display_type = "CIRCLE"
                e.location = (p["xy"][0], p["xy"][1], ground_at(cbvh, *p["xy"], top=60.0))
                e.parent = root
                for k, v in p["extras"].items():
                    e[k] = v
                e["wdi_scene"], e["wdi_area"] = "overworld", sid
                n_nodes += 1
            for p in nodes[seam["id"]][side]["arrivals"]:
                e = bpy.data.objects.new(p["name"], None)
                target.objects.link(e)
                e.empty_display_type = "SINGLE_ARROW"
                e.location = (p["xy"][0], p["xy"][1], ground_at(cbvh, *p["xy"], top=60.0) + 0.05)
                e.rotation_mode = "XYZ"
                face = seam_face.get(p["name"], p["facing_deg"])  # fix 13: turned off a trunk (seam_view)
                e.rotation_euler = (0.0, 0.0, math.radians(face - 90.0))
                e.parent = root
                for k, v in p["extras"].items():
                    e[k] = v
                if p["name"] in seam_face:
                    e["wdi_facing_deg"] = round(((face + 180.0) % 360.0) - 180.0, 3)
                    e["wdi_facing_seam"] = p["extras"]["wdi_facing_deg"]
                e["wdi_facing_note"] = "degrees counter-clockwise from east (Blender +X) in the ground plane; glTF -Z of the node"
                e["wdi_scene"], e["wdi_area"], e["wdi_core"] = "overworld", sid, False
                n_nodes += 1
    info["seam_nodes"] = n_nodes
    # ---- fix 15: every spawn's first view: a walkable run of ARRIVAL_RUN_M, turned (and moved, by its kind) to it
    info["arrival_views"] = arrival_views(X, root, sid, P, cbvh)
    # ---- empty groups, then the Area
    for o in [o for o in under(root) if o.type == "EMPTY" and o.name.startswith("I_") and not o.children]:
        bpy.data.objects.remove(o, do_unlink=True)
    root.name = "Area_" + sid
    root["wdi_area"] = sid
    root["wdi_kind"] = "section"
    root["wdi_scene"] = "overworld"
    root["wdi_name"] = sec["name"]
    root["wdi_walk_region"] = wc.polygon_region(P)
    root["wdi_walk_polygon"] = wc.flat_polygon(P)
    root["wdi_cut"] = "walk_areas/village_cut.json"
    X.roots = {sid: root}
    info["seconds"] = round(time.time() - t0, 1)
    return info


def trunk_xy(E, o, cache: dict) -> tuple:
    """fix 13: a tree's trunk in plan: the median of its mesh's vertices in the species' bare-trunk band (the
    exporter's TRUNK_BAND, master z) through its matrix; its origin where the band is empty."""
    me = o.data
    sp = o.get("wdi_model") or o.name.split("@")[0].split(".")[0]
    if me.name not in cache:
        band = getattr(E, "TRUNK_BAND", {}).get(sp)
        c = None
        if band:
            co = np.empty(len(me.vertices) * 3)
            me.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            sel = co[(co[:, 2] > band[0]) & (co[:, 2] < band[1])]
            if len(sel):
                c = (float(np.median(sel[:, 0])), float(np.median(sel[:, 1])))
        cache[me.name] = c
    c = cache[me.name]
    if c is None:
        t = o.matrix_world.translation
        return (t.x, t.y)
    w = o.matrix_world @ Vector((c[0], c[1], 0.0))
    return (w.x, w.y)


def trade_far_trees(E, X, cut, sec, root, walk_pts, cards, args, group, tree_mesh=None) -> dict:
    """fix 13: a section over its triangle target (`tris_target` of the section or the cut, else TRIS_TARGET) trades
    its far trees for the near detail (fix 14: first the pines farther than IMPOSTOR_M take their impostor, then the
    close pines farther than CLOSE_KEEP_M): the near
    trees farther than TREE_KEEP_M from every walker's point take the far
    mesh, then the far trees farther than CARD_KEEP_M take the card, farthest first, until the file is under the
    target or none is left. What it did, for the report."""
    target = int(sec.get("tris_target", cut.get("tris_target", TRIS_TARGET)))
    meshes = [o for o in under(root) if o.type == "MESH" and not o.name.startswith("HM_Collision")]
    total = sum(tris_of(o.data) for o in meshes)
    out = dict(target=target, before=total, to_impostor=0, to_far=0, to_card=0)
    if total <= target:
        out["after"] = total
        return out
    trees = [o for o in meshes if X.cat.get(o.name) in wc.TREE_CATS]
    by_name = {o.name: o for o in trees}

    def sp_of(o):
        return o.get("wdi_model") or o.name.split("@")[0].split(".")[0]

    def imp_of(o):
        return tree_mesh(sp_of(o), "impostor", o) if tree_mesh is not None else None

    # fix 14: a pine's card is its impostor (from its master); the other species keep the far mesh's card
    stages = (("impostor", IMPOSTOR_M, lambda o: sp_of(o) in IMPOSTOR_SPECIES and imp_of(o) is not None
               and ("@walk_near" in o.data.name or "@walk_far" in o.data.name)),
              ("impostor", CLOSE_KEEP_M, lambda o: sp_of(o) in IMPOSTOR_SPECIES and imp_of(o) is not None
               and "@walk_close" in o.data.name),
              ("far", TREE_KEEP_M, lambda o: "@walk_near" in o.data.name),
              ("card", CARD_KEEP_M, lambda o: "@walk_far" in o.data.name and (sp_of(o) in cards or imp_of(o) is not None)))
    for kind, keep_m, pick in stages:
        cand = [(o.name, o.matrix_world.translation.x, o.matrix_world.translation.y) for o in trees if pick(o)]
        for _d, name in demote_order(cand, walk_pts, keep_m):
            if total <= target:
                break
            o = by_name[name]
            sp = sp_of(o)
            if kind == "far":
                base = sp + "@walk_far"
                # fix 13b: a sunk tree with no `_sunk` far copy keeps its mesh (no snow mound back)
                new = bpy.data.meshes.get(base + "_sunk") if o.get("wdi_sunk_src") else bpy.data.meshes.get(base)
            elif kind == "impostor":
                new = imp_of(o)
            else:
                new = imp_of(o) or (card_mesh(E, sp, args.cut_out, cards[sp]) if sp in cards else None)
            if new is None:
                continue
            total += tris_of(new) - tris_of(o.data)
            o.data = new
            reparent(o, group({"far": "I_%s_cut_far" % sp, "impostor": "I_%s_cut_impostor" % sp}.get(kind, "I_card_" + sp)))
            out["to_" + kind] += 1
        if total <= target:
            break
    out["after"] = total
    log("budget", sec["id"], out)
    return out


def gate_leaves_mesh(name, a, b, z, mat, uv, leaves=True, metres=None):
    """Box-built gate leaves on two posts (or one short panel), in the timber of split_rail_fence@walk (fix 13: or the
    tiled plank wood, `metres` its repeat)."""
    ax, ay = a
    bx, by = b
    L = math.hypot(bx - ax, by - ay)
    yaw = math.degrees(math.atan2(by - ay, bx - ax))
    u = ((bx - ax) / L, (by - ay) / L)
    boxes = [((x, y, z + 0.75), (0.16, 0.16, 1.6), yaw) for x, y in (a, b)]
    spans = [(0.08, L / 2 - 0.02), (L / 2 + 0.02, L - 0.08)] if leaves and L > 2.0 else [(0.08, L - 0.08)]
    for s0, s1 in spans:
        mid = (s0 + s1) / 2
        cx, cy = ax + u[0] * mid, ay + u[1] * mid
        for h in (0.35, 0.75, 1.15):
            boxes.append(((cx, cy, z + h), (s1 - s0, 0.05, 0.1), yaw))
        for s in (s0 + 0.05, s1 - 0.05):
            boxes.append(((ax + u[0] * s, ay + u[1] * s, z + 0.72), (0.09, 0.06, 1.0), yaw))
    return tiled_rebase(box_mesh(name, boxes, mat, uv, metres=metres), metres)


def tiled_rebase(me, metres):
    """fix 13: a tiled box mesh's UVs moved by whole repeats near the origin (the exporter's rebase_uv)."""
    if metres:
        E_ = sys.modules.get("meshy_walk_export") or sys.modules.get("__main__")
        if E_ is not None and hasattr(E_, "rebase_uv"):
            E_.rebase_uv(me, 1.0)
    return me


def tiled_materials(E) -> dict:
    """fix 13: the exporter's tiled materials for the box-built seam pieces: {"wood": (material, metres),
    "stone": (material, metres)}, each where the blend has it (HM_Planks: the dock's and the sleepers' old wood, the
    map's plank role; HM_StoneWall: the built walls' rubble stone)."""
    out = {}
    for key, mname, role in (("wood", "HM_Planks", None), ("stone", "HM_StoneWall", "stone_wall")):
        m = bpy.data.materials.get(mname)
        if m is None:
            continue
        try:
            metres = float(E.vb.ph_metres(role or E.vb.GROUND["w"]))
        except Exception as e:  # noqa: BLE001  (no lock file: the old flat look, said in the log)
            log("tiled material", mname, "has no repeat size:", e)
            continue
        out[key] = (m, metres)
    return out


def seam_device(E, seam, c, n, t, w, mesh, gate_scale, gbvh, mat_timber, uv_timber, mat_stone, uv_stone,
                target, root, tiled=None):
    """The visible device of one seam; returns its objects and the collision boxes it needs (the decking). fix 13: a
    Frostbound gate is the exporter's near copy (`Frostbound_Gate@walk_mid`, mesh["gate_near"]) where there is one;
    the box-built gates, decking and stile take the tiled wood and stone (`tiled`, tiled_materials) where there are."""
    tiled = tiled or {}
    wood_m, wood_r = tiled.get("wood", (mat_timber, None))
    stone_m, stone_r = tiled.get("stone", (mat_stone, None))
    d = seam["device"]
    a = (c[0] - t[0] * w / 2, c[1] - t[1] * w / 2)
    b = (c[0] + t[0] * w / 2, c[1] + t[1] * w / 2)
    zg = min(ground_at(gbvh, *p) for p in (a, c, b))
    objs, boxes = [], []
    yaw_t = math.degrees(math.atan2(t[1], t[0]))
    if d["kind"] == "frostbound_gate":
        m = mesh.get("gate_near") or mesh["Frostbound_Gate@walk"]
        lo, hi = local_dims(m)
        long_x = (hi[0] - lo[0]) >= (hi[1] - lo[1])
        yaw = math.radians(yaw_t - (0.0 if long_x else 90.0))
        o = bpy.data.objects.new("HM_Cut_gate_" + seam["id"], m)
        target.objects.link(o)
        o.parent = root
        o.matrix_world = Matrix.Rotation(yaw, 4, "Z") @ Matrix.Diagonal((gate_scale, gate_scale, gate_scale, 1.0))
        # its box's centre on the seam point, its foot sunk 5 cm under the lowest ground of the opening
        bpy.context.view_layer.update()
        blo, bhi = world_box(o)
        o.matrix_world = Matrix.Translation((c[0] - (blo[0] + bhi[0]) / 2, c[1] - (blo[1] + bhi[1]) / 2,
                                             zg - 0.05 - blo[2])) @ o.matrix_world
        objs.append(o)
    elif d["kind"] == "box_gate":
        pa, pb = (d["posts"][0], d["posts"][1]) if d.get("posts") else (a, b)
        me = gate_leaves_mesh("HM_Cut_gate_" + seam["id"], pa, pb, zg, wood_m, uv_timber, metres=wood_r)
        o = bpy.data.objects.new(me.name, me)
        target.objects.link(o)
        o.parent = root
        objs.append(o)
        if d.get("decking"):
            x0, x1 = d["decking"]["x0"], d["decking"]["x1"]
            # the deck's top 8 cm over the track bed, the rails' heads showing through it: the ground at the line is then
            # within the contract's 0.15 m of the street on the other side (docs/walk-areas.md, section 6)
            top = max(ground_at(gbvh, x, c[1] + t[1] * s) for x in (x0, (x0 + x1) / 2, x1) for s in (-w / 2, 0, w / 2)) + DECK_OVER_BED
            planks, k = [], 0
            s = -w / 2 + 0.13
            while s < w / 2 - 0.1:
                planks.append((((x0 + x1) / 2, c[1] + s, top - 0.03), (x1 - x0, 0.24, 0.06), 0.0))
                s += 0.26
                k += 1
            dm = tiled_rebase(box_mesh("HM_Cut_decking_" + seam["id"], planks, wood_m, uv_timber, metres=wood_r), wood_r)
            od = bpy.data.objects.new(dm.name, dm)
            target.objects.link(od)
            od.parent = root
            objs.append(od)
            boxes.append(([(x0, a[1]), (x1, a[1]), (x1, b[1]), (x0, b[1])], top - 0.4, top))
    elif d["kind"] == "box_stile":
        bl = [((c[0], c[1], zg + 0.42), (w, 0.6, 0.9), yaw_t)]
        for sgn in (-1, 1):
            bl.append(((c[0] + n[0] * 0.55 * sgn, c[1] + n[1] * 0.55 * sgn, zg + 0.2), (0.9, 0.45, 0.42), yaw_t))
        me = tiled_rebase(box_mesh("HM_Cut_stile_" + seam["id"], bl, stone_m, uv_stone, metres=stone_r), stone_r)
        # fix 13b: snow on its up faces, as the built walls' (the exporter's split_up_faces, HM_StoneWall_snow)
        snow = bpy.data.materials.get("HM_StoneWall_snow")
        if stone_r and snow is not None and hasattr(E, "split_up_faces"):
            E.split_up_faces(me, snow, 0.6)
        o = bpy.data.objects.new(me.name, me)
        target.objects.link(o)
        o.parent = root
        objs.append(o)
    return objs, boxes


# ------------------------------------------------------------------------------------------------ report, decode

def section_report(E, X, path, info):
    data, G, bin_off = E.read_glb(path)
    nodes, meshes = G.get("nodes", []), G.get("meshes", [])
    draw = 0
    for nd in nodes:
        if "mesh" in nd and not nd.get("name", "").startswith("HM_Collision"):
            draw += len(meshes[nd["mesh"]]["primitives"])
    gpu, nimg = 0.0, 0
    for im in G.get("images", []):
        bv = G["bufferViews"][im["bufferView"]]
        b = data[bin_off + bv.get("byteOffset", 0): bin_off + bv.get("byteOffset", 0) + bv["byteLength"]]
        s = E.image_size(b)
        nimg += 1
        if s:
            gpu += s[0] * s[1] * 4 * 4 / 3 / 1e6
    loaded = sum(tris_of(o.data) for o in bpy.context.scene.objects
                 if o.type == "MESH" and not o.name.startswith("HM_Collision"))
    X.spawns = [dict(name=o.name) for o in bpy.context.scene.objects if o.name.startswith("Spawn_")]
    view = E.view_estimate(X, vfov_deg=70.0, aspect=19.5 / 9)
    return dict(info, file=os.path.basename(path), bytes=os.path.getsize(path), triangles_loaded=loaded,
                draw_calls=draw, images=nimg, texture_gpu_mb=round(gpu, 1),
                in_view_facing=dict(camera=view["camera"], max_tris=view["max_tris"],
                                    per_spawn={k: v["tris"] for k, v in view["per_spawn"].items()}),
                spawns=len(X.spawns), portals=sum(1 for o in bpy.context.scene.objects if o.name.startswith("Portal_")))


def seam_stills(cut, sec, out_dir) -> list:
    """A look at each of this section's seams from its own side (Workbench, the models' own textures, studio light:
    a picture of what stands there, not of the night's look): eye 1.6 m over the ground, 5 m back from the seam
    line, looking across it."""
    out = []
    sc = bpy.context.scene
    coll = next((o for o in sc.objects if o.name.startswith("HM_Collision")), None)
    bvh = mesh_bvh([coll]) if coll else None
    if coll:
        coll.hide_render = True
    cam_d = bpy.data.cameras.new("HM_still_cam")
    cam_d.lens = 18.0
    cam = bpy.data.objects.new("HM_still_cam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"
    sc.render.film_transparent = False
    sc.render.resolution_x, sc.render.resolution_y = 960, 540
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = "Standard"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    os.makedirs(os.path.join(out_dir, "stills"), exist_ok=True)
    for seam in cut["seams"]:
        for side, sign in (("a", -1.0), ("b", 1.0)):
            if seam[side] != sec["id"]:
                continue
            c, n, _t = wc.seam_frame(seam)
            x, y = c[0] + sign * 5.0 * n[0], c[1] + sign * 5.0 * n[1]
            z = ground_at(bvh, x, y, top=60.0) + 1.6 if bvh else 1.6
            cam.location = (x, y, z)
            d = Vector((-sign * n[0], -sign * n[1], -0.08)).normalized()
            cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
            path = os.path.join(out_dir, "stills", "%s_%s.png" % (seam["id"], side))
            sc.render.filepath = path
            bpy.ops.render.render(write_still=True)
            out.append(os.path.basename(path))
    bpy.data.objects.remove(cam)
    bpy.data.cameras.remove(cam_d)
    return out


def decode_collision(path) -> dict:
    """Import the written file (Blender decodes its Draco data) and write its collision triangles beside it, in glTF
    axes, as float32 x 9 per triangle: `<file>.collision.f32`, for the checkers' --decoded-collision."""
    t = time.time()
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
    P = co[tri.reshape(-1, 3)]                     # Blender (x, y, z) -> glTF (x, z, -y)
    G = np.stack([P[..., 0], P[..., 2], -P[..., 1]], axis=-1).astype("<f4")
    out = path + ".collision.f32"
    with open(out, "wb") as fh:
        fh.write(G.tobytes())
    return dict(file=os.path.basename(out), triangles=len(G), node=o.name, seconds=round(time.time() - t, 1),
                spawns=sum(1 for x in bpy.data.objects if x.name.startswith("Spawn_")),
                portals=sum(1 for x in bpy.data.objects if x.name.startswith("Portal_")))


def run(E, args):
    cut = wc.load(args.cut)
    bad = wc.validate(cut)
    if bad:
        raise SystemExit("cut: " + "; ".join(bad))
    os.makedirs(args.cut_out, exist_ok=True)
    want = [s.strip() for s in (args.cut_sections or "").split(",") if s.strip()]
    secs = [s for s in cut["sections"] if not want or s["id"] in want]
    summary = dict(cut=os.path.relpath(args.cut, HERE).replace("\\", "/"), sections=[])
    for sec in secs:
        X = E.Export(args)
        with X.step(sec["id"] + ": base"):
            E.open_base(X, args.base_blend)
        cards = render_cards(args.cut_out)
        imps = render_impostors(E, args.cut_out)   # fix 14
        if getattr(args, "gates", None):
            import meshy_gates  # noqa: E402
            with X.step(sec["id"] + ": gates"):
                meshy_gates.add_gates(X, args.gates, dict(
                    log=E.log, fit=lambda: E.fit_textures(X, float(args.tex_budget_mb), getattr(X, "near_meshes", set()))))
        with X.step(sec["id"] + ": cut"):
            info = cut_section(E, X, cut, sec, args, cards, imps)
        bad = E.guard_scene()
        if bad:
            for b in bad[:40]:
                log("GUARD", b)
            raise RuntimeError("guard: %d problems (first: %s)" % (len(bad), bad[0]))
        path = os.path.join(args.cut_out, "walk-%s.glb" % sec["id"])
        with X.step(sec["id"] + ": export"):
            E.write_glb(path)
        rep = section_report(E, X, path, info)
        if getattr(args, "cut_stills", False):
            with X.step(sec["id"] + ": stills"):
                rep["stills"] = seam_stills(cut, sec, args.cut_out)
        with X.step(sec["id"] + ": decode"):
            rep["decoded"] = decode_collision(path)
        rep["timings_s"] = X.steps
        with open(os.path.join(args.cut_out, sec["id"] + "_report.json"), "w", encoding="utf-8") as fh:
            json.dump(rep, fh, indent=1, default=str)
        log("SECTION", sec["id"], rep["bytes"], "B", rep["triangles_loaded"], "tris", rep["draw_calls"], "draws",
            rep["texture_gpu_mb"], "MB gpu", rep["collision"]["tris"], "coll tris")
        summary["sections"].append({k: rep[k] for k in ("section", "file", "bytes", "triangles_loaded", "draw_calls",
                                                         "texture_gpu_mb", "images", "lights", "spawns", "portals")}
                                   | dict(collision_tris=rep["collision"]["tris"], in_view_max=rep["in_view_facing"]["max_tris"]))
    with open(os.path.join(args.cut_out, "cut_report.json"), "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=1)
    log("WALK_CUT_DONE", len(secs), "sections")
