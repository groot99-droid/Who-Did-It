"""The HollowMere village cut: the plan of every section file, in plain Python (no Blender).

`walk_areas/village_cut.json` holds the cut (six sections, seven seams, 28 barrier stretches) as fields; it is the
design of 2026-11-19 (repair rounds 3 and 4, rated READY by its critic) written out. This module reads it and works
out, without Blender, everything the section writer (`meshy_walk_cut.py`) places:

  * the seam nodes: each seam's two portal rows and arrival spawns, by the contract's rule (docs/walk-areas.md,
    section 6): rows 0.45 m in front of the seam line, arrivals 1.65 m inside it, points at most 1.8 m apart;
  * the barrier pieces: each new stretch laid on its own from its first point, ending on a shortened piece, never
    through a tree trunk (the piece stops at the trunk's shell and the next one starts beyond it);
  * the collision walls of each section's edge: a tall plane on every edge of the polygon, an inner plane 0.28 m
    inside it where a drystone wall stands on the edge (so the walker never puts the camera into the stone), and a
    box over every fence or boulder line laid on the section's own side;
  * which objects of the export-ready village each section carries, and how (whole objects, never clipped).

The numbers come from the design and the contract; each is named where it is used.
"""

from __future__ import annotations

import json
import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
CUT_JSON = os.path.join(HERE, "walk_areas", "village_cut.json")
FORMAT = "village-cut/1"

# docs/walk-areas.md, section 6
PORTAL_TO_WALL = 0.45
ARRIVAL_INSIDE = 1.65
GAP_MAX = 1.8
END_GAP_MAX = 1.0
ONE_POINT_MAX_W = 2.0
# the closed edge (section 4): a ray 0.5 m inside the edge must meet a wall 0.2 to 0.8 m away; a drystone wall's
# collision face stands this far inside the edge (the stone's face is 0.395 m inside, so the camera keeps clear of it)
DRYSTONE_INSET = 0.28
WALL_LO, WALL_HI = -30.0, 90.0   # the edge planes reach as high and as low as today's bounds quads
TRUNK_R = 0.5                    # a trunk's collision shell, when the tree gives no better figure (build list, step 6)
SECTION_RE = re.compile(r"^village_[a-z][a-z0-9_]*$")
SEAM_KINDS = ("gate", "level_crossing", "footbridge", "lychgate", "stile", "cutting", "belt_gate")

TREE_CATS = ("trees_near", "trees_far")
BUILT_CATS = ("buildings", "vehicles", "props", "misc")
WALL_CATS = ("walls_fences_gates",)
GROUND_CATS = ("terrain", "water_ice")


# ------------------------------------------------------------------------------------------------ reading

def load(path: str = CUT_JSON) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def sections_by_id(cut: dict) -> dict:
    return {s["id"]: s for s in cut["sections"]}


def validate(cut: dict) -> list:
    """What is wrong with a cut, as sentences (empty when nothing is)."""
    bad = []
    if cut.get("format") != FORMAT:
        bad.append("format is %r, not %r" % (cut.get("format"), FORMAT))
    S = sections_by_id(cut)
    if len(S) != len(cut["sections"]):
        bad.append("a section id is used twice")
    for s in cut["sections"]:
        if not SECTION_RE.match(s["id"]) or s["id"] != "village_" + s["key"]:
            bad.append("%s: a section id is village_<key>" % s["id"])
        if len(s["polygon"]) < 3:
            bad.append("%s: the polygon has fewer than three points" % s["id"])
        if poly_area(s["polygon"]) <= 0:
            bad.append("%s: the polygon does not run counter-clockwise" % s["id"])
    if cut.get("hub") not in S:
        bad.append("the hub %r is not a section" % cut.get("hub"))
    ids = set()
    for m in cut["seams"]:
        if m["id"] in ids:
            bad.append("seam %s twice" % m["id"])
        ids.add(m["id"])
        if m["a"] not in S or m["b"] not in S or m["a"] == m["b"]:
            bad.append("seam %s: sides %s and %s" % (m["id"], m["a"], m["b"]))
            continue
        if m["kind"] not in SEAM_KINDS:
            bad.append("seam %s: kind %s" % (m["id"], m["kind"]))
        c, n, _t = seam_frame(m)
        for side, sign in (("a", -1.0), ("b", 1.0)):
            sid = m[side]
            p = (c[0] + sign * 1.0 * n[0], c[1] + sign * 1.0 * n[1])
            if not poly_contains(S[sid]["polygon"], *p):
                bad.append("seam %s: 1 m on side %s of the line is not in %s" % (m["id"], side, sid))
            if edge_dist(S[sid]["polygon"], *c) > 1e-6:
                bad.append("seam %s: its point is not on the edge of %s" % (m["id"], sid))
    for b in cut["barriers"]:
        for sid in b["sections"]:
            if sid not in S:
                bad.append("barrier %s: unknown section %s" % (b["id"], sid))
                continue
            for p in b["line"]:
                if edge_dist(S[sid]["polygon"], *p) > 1e-6:
                    bad.append("barrier %s: the point %s is not on the edge of %s" % (b["id"], p, sid))
    return bad


# ------------------------------------------------------------------------------------------------ plane geometry

def poly_area(poly) -> float:
    return 0.5 * sum(poly[k][0] * poly[(k + 1) % len(poly)][1] - poly[(k + 1) % len(poly)][0] * poly[k][1]
                     for k in range(len(poly)))


def poly_contains(poly, x: float, y: float) -> bool:
    inside = False
    n = len(poly)
    for k in range(n):
        (x1, y1), (x2, y2) = poly[k], poly[(k + 1) % n]
        if (y1 > y) != (y2 > y):
            xc = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if xc > x:
                inside = not inside
    return inside


def seg_dist(px, py, ax, ay, bx, by) -> float:
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 < 1e-18 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def edge_dist(poly, x, y) -> float:
    n = len(poly)
    return min(seg_dist(x, y, *poly[k], *poly[(k + 1) % n]) for k in range(n))


def poly_dist(poly, x, y) -> float:
    """0 inside the polygon, else the distance to it."""
    return 0.0 if poly_contains(poly, x, y) else edge_dist(poly, x, y)


def _segs_cross(a, b, c, d) -> bool:
    def orient(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def rect_poly_dist(poly, lo, hi) -> float:
    """The plan distance between a box (lo, hi: x, y at least) and a polygon: 0 when they touch or overlap."""
    x0, y0, x1, y1 = lo[0], lo[1], hi[0], hi[1]
    rect = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    if any(poly_contains(poly, x, y) for x, y in rect):
        return 0.0
    if any(x0 <= x <= x1 and y0 <= y <= y1 for x, y in poly):
        return 0.0
    n = len(poly)
    for k in range(n):
        for j in range(4):
            if _segs_cross(poly[k], poly[(k + 1) % n], rect[j], rect[(j + 1) % 4]):
                return 0.0
    best = math.inf
    for k in range(n):
        a, b = poly[k], poly[(k + 1) % n]
        for p in rect:
            best = min(best, seg_dist(p[0], p[1], *a, *b))
        for p in (a,):
            dx = max(x0 - p[0], 0.0, p[0] - x1)
            dy = max(y0 - p[1], 0.0, p[1] - y1)
            best = min(best, math.hypot(dx, dy))
    return best


def rect_point_dist(lo, hi, x, y) -> float:
    return math.hypot(max(lo[0] - x, 0.0, x - hi[0]), max(lo[1] - y, 0.0, y - hi[1]))


# ------------------------------------------------------------------------------------------------ seams

def seam_frame(seam: dict):
    """The seam's point on its line, the unit normal from side a to side b, and the unit tangent along the row (the
    direction in which the points are numbered: the normal turned a quarter to the left)."""
    th = math.radians(seam["normal_deg"])
    n = (round(math.cos(th), 12), round(math.sin(th), 12))
    t = (-n[1], n[0])
    return (float(seam["at"][0]), float(seam["at"][1])), n, t


def row_count(width: float) -> int:
    """Points in a row: one for an opening up to 2 m wide, else the fewest whose even spacing (width / count) is at
    most 1.8 m with the end points at most 1.0 m from the ends."""
    if width <= ONE_POINT_MAX_W + 1e-9:
        return 1
    n = 2
    while width / n > GAP_MAX + 1e-9 or width / (2 * n) > END_GAP_MAX + 1e-9:
        n += 1
    return n


def seam_nodes(seam: dict, sections: dict, scene: str = "overworld") -> dict:
    """{side: {"section", "portals": [...], "arrivals": [...]}} for one seam. Positions are plan (x, y) in village
    coordinates; facing_deg is counter-clockwise from east (the exporter's wdi_facing_deg)."""
    c, n, t = seam_frame(seam)
    w = float(seam["width_m"])
    count = row_count(w)
    step = w / count
    out = {}
    normal_deg = math.degrees(math.atan2(n[1], n[0]))
    for side, other, sign in (("a", "b", -1.0), ("b", "a", 1.0)):
        sec = sections[seam[side]]
        portals, arrivals = [], []
        for k in range(1, count + 1):
            lat = (k - (count + 1) / 2.0) * step
            bx, by = c[0] + t[0] * lat, c[1] + t[1] * lat
            px, py = bx + sign * PORTAL_TO_WALL * n[0], by + sign * PORTAL_TO_WALL * n[1]
            ax, ay = bx + sign * ARRIVAL_INSIDE * n[0], by + sign * ARRIVAL_INSIDE * n[1]
            pid = "seam_%s_%s_%d" % (seam["id"], side, k)
            portals.append(dict(
                name="Portal_" + pid, xy=(round(px, 4), round(py, 4)), n=k,
                facing_deg=(normal_deg if side == "a" else normal_deg + 180.0) % 360.0,
                extras=dict(to=scene, toSpawn="seam_%s_%s_%d" % (seam["id"], other, k), kind="gate", wdi_portal_id=pid,
                            wdi_seam=seam["id"], wdi_seam_kind=seam["kind"], wdi_width_m=w)))
            face = (normal_deg + 180.0) % 360.0 if side == "a" else normal_deg % 360.0
            arrivals.append(dict(
                name="Spawn_%s_seam_%s_%s_%d" % (scene, seam["id"], side, k), xy=(round(ax, 4), round(ay, 4)), n=k,
                facing_deg=face,
                extras=dict(wdi_spawn="%s, arrival %d" % (seam["name"], k), wdi_district=sec["name"], wdi_picker=False,
                            wdi_facing_deg=round(((face + 180.0) % 360.0) - 180.0, 3), wdi_seam=seam["id"])))
        out[side] = dict(section=sec["id"], portals=portals, arrivals=arrivals)
    return out


def all_seam_nodes(cut: dict) -> dict:
    S = sections_by_id(cut)
    return {m["id"]: seam_nodes(m, S, cut.get("scene", "overworld")) for m in cut["seams"]}


def gate_points(cut: dict, section_id: str) -> list:
    """Where a player stands at each crossing of this section's seams, in both files: every portal point and arrival
    of both sides, with the way they face. The gate rules (near meshes, rocks, built things, ground images) are
    measured from these."""
    pts = []
    for sid, sides in all_seam_nodes(cut).items():
        seam = next(m for m in cut["seams"] if m["id"] == sid)
        if section_id not in (seam["a"], seam["b"]):
            continue
        for side in ("a", "b"):
            for p in sides[side]["portals"] + sides[side]["arrivals"]:
                pts.append(dict(seam=sid, xy=p["xy"], facing_deg=p["facing_deg"]))
    return pts


def in_lens(pt: dict, lo, hi, reach: float, half_deg: float) -> bool:
    """A box is in front of a gate point: within `reach` metres of it in plan, and inside its lens (half_deg either
    side of its facing, widened by the box's own angular size)."""
    x, y = pt["xy"]
    d = rect_point_dist(lo, hi, x, y)
    if d > reach:
        return False
    if d < 1e-6:
        return True
    cx, cy = (lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0
    r = 0.5 * math.hypot(hi[0] - lo[0], hi[1] - lo[1])
    dc = math.hypot(cx - x, cy - y)
    ang = math.degrees(math.atan2(cy - y, cx - x))
    off = abs(((ang - pt["facing_deg"]) + 180.0) % 360.0 - 180.0)
    widen = math.degrees(math.asin(min(1.0, r / dc))) if dc > 1e-6 else 180.0
    return off <= half_deg + widen


# ------------------------------------------------------------------------------------------------ barriers

def _line_frame(line):
    (x0, y0), (x1, y1) = line
    L = math.hypot(x1 - x0, y1 - y0)
    u = ((x1 - x0) / L, (y1 - y0) / L)
    return (x0, y0), u, L


def lay(length: float, piece: float, blocked=()) -> list:
    """Pieces of `piece` metres laid from 0 along a stretch of `length`, each run between blocked intervals laid on its
    own and ending on a shortened piece. Returns (start, end) along the stretch. A run shorter than 5 cm is skipped."""
    free, s = [], 0.0
    for b0, b1 in sorted((max(0.0, a), min(length, b)) for a, b in blocked if b > 0 and a < length):
        if b0 > s:
            free.append((s, b0))
        s = max(s, b1)
    if s < length:
        free.append((s, length))
    out = []
    for f0, f1 in free:
        if f1 - f0 < 0.05:
            continue
        k = max(1, int(math.ceil((f1 - f0) / piece - 1e-6)))
        for j in range(k):
            a = f0 + j * piece
            out.append((a, min(f1, a + piece)))
    return out


def barrier_pieces(cut: dict, models: dict, trunks=()) -> list:
    """Every new piece of every barrier stretch. `models` gives each model's (length along the wall, depth across
    it) in metres; `trunks` is [(name, x, y, radius)]. A piece of a wall, a fence or a rock line never runs through a
    trunk: the stretch is laid in runs between them, so the trunk's shell closes the gap (build list, step 6)."""
    S = sections_by_id(cut)
    out = []
    for b in cut["barriers"]:
        if b["kind"] in ("existing",):
            continue
        o, u, L = _line_frame(b["line"])
        yaw = math.degrees(math.atan2(u[1], u[0]))
        if b["kind"] in ("box_gate", "box_post"):
            out.append(dict(barrier=b["id"], kind=b["kind"], sections=b["sections"], a=b["line"][0], b=b["line"][1],
                            centre=((b["line"][0][0] + b["line"][1][0]) / 2, (b["line"][0][1] + b["line"][1][1]) / 2),
                            yaw_deg=yaw, length=L, scale=1.0, model=None, offset=0.0, side=None, blocked_by=[]))
            continue
        piece, depth = models[b["model"]]
        # which way "beside" lays a fence: wholly on the named section's side, its near face on the line
        nrm = (-u[1], u[0])
        offset = 0.0
        if b.get("lay") == "beside":
            probe = (o[0] + u[0] * L / 2 + nrm[0] * 1.0, o[1] + u[1] * L / 2 + nrm[1] * 1.0)
            sign = 1.0 if poly_contains(S[b["side"]]["polygon"], *probe) else -1.0
            offset = sign * depth / 2.0
        blocked, hit = [], []
        for name, tx, ty, r in trunks:
            rx, ry = tx - o[0], ty - o[1]
            s = rx * u[0] + ry * u[1]
            across = rx * nrm[0] + ry * nrm[1] - offset
            if -r <= s <= L + r and abs(across) < depth / 2.0 + r:
                blocked.append((s - r, s + r))
                hit.append(name)
        for k, (s0, s1) in enumerate(lay(L, piece, blocked)):
            m = (s0 + s1) / 2.0
            out.append(dict(barrier=b["id"], kind=b["kind"], sections=b["sections"], model=b["model"], index=k + 1,
                            centre=(o[0] + u[0] * m + nrm[0] * offset, o[1] + u[1] * m + nrm[1] * offset),
                            yaw_deg=yaw, length=s1 - s0, scale=(s1 - s0) / piece, offset=offset,
                            side=b.get("side"), along=(s0, s1), blocked_by=hit))
    return out


# ------------------------------------------------------------------------------------------------ the edge

def edge_walls(cut: dict, section_id: str, models: dict) -> list:
    """The collision walls of a section's edge: [{"a": (x, y), "b": (x, y), "inset": m, "why": ...}], and
    [{"box": (x0, y0, x1, y1) in the line's frame ...}] for the fences and boulder lines on this section's own side.
    Every edge of the polygon gets a tall plane on the line; every stretch of drystone wall on the edge gets a second
    plane DRYSTONE_INSET inside it."""
    sec = sections_by_id(cut)[section_id]
    P = sec["polygon"]
    walls, boxes = [], []
    n = len(P)
    for k in range(n):
        a, b = P[k], P[(k + 1) % n]
        walls.append(dict(a=tuple(a), b=tuple(b), inset=0.0, why="edge"))
    for bar in cut["barriers"]:
        if section_id not in bar["sections"]:
            continue
        o, u, L = _line_frame(bar["line"])
        nrm = (-u[1], u[0])
        mid = (o[0] + u[0] * L / 2, o[1] + u[1] * L / 2)
        inward = 1.0 if poly_contains(P, mid[0] + nrm[0] * 0.5, mid[1] + nrm[1] * 0.5) else -1.0
        if bar["kind"] == "drystone_wall":
            walls.append(dict(a=tuple(bar["line"][0]), b=tuple(bar["line"][1]), inset=DRYSTONE_INSET * inward,
                              nrm=nrm, why=bar["id"]))
        elif bar["kind"] in ("fence", "rock_line"):
            piece, depth = models[bar["model"]]
            if bar["kind"] == "fence":
                if bar["side"] != section_id:
                    continue
                lo_n, hi_n = (0.0, depth) if inward > 0 else (-depth, 0.0)
            else:
                lo_n, hi_n = -depth / 2.0, depth / 2.0
            boxes.append(dict(o=o, u=u, nrm=nrm, s=(0.0, L), n=(lo_n, hi_n), why=bar["id"]))
    return dict(walls=walls, boxes=boxes)


# ------------------------------------------------------------------------------------------------ what a file holds

def tile_of(name: str):
    """The ground tile a terrain piece belongs to: HM_Ground_A0_00_01 -> A0_00, HM_GroundPath_A0_00 -> A0_00,
    HM_GroundSnow_B1_00 -> B1_00, HM_Ground_C_12 -> C. None for anything else."""
    m = re.match(r"^HM_Ground(?:Path|Snow)?_([A-Z][0-9]?(?:_[0-9]{2})?)(?:_[0-9]{2})?$", name)
    if not m:
        return None
    t = m.group(1)
    return "C" if t.startswith("C") else t


def plan_section(cut: dict, section_id: str, inv: list) -> dict:
    """What one section file holds: {object name: tier}. `inv` is the export-ready village's objects as dicts with
    name, cat (the exporter's category), lo, hi (world box), loc (origin), tris. Tiers:
      full        as exported for the single file (own objects, the near band, gate rules, walls in the ring, cliffs)
      tree_near   a tree with its near mesh
      tree_far    a tree with its far mesh
      tree_card   a tree drawn as a card
      standin     a 5 % stand-in of a building, vehicle or prop (each its own node)
      ground      a ground piece or water plane with its images as exported
      ground_half the same with its images at half the side
    Objects left out are not listed."""
    sec = sections_by_id(cut)[section_id]
    P = sec["polygon"]
    half = float(cut.get("lens_half_deg", 56.6))
    pts = gate_points(cut, section_id)
    match = set(sec.get("gate_match", []))

    def gate(o, reach):
        return any(in_lens(p, o["lo"], o["hi"], reach, half) for p in pts)

    plan = {}
    tiles_full, tiles_any = set(), set()
    for o in inv:
        cat, name = o.get("cat"), o["name"]
        if cat in ("spawn", "portal", "light") or name.startswith(("HM_Collision", "Area_", "I_")):
            continue
        d = rect_poly_dist(P, o["lo"], o["hi"])
        if name.startswith("cliff_section"):
            if sec.get("cliffs", True) or d <= sec["ring_m"]:
                plan[name] = "full"
            continue
        if cat in TREE_CATS:
            x, y = o["loc"][0], o["loc"][1]
            dt = poly_dist(P, x, y)
            trunk = dict(lo=(x, y), hi=(x, y))
            if dt <= sec["near_m"] or gate(trunk, sec["gate_trees_m"]):
                plan[name] = "tree_near"
            elif dt <= sec["ring_m"]:
                plan[name] = "tree_far"
            elif dt <= sec["tree_cards_m"]:
                plan[name] = "tree_card"
            continue
        if cat in GROUND_CATS:
            if d <= sec["ground_m"]:
                plan[name] = "ground"
                t = tile_of(name)
                if t:
                    tiles_any.add(t)
                    if d <= sec["ring_m"] or gate(o, sec["gate_ground_m"]):
                        tiles_full.add(t)
                elif not (d <= sec["ring_m"] or gate(o, sec["gate_ground_m"])):
                    plan[name] = "ground_half"
            continue
        if cat == "rocks":
            if d <= sec["near_full_m"] or gate(o, sec["gate_rocks_m"]):
                plan[name] = "full"
            continue
        if cat in WALL_CATS:
            if d <= max(sec["near_full_m"], sec["ring_m"]) or gate(o, sec["gate_built_m"]) or name in match:
                plan[name] = "full"
            continue
        # buildings, vehicles, props and the small built pieces (rails, sleepers, the dock, lamp bulbs)
        if d <= sec["near_full_m"] or name in match or gate(o, sec["gate_built_m"]):
            plan[name] = "full"
        elif cat != "misc" and (d <= sec["ring_m"] or (sec.get("landmarks") and o.get("tris", 0) >= 5000)):
            plan[name] = "standin"
    # a tile's path piece and its snow overlay travel with it (far_snow: to ground_m, not only inside the ring)
    for o in inv:
        t = tile_of(o["name"])
        if t is None:
            continue
        if t in tiles_any:
            if o["name"].startswith("HM_GroundSnow_") and not sec.get("far_snow", True) and o["name"] not in plan:
                continue
            plan[o["name"]] = "ground" if t in tiles_full else "ground_half"
    return plan


def section_of_point(cut: dict, x: float, y: float):
    for s in cut["sections"]:
        if poly_contains(s["polygon"], x, y):
            return s["id"]
    return None


def polygon_region(poly) -> list:
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    return [min(xs), min(ys), max(xs), max(ys)]


def flat_polygon(poly) -> list:
    return [float(v) for p in poly for v in p]
