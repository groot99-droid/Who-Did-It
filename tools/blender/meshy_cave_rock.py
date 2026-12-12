"""The cave's rock: wall detail in the field, and the formations, fallen rock and breakdown that dress a section.

Plain Python with numpy, no Blender; meshy_cave_core.py calls it. Two parts:

- `detail` and `rubble`: terms added to the field you see (never to the walker's field, so the flood, the collision
  and every traversal check stay as they were): bedding ledges that follow each geology's dip, solution scallops on
  limestone, joints (two vertical sets per geology), and a rubble edge where the floor meets the wall. Below 1.8 m a
  term only takes rock away (the old builder's wall rule, noise_term): the walker, held by the smooth collision wall,
  never meets rock you cannot see. The rubble stays under RUBBLE_MAX, below the walker's step.
- `decor`: formations placed by geology on the section's own floors, roofs and walls: stalactites in clusters, from
  straws to large, stalagmites under them, columns where the two meet, flowstone curtains, rimstone pools, crystals,
  icicles, breakdown blocks and fallen rocks. Anything you could bump into above STEP_FREE stands at least COLLIDE_MIN
  tall, with a collision proxy and a flood solid; nothing stands on a route, in a zone, by a seam, a spawn, a portal,
  a drop, a guard or a bridge; hanging things end DECOR_HEAD above the floor under them. Pieces are placed by the
  walker's columns but laid on the rock you see (the shell's field: `seen_hit`): wall sheets, bosses, crusts and wall
  crystals march to the seen wall with their open rim RIM_BURY into it, roof crystals and helictites start in the seen
  roof, loose rock sits on the seen floor, a hanging piece whose root would not reach the seen roof is left out, and a
  last guard (`off_shell`) drops anything that still stands off the field.
- `decor_gaps` (ShellIndex, piece_gaps, gap_report): each piece's distance off the meshed shell, the check that no
  piece floats (the core's report `formations.decor.shell_gap`; a floating piece is a problem).

Geometry stays repeatable: integer hashing and splitmix64 only, no sin, exp, log or fractional power in a geometry
path, positions rounded by the core to 1e-5 m.
"""

from __future__ import annotations

import numpy as np

import meshy_cave_forms as forms

# ---------------------------------------------------------------- the geologies

# Per geology: dip [dz/dx, dz/dy] of the beds, ledge (m, the beds' step), scallop (m, the dimples' depth), joints
# ([[ux, uy] strike of the first set, spacing m, depth m]; a second set runs square to it at 1.7 times the spacing),
# rubble (m, the floor edge's height) and decor (each formation kind's weight; 1 is limestone's).
ROCK = {
    "limestone": {"dip": [0.07, 0.025], "ledge": 0.075, "scallop": 0.06, "joints": [[0.8, 0.6], 3.4, 0.09],
                  "rubble": 0.2, "decor": {"stalactite": 1.0, "stalagmite": 1.0, "column": 1.0, "curtain": 1.0,
                                           "rimstone": 1.0, "blocks": 0.5, "rocks": 1.0, "sheet": 0.8, "shelf": 0.4, "boss": 0.6, "crust": 0.7, "helictite": 0.5}},
    "flowstone": {"dip": [0.02, 0.01], "ledge": 0.03, "scallop": 0.02, "joints": [[0.7, 0.71], 4.5, 0.05],
                  "rubble": 0.12, "decor": {"stalactite": 1.6, "stalagmite": 1.4, "column": 1.5, "curtain": 1.8,
                                            "rimstone": 1.8, "blocks": 0.2, "rocks": 0.5, "sheet": 1.6, "shelf": 1.0, "boss": 0.5, "crust": 1.0, "helictite": 0.8}},
    "breakdown": {"dip": [0.05, 0.05], "ledge": 0.05, "scallop": 0.0, "joints": [[0.6, 0.8], 2.2, 0.14],
                  "rubble": 0.28, "decor": {"stalactite": 0.3, "stalagmite": 0.25, "column": 0.2, "curtain": 0.2,
                                            "rimstone": 0.1, "blocks": 2.0, "rocks": 2.2, "sheet": 0.1, "shelf": 0.0, "boss": 0.9, "crust": 0.8}},
    "gypsum": {"dip": [0.03, 0.0], "ledge": 0.05, "scallop": 0.0, "joints": [[1.0, 0.0], 3.0, 0.07],
               "rubble": 0.16, "decor": {"stalactite": 0.25, "stalagmite": 0.2, "crystal": 0.8, "curtain": 0.2,
                                         "blocks": 0.6, "rocks": 1.0, "sheet": 0.2, "boss": 0.3, "crust": 0.8, "flower": 1.1}},
    "lakeclay": {"dip": [0.02, 0.0], "ledge": 0.04, "scallop": 0.0, "joints": [[0.9, 0.44], 4.0, 0.05],
                 "rubble": 0.15, "decor": {"stalactite": 0.8, "stalagmite": 0.8, "column": 0.6, "curtain": 0.45,
                                           "rimstone": 0.8, "blocks": 0.8, "rocks": 1.4, "sheet": 0.6, "shelf": 0.3, "boss": 0.5, "crust": 0.8, "helictite": 0.3}},
    "ice": {"dip": [0.0, 0.0], "ledge": 0.02, "scallop": 0.0, "joints": [[1.0, 0.0], 5.0, 0.03], "rubble": 0.1,
            "decor": {"icicle": 1.6, "blocks": 0.3, "rocks": 0.5, "sheet": 0.8, "boss": 0.3, "crust": 0.8}},
    "slate": {"dip": [0.35, 0.12], "ledge": 0.06, "scallop": 0.0, "joints": [[0.3, 0.95], 1.8, 0.12],
              "rubble": 0.24, "decor": {"stalactite": 0.15, "stalagmite": 0.1, "blocks": 1.2, "rocks": 1.6, "sheet": 1.4, "shelf": 1.3, "boss": 1.4, "crust": 1.3, "helictite": 0.4}},
    "skarn": {"dip": [0.12, 0.2], "ledge": 0.05, "scallop": 0.0, "joints": [[0.5, 0.87], 2.6, 0.1], "rubble": 0.2,
              "decor": {"stalactite": 0.3, "stalagmite": 0.2, "crystal": 2.2, "blocks": 0.9, "rocks": 1.2, "sheet": 1.3, "shelf": 1.0, "boss": 1.5, "crust": 1.3, "flower": 0.5, "helictite": 0.5}},
    "granite": {"dip": [0.0, 0.0], "ledge": 0.0, "scallop": 0.0, "joints": [[0.95, 0.3], 2.4, 0.13], "rubble": 0.24,
                "decor": {"stalactite": 0.05, "blocks": 1.4, "rocks": 1.5, "sheet": 0.1, "boss": 0.7, "crust": 0.7}},
    "flooded": {"dip": [0.04, 0.02], "ledge": 0.05, "scallop": 0.05, "joints": [[0.8, 0.6], 3.4, 0.07],
                "rubble": 0.14, "decor": {"stalactite": 0.7, "stalagmite": 0.4, "column": 0.4, "curtain": 0.5,
                                          "rimstone": 0.3, "blocks": 0.4, "rocks": 0.8, "sheet": 0.6, "shelf": 0.4, "boss": 0.4, "crust": 0.7, "helictite": 0.3}},
}
PLAIN = {"dip": [0.0, 0.0], "ledge": 0.0, "scallop": 0.0, "joints": [[1.0, 0.0], 4.0, 0.0], "rubble": 0.0,
         "decor": {}}
DECOR_KINDS = ("stalactite", "stalagmite", "column", "curtain", "rimstone", "crystal", "icicle", "blocks", "rocks", "sheet",
               "shelf", "boss", "crust", "flower", "helictite")

# The formations' tags in the core's form_kind (0 to 3 are the hand-placed features'; 10 to 12 the guards', bridges'
# and seam walls' proxies).
TAG = {"stalactite": 0, "stalagmite": 1, "column": 2, "block": 3, "straw": 5, "curtain": 6, "rimstone": 7,
       "crystal": 8, "icicle": 9, "rock": 13, "pool": 14, "helictite": 15, "flower": 16, "sheet": 17, "shelf": 18,
       "boss": 19, "crust": 20}
WALL_KINDS = ("sheet", "shelf", "boss", "crust", "crystal", "flower", "helictite")   # wall-mounted: no collision
OPEN_KINDS = ("sheet", "shelf", "boss", "crust")   # open sheets: their rim must be in the rock
WATER_KINDS = ("pool",)   # a pool's water stands in its rim dam, over the floor by design: not measured

SCALLOP_M = 0.6     # metres between scallops (feature points of a jittered lattice)
RUBBLE_MAX = 0.3    # the rubble edge never stands higher than this: the walker steps over it (STEP is 0.35)
RUBBLE_REACH = 0.55  # metres out from the wall's foot the rubble reaches
LOW = (1.8, 0.8)    # below LOW[0] a term only takes rock away; it is fully on LOW[1] higher
STEP_FREE = 0.3     # a floor item at most this tall has no collision (the walker steps over it)
COLLIDE_MIN = 0.5   # a floor item taller than STEP_FREE stands at least this tall, with collision
DECOR_HEAD = 2.3    # hanging things end at least this far above the floor under them (the walker is 1.75 m)
SEAM_KEEP = 1.5     # metres from a seam plane, a spawn, a portal or an arrival nothing is placed
ROUTE_KEEP = 0.9    # metres from a route's centre line (beyond the clear core's half width) no floor item stands
ZONE_KEEP = 1.0     # metres round a traversal zone's box nothing is placed
SOLID_TOP = 2.6     # a collision item's flood solid reaches this far above its floor: nothing stands on it
SHOWPIECES = {"gallery": 5, "well": 5, "domes": 6, "white": 5}   # large formations per big chamber (section key)
SHOW_SEQ = {"default": ["chandelier", "drape", "column", "cascade", "forest"],
            "white": ["blades", "flowers", "chandelier", "blades", "drape"],
            "well": ["cascade", "drape", "column", "forest", "chandelier"]}
NARROW_WALL = 1.3   # metres: a spot this near a wall is in a narrow place (a passage, a chamber's edge)
# What a narrow place's small formations weigh where the rock is poor in them (under NARROW_POOR: the slate and the
# skarn of the Spar Maze and the Killas Rift weigh a tenth of limestone's, so those passages stood almost bare): small
# stalagmites, straws and stalactites and loose rock, which keep their own spacing rules (the route's clear core,
# ROUTE_KEEP for a tall one, a quarter metre for a small one) and so only stand where they leave the core clear
NARROW_MIN = {"stalagmite": 6.0, "stalactite": 1.5, "rocks": 2.5}
NARROW_POOR = 0.5
RIM_BURY = 0.07    # metres: a wall sheet's open rim lies this deep in the rock you see
ROOT_IN = 0.24     # metres: a hanging piece's root is 0.3 m into the walker's roof; the roof you see may be this higher
RIM_GUARD = 0.04   # metres: an open rim's every vertex this deep in the field (the mesh sits up to ~3 cm off it)
SEAT_TOL = 0.01    # metres: a piece must reach this near the rock you see (the field)
SEEN_STEP = 0.04    # metres between the samples of the seen field when a piece is laid on the shell
SNUG_KEEP = 0.1    # metres from the clear core a small (step-free, collision-free) item may stand in such a place


def profile(name, geo=None):
    """The rock profile of a geology: ROCK's row (PLAIN for one it does not know), overridden by the network's
    geology "rock" object."""
    base = ROCK.get(name, PLAIN)
    out = {k: (dict(v) if isinstance(v, dict) else v) for k, v in base.items()}
    over = (geo or {}).get("rock") or {}
    for k, v in over.items():
        if k == "decor":
            out["decor"].update(v)
        else:
            out[k] = v
    return out


# ---------------------------------------------------------------- hashing (as the core's, standalone)

_P1, _P2, _P3 = np.uint64(0x9E3779B97F4A7C15), np.uint64(0xC2B2AE3D27D4EB4F), np.uint64(0x165667B19E3779F9)
_M1, _M2 = np.uint64(0xBF58476D1CE4E5B9), np.uint64(0x94D049BB133111EB)
M64 = (1 << 64) - 1


def hash3(i, j, k, seed):
    """A number in [0, 1) per integer triple."""
    with np.errstate(over="ignore"):
        h = (np.asarray(i, np.int64).astype(np.uint64) * _P1) ^ (np.asarray(j, np.int64).astype(np.uint64) * _P2)
        h = h ^ (np.asarray(k, np.int64).astype(np.uint64) * _P3) ^ np.uint64(seed & M64)
        h = h ^ (h >> np.uint64(30))
        h = h * _M1
        h = h ^ (h >> np.uint64(27))
        h = h * _M2
        h = h ^ (h >> np.uint64(31))
    return (h >> np.uint64(11)).astype(np.float64) * (2.0 ** -53)


def frac(a):
    return a - np.floor(a)


# ---------------------------------------------------------------- the field terms


def scallops(X, Y, Z, seed, s=SCALLOP_M):
    """Solution scallops: 1 at a dimple's centre, 0 on the sharp ridges between, from the nearest feature point of a
    jittered lattice (cell s, each feature within the middle 60 % of its cell, the 2 x 2 x 2 nearest cells read).
    The features are hashed once per cell of the points' box when it is small (a block), else per point."""
    fx, fy, fz = X / s, Y / s, Z / s
    i0, j0, k0 = np.floor(fx - 0.5), np.floor(fy - 0.5), np.floor(fz - 0.5)
    lo = [int(np.min(a)) for a in (i0, j0, k0)]
    span = [int(np.max(a)) - l_ + 2 for a, l_ in zip((i0, j0, k0), lo)]
    table = None
    if span[0] * span[1] * span[2] <= 65536:
        K, J, I = np.meshgrid(np.arange(span[2]) + lo[2], np.arange(span[1]) + lo[1], np.arange(span[0]) + lo[0],
                              indexing="ij")
        table = [hash3(I, J, K, seed + q) for q in range(3)]
    best = None
    for di in (0.0, 1.0):
        for dj in (0.0, 1.0):
            for dk in (0.0, 1.0):
                i, j, k = i0 + di, j0 + dj, k0 + dk
                if table is not None:
                    ix = (i - lo[0]).astype(np.int64)
                    iy = (j - lo[1]).astype(np.int64)
                    iz = (k - lo[2]).astype(np.int64)
                    hx, hy, hz = (t[iz, iy, ix] for t in table)
                else:
                    ii, jj, kk = np.broadcast_arrays(i, j, k)
                    hx, hy, hz = (hash3(ii, jj, kk, seed + q) for q in range(3))
                dx = fx - (i + 0.2 + 0.6 * hx)
                dy = fy - (j + 0.2 + 0.6 * hy)
                dz = fz - (k + 0.2 + 0.6 * hz)
                d2 = dx * dx + dy * dy + dz * dz
                best = d2 if best is None else np.minimum(best, d2)
    return np.clip(1.0 - best / 0.36, 0.0, 1.0)


def ledges(X, Y, Z, thick, dip, warp):
    """The beds' face across a bed, in [-1, 1]: recessed (+, air) towards a bed's top, standing out (-, rock) at its
    foot, with a sharp step between (the bed above overhangs the one below). The beds dip by `dip` and wander by
    `warp` metres. Each bed has its own strength (0.35 to 1.5 of the nominal), so the beds do not read as a grid, and
    the bed boundaries wander by a further, slower warp."""
    zt = (Z - dip[0] * X - dip[1] * Y + 3.5 * warp) / thick
    k = np.floor(zt)
    f = zt - k
    p = np.where(f < 0.85, f / 0.85, (1.0 - f) / 0.15)
    amp = 0.35 + 1.15 * hash3(k.astype(np.int64), 0, 0, 913)
    return (2.0 * p - 1.0) * amp


def joints(X, Y, strike, spacing, warp):
    """Two sets of vertical joints: a V groove 0.36 m wide, 1 on a joint's plane, 0 away from it. Each joint of a set
    sits off its nominal place by up to 0.45 of the spacing and a third are missing, so they are not a grid."""
    ux, uy = strike
    n = float(np.sqrt(ux * ux + uy * uy)) or 1.0
    ux, uy = ux / n, uy / n
    out = 0.0
    for si, ((ax, ay), sp, w) in enumerate((((ux, uy), spacing, 1.0), ((-uy, ux), 1.7 * spacing, 0.7))):
        s = (X * ax + Y * ay + warp) / sp
        j0 = np.floor(s).astype(np.int64)
        best = 1e9
        for dj in (-1, 0, 1):
            j = j0 + dj
            pos = j + 0.5 + 0.9 * (hash3(j, si, 1, 377) - 0.5)
            alive = hash3(j, si, 2, 377) > 0.33
            d = np.where(alive, np.abs(s - pos) * sp, 1e9)
            best = np.minimum(best, d)
        q = np.clip(1.0 - best / 0.18, 0.0, 1.0)
        out = np.maximum(out, w * q * q)
    return out


def low_rule(D, v):
    """Below LOW[0] a term only takes rock away; it may add rock fully LOW[1] higher (noise_term's rule)."""
    t = np.clip((v - LOW[0]) / LOW[1], 0.0, 1.0)
    return np.maximum(D, 0.0) + t * np.minimum(D, 0.0)


def detail(c, v, rk, bed):
    """The wall detail of one primitive (rock profile rk, bedding [thickness, step]) at the points of c, v metres
    above its floor: + is air. Zero in the walker's field."""
    if c.collision or c.walls or rk is None:
        return 0.0
    D = 0.0
    warp = 0.12 * c.nb
    if rk.get("ledge", 0.0) > 0:
        thick = float(bed[0]) if bed and bed[0] > 0 else 0.6
        D = D + rk["ledge"] * ledges(c.X, c.Y, c.Z, thick, rk.get("dip", (0.0, 0.0)), warp)
    if rk.get("scallop", 0.0) > 0:
        if getattr(c, "_scal", None) is None:
            c._scal = scallops(c.X, c.Y, c.Z, getattr(c, "seed", 1) * 31 + 7)
        D = D + rk["scallop"] * c._scal
    jt = rk.get("joints")
    if jt and jt[2] > 0:
        D = D + jt[2] * (0.6 + 0.4 * c.nb) * joints(c.X, c.Y, jt[0], float(jt[1]), 3.0 * warp)
    if isinstance(D, float):
        return 0.0
    return low_rule(D, v)


def rubble(c, wall, rk):
    """The rubble edge's height (m) at the points of c: up to rk["rubble"] (at most RUBBLE_MAX) where the wall's
    foot is within RUBBLE_REACH, patchy by the lump noise. Zero in the walker's field."""
    if c.collision or c.walls or rk is None or rk.get("rubble", 0.0) <= 0:
        return 0.0
    near = np.clip(1.0 - wall / RUBBLE_REACH, 0.0, 1.0)
    lump = np.clip(0.3 + 1.1 * c.n, 0.0, 1.0)
    return min(float(rk["rubble"]), RUBBLE_MAX) * near * near * lump


# ---------------------------------------------------------------- meshes (no trig: rings from square roots)

_S3, _S2 = float(np.sqrt(3.0)), float(np.sqrt(0.5))
RINGS = {
    5: [(1.0, 0.0), (0.30901699437494745, 0.9510565162951535), (-0.8090169943749475, 0.5877852522924731),
        (-0.8090169943749475, -0.5877852522924731), (0.30901699437494745, -0.9510565162951535)],
    6: [(1.0, 0.0), (0.5, 0.5 * _S3), (-0.5, 0.5 * _S3), (-1.0, 0.0), (-0.5, -0.5 * _S3), (0.5, -0.5 * _S3)],
    8: [(1.0, 0.0), (_S2, _S2), (0.0, 1.0), (-_S2, _S2), (-1.0, 0.0), (-_S2, -_S2), (0.0, -1.0), (_S2, -_S2)],
}
DIR8 = RINGS[8]


def lathe(rings, n, turn=(1.0, 0.0), wobble=None, tip=None, cap=False):
    """A closed tube: rings of (cx, cy, cz, r) round the vertical, n sides turned by (c, s), each vertex's radius
    times wobble[ring][side] when given; `tip` closes the last ring to a point, `cap` closes the first ring flat.
    Returns (V, F), wound outward."""
    ring = RINGS[n]
    rc, rs = turn
    V = []
    for i, (cx, cy, cz, r) in enumerate(rings):
        for k, (x, y) in enumerate(ring):
            rr = r * (wobble[i][k] if wobble is not None else 1.0)
            V.append((cx + rr * (x * rc - y * rs), cy + rr * (x * rs + y * rc), cz))
    F = []
    for i in range(len(rings) - 1):
        for k in range(n):
            a, b = i * n + k, i * n + (k + 1) % n
            c, d = a + n, b + n
            F += [(a, b, d), (a, d, c)]
    last = (len(rings) - 1) * n
    if tip is not None:
        t = len(V)
        V.append(tuple(tip))
        F += [(last + k, last + (k + 1) % n, t) for k in range(n)]
    if cap:
        t = len(V)
        V.append(tuple(rings[0][:3]))
        F += [(k, t, (k + 1) % n) for k in range(n)]
    V = np.array(V, dtype=np.float64)
    F = np.array(F, dtype=np.int64)
    # the faces are wound one way round by construction; the whole is turned outward by its signed volume
    a_, b_, d_ = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    if float(np.einsum("ij,ij->i", a_ - V[0], np.cross(b_ - V[0], d_ - V[0])).sum()) < 0:
        F = F[:, ::-1].copy()
    return V, F


def outward(V, F, centre=None):
    """Winds each triangle away from a centre (for convex pieces)."""
    c = V.mean(0) if centre is None else np.asarray(centre, np.float64)
    a, b, d = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    n = np.cross(b - a, d - a)
    flip = ((n * ((a + b + d) / 3.0 - c)).sum(1)) < 0
    F = F.copy()
    F[flip] = F[flip][:, ::-1]
    return F


def frame(axis):
    """The unit axis and two unit vectors square to it (and to each other), without trig."""
    u = np.asarray(axis, np.float64)
    u = u / np.sqrt((u * u).sum())
    ref = np.array([1.0, 0.0, 0.0]) if abs(u[0]) < 0.8 else np.array([0.0, 1.0, 0.0])
    e1 = np.cross(u, ref)
    e1 = e1 / np.sqrt((e1 * e1).sum())
    return u, e1, np.cross(u, e1)


def sides(rb):
    return 5 if rb < 0.05 else 6 if rb < 0.16 else 8


def stalactite(x, y, roof, length, rb, turn, rng, icicle=False):
    """A stalactite hanging from 0.3 m inside the roof to `length` below it: a tapering cone whose sides are a little
    concave (radius rb x q x (0.55 + 0.45 sqrt q), q = 1 - t; an icicle's q^2), swollen where it leaves the roof, with
    an irregular, slightly bent axis (it bows up to 16 % of its length to one side), ringed by a few ripples, and ending
    in a drip: a neck and a small bead, then the point."""
    k = 3 if length < 0.3 else 6 if length < 1.0 else 9 if length < 2.2 else 12
    total = length + 0.3
    bow = min(rng.uniform(0.03, 0.16) * length, 0.3) * (0.5 if icicle else 1.0)
    bx, by = turn
    wx, wy = rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5)   # a second, small bend across the first
    ph = rng.uniform()
    ripples = 2.0 + 4.0 * rng.uniform()
    n = sides(rb)

    def centre(t):
        s = bow * t * t
        return (x + s * bx + 0.25 * bow * wx * 4.0 * t * (1.0 - t), y + s * by + 0.25 * bow * wy * 4.0 * t * (1.0 - t))

    def radius(t):
        q = 1.0 - t
        body = q * q if icicle else q * (0.55 + 0.45 * float(np.sqrt(q)))
        rip = 1.0 + 0.1 * float(forms.saw(t * ripples + ph) - 0.5) * (1.0 if length >= 0.3 else 0.0)
        return rb * body * rip * (1.0 + 0.35 * max(1.0 - 5.0 * t, 0.0))

    ts = [s / k for s in range(k)]
    drip = length >= 0.3
    if drip:
        ts += [0.93, 0.975]
    rings = []
    for t in ts:
        cx, cy = centre(t)
        r = radius(t)
        if drip and t == 0.93:
            r = max(0.45 * radius(0.9), 0.004)
        elif drip and t == 0.975:
            r = max(0.62 * radius(0.9), 0.006)
        rings.append((cx, cy, roof + 0.3 - total * t, max(r, 0.003)))
    wob = [[rng.uniform(0.92, 1.08) for _ in range(n)] for _ in rings] if length >= 0.3 else None
    tx, ty = centre(1.0)
    return lathe(rings, n, turn, wobble=wob, tip=(tx, ty, roof - length), cap=True)


STALAGMITE_SHAPES = ("cone", "candle", "mound", "stack")


def stalagmite(x, y, floor, height, rb, turn, rng, n=None, shape=None):
    """A stalagmite from 0.25 m under the floor to `height` over it, its base flared into the floor and its top
    rounded (the last fifth is a dome): a cone (tapering), a candle (straight), a mound (low and wide) or a stack
    (stacked bulges); lumpy, leaning a little. rb is its radius at the floor."""
    n = n or sides(rb)
    shape = shape or STALAGMITE_SHAPES[int(rng.uniform() * 4) % 4]
    ts = [0.30, 0.62, 0.86, 0.96] if height < 0.4 else [0.1, 0.22, 0.36, 0.5, 0.63, 0.74, 0.83, 0.9, 0.96]
    lean = rng.uniform(-0.12, 0.12) * height
    lx, ly = turn
    rings = [(x, y, floor - 0.25, 1.25 * rb), (x, y, floor + 0.02, 1.15 * rb)]
    ph = rng.uniform()
    for t in ts:
        if shape == "candle":
            r = rb * 0.75
        elif shape == "mound":
            r = rb * (1.0 - 0.75 * t * t)
        elif shape == "stack":
            q = (3.0 * t + ph) % 1.0
            r = rb * (1.0 - 0.6 * t) * (0.82 + 0.3 * 4.0 * q * (1.0 - q))
        else:
            r = rb * (1.0 - 0.7 * t) * (1.0 - 0.1 * t * t)
        dome = 1.0 if t < 0.8 else float(np.sqrt(max(1.0 - ((t - 0.8) / 0.2) ** 2, 0.0)))
        rings.append((x + lean * t * t * lx, y + lean * t * t * ly, floor + height * t, max(r * dome, 0.01)))
    wob = [[rng.uniform(0.84, 1.16) for _ in range(n)] for _ in range(len(rings))]
    top = (x + lean * lx + rng.uniform(-0.05, 0.05) * rb, y + lean * ly + rng.uniform(-0.05, 0.05) * rb,
           floor + height)
    return lathe(rings, n, turn, wobble=wob, tip=top, cap=True)


def column(x, y, floor, roof, rb, turn, rng):
    """A column from 0.25 m under the floor to 0.3 m into the roof: flared at both ends, waisted, with a bulge near one
    end and a narrowing near the other (a column swells and pinches as the drip and the flow feed it), fluted, and a
    little off the vertical."""
    n, k = 8, 12
    span = roof - floor + 0.55
    c1, c2 = rng.uniform(0.2, 0.4), rng.uniform(0.6, 0.82)
    a1, a2 = rng.uniform(0.15, 0.35), rng.uniform(0.1, 0.25)
    lean = rng.uniform(-0.05, 0.05) * (roof - floor)
    lx, ly = turn
    wob = [[(1.1 if (j + i) % 2 else 0.94) * rng.uniform(0.94, 1.06) for j in range(n)] for i in range(k)]
    rings = []
    for s in range(k):
        t = s / (k - 1)
        w = 1.0 - 0.45 * 4.0 * t * (1.0 - t)
        w = w * (1.0 + a1 * float(forms.bump(t, c1, 0.22)) - a2 * float(forms.bump(t, c2, 0.18)))
        rings.append((x + lean * 4.0 * t * (1.0 - t) * lx, y + lean * 4.0 * t * (1.0 - t) * ly,
                      floor - 0.25 + span * t, rb * w))
    return lathe(rings, n, turn, wobble=wob, tip=(x, y, roof + 0.35), cap=True)


def block(x, y, floor, sx, sy, sz, turn, rng, tc_v, tc_f, sink=0.15):
    """A fallen block: the truncated cube, each corner moved by up to 18 %, turned, sunk `sink` of its height.
    Returns (V, F, the corners in the block's own frame)."""
    ux, uy = turn
    J = np.array([[rng.uniform(0.82, 1.18) for _ in range(3)] for _ in range(len(tc_v))])
    L = np.asarray(tc_v) * J * np.array([0.5 * sx, 0.5 * sy, 0.5 * sz])
    cz = floor - sink * sz + 0.5 * sz
    V = np.stack([x + L[:, 0] * ux - L[:, 1] * uy, y + L[:, 0] * uy + L[:, 1] * ux, cz + L[:, 2]], axis=1)
    return V, np.array(tc_f, np.int64), L  # the truncated cube's own winding: outward, kept by the turn


def curtain(P, nrm, tops, bottoms, thick=0.035):
    """A drapery: a folded sheet along the points P (K, 2), the folds already in P, hung from tops to bottoms (K,);
    closed (front, back, both ends, the lower edge and the buried top) so it shows from both sides."""
    K, rows = len(P), 6
    V = []
    for side in (0.5, -0.5):
        for i in range(K):
            for r in range(rows):
                t = r / (rows - 1)
                z = tops[i] + (bottoms[i] - tops[i]) * t
                th = thick * (1.0 - 0.45 * t) * (1.0 + 0.6 * 4.0 * t * (1.0 - t))   # a sheet thinning to its edge
                V.append((P[i, 0] + side * th * nrm[i, 0], P[i, 1] + side * th * nrm[i, 1], z))
    V = np.array(V, dtype=np.float64)
    off = K * rows
    F, W = [], []
    for i in range(K - 1):
        nm = 0.5 * (np.asarray(nrm[i]) + np.asarray(nrm[i + 1]))
        for r in range(rows - 1):
            for s, sg in ((0, 1.0), (1, -1.0)):
                a, b = s * off + i * rows + r, s * off + (i + 1) * rows + r
                F += [(a, b, b + 1), (a, b + 1, a + 1)]
                W += [(sg * nm[0], sg * nm[1], 0.0)] * 2
        for r, sg in ((0, 1.0), (rows - 1, -1.0)):  # the top (up, buried in the roof) and the lower edge (down)
            a, b = i * rows + r, (i + 1) * rows + r
            F += [(a, b, off + b), (a, off + b, off + a)]
            W += [(0.0, 0.0, sg)] * 2
    tan = np.asarray(P[-1], np.float64) - np.asarray(P[0], np.float64)
    for i, sg in ((0, -1.0), (K - 1, 1.0)):
        for r in range(rows - 1):
            a = i * rows + r
            F += [(a, off + a, off + a + 1), (a, off + a + 1, a + 1)]
            W += [(sg * tan[0], sg * tan[1], 0.0)] * 2
    F = np.array(F, dtype=np.int64)
    W = np.array(W, dtype=np.float64)
    a, b, d = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    flip = (np.cross(b - a, d - a) * W).sum(1) < 0
    F[flip] = F[flip][:, ::-1]
    return V, F


def circle(n):
    """n points round the unit circle by the rational parametrisation (no trig), n even."""
    half = n // 2
    pts = []
    for i in range(half):
        t = -1.0 + 2.0 * i / half
        d = 1.0 + t * t
        pts.append(((1.0 - t * t) / d, 2.0 * t / d))
    return pts + [(-a, -b) for a, b in pts]


def rim(cx, cy, ring, radii, floors, height, thick):
    """A rimstone dam: a low closed wall round (cx, cy) at radii (n,) along ring (n unit vectors), standing `height`
    over each point's floor (floors (n,)) from 0.05 m under it; a box section, wound outward."""
    V = []
    for (x, y), r, f in zip(ring, radii, floors):
        for rr, zz in ((r - 0.4 * thick, f - 0.05), (r - 0.1 * thick, f + height),
                       (r + 0.15 * thick, f + 0.92 * height), (r + 0.8 * thick, f - 0.05)):
            V.append((cx + rr * x, cy + rr * y, zz))
    V = np.array(V, dtype=np.float64)
    F = []
    m = len(ring)
    for i in range(m):
        j = (i + 1) % m
        for q in range(4):
            a, b = 4 * i + q, 4 * i + (q + 1) % 4
            c, d = 4 * j + (q + 1) % 4, 4 * j + q
            F += [(a, b, c), (a, c, d)]
    F = np.array(F, dtype=np.int64)
    # away from the wall's own centre line at that point (the section's middle)
    a, b, d = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    n = np.cross(b - a, d - a)
    cen = (a + b + d) / 3.0
    k = F[:, 0] // 4
    mid = 0.25 * (V[4 * k] + V[4 * k + 1] + V[4 * k + 2] + V[4 * k + 3])
    kk = F[:, 2] // 4
    mid = 0.5 * (mid + 0.25 * (V[4 * kk] + V[4 * kk + 1] + V[4 * kk + 2] + V[4 * kk + 3]))
    flip = (n * (cen - mid)).sum(1) < 0
    F[flip] = F[flip][:, ::-1]
    return V, F


def pool(cx, cy, ring, radii, level):
    """The still water inside a rimstone dam: a flat fan at `level`, facing up (seen from above only)."""
    V = [(cx, cy, level)] + [(cx + r * x, cy + r * y, level) for (x, y), r in zip(ring, radii)]
    m = len(ring)
    F = [(0, 1 + i, 1 + (i + 1) % m) for i in range(m)]
    V, F = np.array(V, dtype=np.float64), np.array(F, dtype=np.int64)
    a, b, d = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    flip = np.cross(b - a, d - a)[:, 2] < 0
    F[flip] = F[flip][:, ::-1]
    return V, F


def crystal(base, axis, length, r):
    """A spar crystal: a six-sided prism with a pointed tip, from 0.06 m inside its base along axis."""
    u, e1, e2 = frame(axis)
    b = np.asarray(base, np.float64) - 0.06 * u
    V = []
    for h in (0.0, 0.75 * length + 0.06):
        for x, y in RINGS[6]:
            V.append(b + h * u + r * (x * e1 + y * e2))
    V.append(b + (length + 0.06) * u)
    V.append(b)
    V = np.array(V)
    F = []
    for k in range(6):
        a, c = k, (k + 1) % 6
        F += [(a, c, c + 6), (a, c + 6, a + 6), (a + 6, c + 6, 12), (c, a, 13)]
    return V, outward(V, np.array(F, dtype=np.int64), b + 0.4 * length * u)


# ---------------------------------------------------------------- the grid's columns


class Cols:
    """Floors and roofs from the flood's columns (the walker's field: the same as the shell's above 2.6 m)."""

    def __init__(self, grid):
        self.g = grid

    def _lv(self, x, y):
        col = self.g.col_at(np.atleast_1d(np.asarray(x, np.float64)), np.atleast_1d(np.asarray(y, np.float64)))
        ok = col >= 0
        c = np.where(ok, col, 0)
        AF, AC = self.g.AF[:, c].copy(), self.g.AC[:, c].copy()
        AF[:, ~ok] = np.nan
        AC[:, ~ok] = np.nan
        return AF, AC

    def interval(self, x, y, z):
        """(floor, roof) of the air interval holding z, NaN in rock."""
        AF, AC = self._lv(x, y)
        z = np.atleast_1d(np.asarray(z, np.float64))
        inside = (AF <= z[None, :]) & (AC >= z[None, :])
        f = np.where(inside, AF, np.nan)
        c = np.where(inside, AC, np.nan)
        return np.nanmax(np.where(np.isnan(f), -np.inf, f), 0).astype(float), \
            np.nanmax(np.where(np.isnan(c), -np.inf, c), 0).astype(float)

    def floors_between(self, x, y, lo, hi):
        """The highest floor in (lo, hi) of each column, -inf when none."""
        AF, _ = self._lv(x, y)
        lo, hi = np.atleast_1d(lo), np.atleast_1d(hi)
        m = (AF > lo[None, :]) & (AF < hi[None, :])
        return np.max(np.where(m, AF, -np.inf), 0)


def _fin(a):
    a = np.asarray(a, np.float64)
    return np.where(np.isfinite(a), a, np.nan)


def seg_dist(x, y, a, b):
    """Plan distance from points to the segment a-b (square roots only)."""
    ax, ay = b[0] - a[0], b[1] - a[1]
    L2 = ax * ax + ay * ay
    t = np.clip(((x - a[0]) * ax + (y - a[1]) * ay) / L2, 0.0, 1.0) if L2 > 1e-12 else 0.0
    dx, dy = x - (a[0] + t * ax), y - (a[1] + t * ay)
    return np.sqrt(dx * dx + dy * dy)


# ---------------------------------------------------------------- placing them


CAND = 0.7  # metres between the candidate spots (one jittered spot per cell of a global plan grid)


class KeepOut:
    """Where nothing may stand. Called with points (x, y, floor): (route clearance m, floor items allowed, hanging
    items allowed). The route clearance is the plan distance from the nearest walking route's clear core (a
    passage's centre line, a chamber's lines between its mouths, spawns and arrivals) at that floor's height."""

    def __init__(self, sec, zones, guards, C):
        self.sec, self.zones, self.guards, self.C = sec, zones, guards, C
        d = sec.d
        pts = [s["at"] for s in d.get("spawns", [])] + [p["at"] for p in d.get("portals", []) or []]
        for sm in d.get("seams", []):
            pts += [sm["portal"], sm["arrival"]["at"]]
        self.pts = pts
        self.segs = []  # (a, b, z) of the chambers' lines between their mouths
        for p in sec.prims:
            if not (isinstance(p, C.Chamber) and p.walk):
                continue
            ends = []
            for q in sec.prims:
                if isinstance(q, C.Passage) and q.profile != "shaft":
                    for e in (q.P[0], q.P[-1]):
                        lx, ly = p.local(np.array([e[0]]), np.array([e[1]]))
                        if float(p.plan_sdf(lx, ly)[0]) <= 1.5 and abs(e[2] - p.c[2]) < 2.5:
                            ends.append((float(e[0]), float(e[1])))
            for q in pts:
                lx, ly = p.local(np.array([q[0]]), np.array([q[1]]))
                if float(p.plan_sdf(lx, ly)[0]) <= 1.0 and abs(q[2] - p.c[2]) < 2.5:
                    ends.append((float(q[0]), float(q[1])))
            nodes = ends + [(float(p.c[0]), float(p.c[1]))]
            for i in range(len(nodes)):
                for j in range(i + 1, len(nodes)):
                    self.segs.append((nodes[i], nodes[j], float(p.c[2])))

    def __call__(self, X, Y, Fz):
        sec, zones, guards, C = self.sec, self.zones, self.guards, self.C
        N = len(X)
        bb = (float(X.min()) - 3.0, float(Y.min()) - 3.0, float(Fz.min()) - 4.0, float(X.max()) + 3.0,
              float(Y.max()) + 3.0, float(Fz.max()) + 4.0)
        floor_ok = np.ones(N, bool)
        hang_ok = np.ones(N, bool)
        route = np.full(N, np.inf)
        d = sec.d
        for sm, ax, at, plus in sec.seam_boxes:
            u = X if ax == 0 else Y
            bad = np.abs(u - at) < SEAM_KEEP
            floor_ok &= ~bad
            hang_ok &= ~bad
        for p in self.pts:
            dd = np.sqrt((X - p[0]) ** 2 + (Y - p[1]) ** 2)
            bad = (dd < SEAM_KEEP + 0.5) & (np.abs(Fz - p[2]) < 3.0)
            floor_ok &= ~bad
            hang_ok &= ~bad
        for zn in zones:
            lx, ly, lz = zn.local(X, Y, Fz)
            bad = ((np.abs(lx) <= zn.half[0] + ZONE_KEEP) & (np.abs(lz) <= zn.half[2] + ZONE_KEEP)
                   & (np.abs(ly) <= zn.half[1] + 2.5))
            floor_ok &= ~bad
            hang_ok &= ~bad
        for dr in d.get("drops", []):
            a, b = dr["from"], dr["to"]
            bad = (seg_dist(X, Y, a, b) < float(dr.get("radius", 1.0)) + 1.0) & \
                (Fz > min(a[2], b[2]) - 1.5) & (Fz < max(a[2], b[2]) + 2.5)
            floor_ok &= ~bad
            hang_ok &= ~bad
        for gid, a, b, base, h, th in guards:
            bad = (seg_dist(X, Y, a, b) < 1.0 + th) & (np.abs(Fz - base) < 2.5)
            floor_ok &= ~bad
        for br in d.get("bridges", []):
            x0, y0, x1, y1 = br["box"]
            bad = (X > x0 - 1.0) & (X < x1 + 1.0) & (Y > y0 - 1.0) & (Y < y1 + 1.0) & (np.abs(Fz - br["top_z"]) < 3.0)
            floor_ok &= ~bad
            hang_ok &= ~bad
        prims = {p.id: p for p in sec.own}
        for w in d.get("water", []):
            if "chamber" in w and w["chamber"] in prims:
                c = prims[w["chamber"]]
                lx, ly = c.local(X, Y)
                rx, ry = 0.3 * c.sx + 1.1, 0.3 * c.sy + 1.1
                bad = ((lx / rx) ** 2 + (ly / ry) ** 2 < 1.0) & (Fz < c.c[2] + 1.5) & (Fz > c.c[2] - c.basin - 1.5)
                floor_ok &= ~bad
            elif w.get("along") in prims:
                p = prims[w["along"]]
                dpl, jj, tj = p.plan(X, Y)
                _, base, _ = p.floors(jj, tj, Fz, True)
                A, B = p.A[jj], p.B[jj]
                lat = ((B[:, 0] - A[:, 0]) * (Y - A[:, 1]) - (B[:, 1] - A[:, 1]) * (X - A[:, 0])) / np.maximum(p.L[jj],
                                                                                                             1e-9)
                W, _ = p.size_at(jj, tj)
                side = w.get("side", "all")
                near = (np.abs(Fz - base) < 1.5) & (dpl < 0.5 * W + 0.5)
                if side == "all":
                    bad = near
                else:
                    sg = 1.0 if side == "left" else -1.0
                    bad = near & (sg * lat > 0.5 * W - float(w.get("width", 1.0)) - 0.5)
                floor_ok &= ~bad
        for p in sec.prims:
            if isinstance(p, C.Passage) and p.hits(bb):
                if p.profile == "climb_face":
                    b = p.box
                    bad = (X > b[0]) & (X < b[3]) & (Y > b[1]) & (Y < b[4]) & (Fz > b[2] - 1.0) & (Fz < b[5])
                    floor_ok &= ~bad
                    hang_ok &= ~bad
                    continue
                dpl, jj, tj = p.plan(X, Y)
                W, _ = p.size_at(jj, tj)
                if p.profile == "shaft":
                    bad = (dpl < 0.5 * W + 1.2) & (Fz > p.P[:, 2].min() - 1.0) & (Fz < p.P[:, 2].max() + 1.0)
                    floor_ok &= ~bad
                    continue
                _, base, _ = p.floors(jj, tj, Fz, True)
                near = np.abs(Fz - base) < 2.0
                if p.profile in ("crawl", "fissure"):
                    bad = near & (dpl < 0.5 * W + 1.0)
                    floor_ok &= ~bad
                    hang_ok &= ~bad
                elif p.walk:
                    route = np.minimum(route, np.where(near, dpl - 0.5 * C.CORE["walk"][0], np.inf))
        for a, b, z in self.segs:
            near = np.abs(Fz - z) < 2.5
            if not near.any():
                continue
            dd = seg_dist(X, Y, a, b) - 0.5 * C.CORE["walk"][0]
            route = np.minimum(route, np.where(near, dd, np.inf))
        return route, floor_ok, hang_ok


def candidates(sec, cols, seed):
    """One jittered spot per CAND cell of the plan inside the section's own boxes, at every air interval there:
    (x, y, floor, roof, cell i, cell j, level)."""
    own = np.array(sec.own_boxes, np.float64)
    i0, i1 = int(np.floor(own[:, 0].min() / CAND)), int(np.ceil(own[:, 3].max() / CAND))
    j0, j1 = int(np.floor(own[:, 1].min() / CAND)), int(np.ceil(own[:, 4].max() / CAND))
    J, I = np.meshgrid(np.arange(j0, j1), np.arange(i0, i1), indexing="ij")
    I, J = I.ravel(), J.ravel()
    x = (I + 0.15 + 0.7 * hash3(I, J, 1, seed)) * CAND
    y = (J + 0.15 + 0.7 * hash3(I, J, 2, seed)) * CAND
    inplan = np.zeros(len(x), bool)
    for b in own:
        inplan |= (x > b[0] + 0.2) & (x < b[3] - 0.2) & (y > b[1] + 0.2) & (y < b[4] - 0.2)
    x, y, I, J = x[inplan], y[inplan], I[inplan], J[inplan]
    AF, AC = cols._lv(x, y)
    out = []
    for li in range(AF.shape[0]):
        f, c = AF[li], AC[li]
        ok = np.isfinite(f) & np.isfinite(c) & (c - f >= 0.6)
        inbox = np.zeros(len(x), bool)
        for b in own:
            inbox |= (x > b[0]) & (x < b[3]) & (y > b[1]) & (y < b[4]) & (f + 0.2 > b[2]) & (f + 0.2 < b[5])
        ok &= inbox
        k = np.nonzero(ok)[0]
        out.append(np.stack([x[k], y[k], f[k], c[k], I[k], J[k], np.full(len(k), li)], 1))
    return np.concatenate(out) if out else np.zeros((0, 7))


def probes(cols, X, Y, Fz, Cz):
    """Per candidate: the distance to the wall at 0.6 m (the first probe radius that meets rock, 4.5 when none), the
    direction it met it in (index into DIR8), the floor's flatness (largest rise or fall of the floors 0.45 m round)
    and the highest floor within a metre round (for hanging things)."""
    N = len(X)
    wd = np.full(N, 4.5)
    wdir = np.zeros(N, np.int64)
    found = np.zeros(N, bool)
    for R in (0.25, 0.5, 0.8, 1.2, 1.8, 2.6, 3.6):
        for k, (dx, dy) in enumerate(DIR8):
            f, _ = cols.interval(X + R * dx, Y + R * dy, Fz + 0.6)
            rock_ = ~np.isfinite(f)
            new = rock_ & ~found
            wd[new] = R
            wdir[new] = k
        found |= wd < 4.5
    flat = np.zeros(N)
    fnear = Fz.copy()
    for k, (dx, dy) in enumerate(DIR8):
        f, _ = cols.interval(X + 0.45 * dx, Y + 0.45 * dy, Fz + 0.3)
        flat = np.maximum(flat, np.where(np.isfinite(f), np.abs(f - Fz), 0.0))
        for R in (0.5, 1.0):
            fb = cols.floors_between(X + R * dx, Y + R * dy, Fz - 0.5, Cz - 0.3)
            fnear = np.maximum(fnear, fb)
    return wd, wdir, flat, fnear


class Placed:
    """Floor items placed so far, by 1 m plan cell, so no two overlap."""

    def __init__(self):
        self.cells = {}

    def free(self, x, y, z, r):
        cx, cy = int(np.floor(x)), int(np.floor(y))
        for i in range(cx - 3, cx + 4):
            for j in range(cy - 3, cy + 4):
                for (px, py, pz, pr) in self.cells.get((i, j), ()):
                    if abs(pz - z) < 2.0 and (px - x) ** 2 + (py - y) ** 2 < (pr + r) ** 2:
                        return False
        return True

    def add(self, x, y, z, r):
        self.cells.setdefault((int(np.floor(x)), int(np.floor(y))), []).append((x, y, z, r))


def decor(sec, grid, zones, guards, C, shell=None):
    """The section's formations, fallen rock and breakdown, placed by geology (see the module's docstring). Returns
    (pieces [(V, F, tag, geology index)], proxies [(V, F, tag)], flood solids, report). `shell`, the meshed shell
    (V m, F), lets the last guard measure each piece against the mesh as decor_gaps does."""
    seed = int(sec.seed) * 1000003 + (C.zlib.crc32(sec.key.encode("utf-8")) & 0xFFFFFF)
    cols = Cols(grid)
    sidx = shell_index(sec.d, *shell) if shell is not None else None
    cand = candidates(sec, cols, seed)
    rep = {"candidates": int(len(cand)), "made": {k: 0 for k in TAG}, "collide": 0, "skipped": {}}
    if not len(cand):
        return [], [], [], rep
    X, Y, Fz, Cz = cand[:, 0], cand[:, 1], cand[:, 2], cand[:, 3]
    keep_out = KeepOut(sec, zones, guards, C)
    route, floor_ok, hang_ok = keep_out(X, Y, Fz)
    wd, wdir, flat, fnear = probes(cols, X, Y, Fz, Cz)
    # each spot's geology: the primitive that shapes the field 0.6 m above its floor
    _, _, dom, _ = sec.field_points(np.stack([X, Y, Fz + 0.6], 1), track=True)
    geo = np.array([sec.prims[i].geo if i >= 0 else 0 for i in dom], np.int64)
    profs = [profile(n, sec.geology.get(n)) for n in sec.geo_names]
    pieces, proxies, solids = [], [], []
    placed = Placed()
    own = np.array(sec.own_boxes, np.float64)
    seams = [(ax, at) for _sm, ax, at, _p in sec.seam_boxes]

    def inside(x, y):
        if not any(b[0] < x < b[3] and b[1] < y < b[4] for b in own):
            return False
        return all(abs((x if ax == 0 else y) - at) >= SEAM_KEEP - 0.3 for ax, at in seams)

    def iv(x, y, z):
        f, c = cols.interval(x, y, z)
        return (float(f[0]) if np.isfinite(f[0]) else None), (float(c[0]) if np.isfinite(c[0]) else None)

    def route_at(x, y, z):
        r, fo, _ = keep_out(np.array([x]), np.array([y]), np.array([z]))
        return float(r[0]) if fo[0] else -1.0

    def off_shell(kind, V, F):
        """Whether a piece would stand off the rock you see: none of its vertices reaches the shell's field (to
        SEAT_TOL), or, for an open wall sheet, a vertex of its rim is out in the air."""
        V = np.asarray(V, np.float64)
        f = sec.field_points(V)
        s_ = sidx.signed(V) if sidx is not None else None
        if float(f.min()) > SEAT_TOL or (s_ is not None and float(s_.min()) > 0.5 * GAP_MAX):
            return True
        if kind in OPEN_KINDS:
            rim = open_rim(F)
            if len(rim) and (float(f[rim].max()) > -RIM_GUARD or (s_ is not None and float(s_[rim].max()) > 0.0)):
                return True
        return False

    def made(kind, V, F, g, coll=None):
        if coll is None and kind not in WATER_KINDS and off_shell(kind, V, F):
            skip("off_shell")   # the last guard: a piece that cannot be seated on the shell is left out
            return
        pieces.append((V, F, TAG[kind], g))
        rep["made"][kind] += 1
        if coll is not None:
            proxies.append(coll)
            rep["collide"] += 1

    def skip(why):
        rep["skipped"][why] = rep["skipped"].get(why, 0) + 1

    def mite(x, y, f, roof, rng, g, w, tall, snug=False):
        """A stalagmite at (x, y) on floor f: small (no collision) or tall (collision), if it fits."""
        if tall:
            h = min(rng.uniform(COLLIDE_MIN, 0.6 + 1.9 * rng.uniform() ** 2), roof - f - 0.6)
            if h < COLLIDE_MIN:
                return False
            rb = min(0.12 + 0.16 * h * rng.uniform(0.7, 1.3), 0.6)
        else:
            h = rng.uniform(0.06, STEP_FREE)
            rb = 0.04 + 0.25 * h * rng.uniform(0.7, 1.3)
        keep = (ROUTE_KEEP if tall else (SNUG_KEEP if snug else 0.25)) + rb
        if route_at(x, y, f) < keep or not placed.free(x, y, f, rb):
            skip("mite_room")
            return False
        turn = rng.turn()
        V, F = stalagmite(x, y, f, h, rb, turn, rng)
        coll = None
        if tall:
            PV, PF = lathe([(x, y, f - 0.1, rb), (x, y, f + 0.5 * h, 0.75 * rb)], 6, turn, tip=(x, y, f + h),
                           cap=True)
            coll = (PV, PF, TAG["stalagmite"])
            solids.append(("disk", x, y, 1.12 * rb, f - 0.2, f + SOLID_TOP))
        placed.add(x, y, f, 1.12 * rb)
        made("stalagmite", V, F, g, coll)
        return True

    placed_w = Placed()   # wall-mounted pieces, so no two overlap

    def seen_hit(P0, D, reach, step=SEEN_STEP):
        """The distance from each point of P0 (M, 3) along the unit direction D to the rock you see (the shell's
        field, + is air), refined between the last air sample and the first rock one; NaN where P0 starts in the rock
        or no rock is met within `reach`."""
        P0 = np.asarray(P0, np.float64).reshape(-1, 3)
        t = step * np.arange(int(round(reach / step)) + 1)
        Q = P0[:, None, :] + t[None, :, None] * np.asarray(D, np.float64)
        f = sec.field_points(Q.reshape(-1, 3)).reshape(len(P0), len(t))
        rock_ = f <= 0.0
        k = rock_.argmax(1)
        ok = rock_.any(1) & (k > 0)
        k = np.where(ok, k, 1)
        r = np.arange(len(P0))
        fa, fb = f[r, k - 1], f[r, k]
        out = t[k - 1] + step * fa / np.maximum(fa - fb, 1e-12)
        return np.where(ok, out, np.nan)

    def seen_roof(x, y, z):
        """The roof you see over (x, y) from z (in the air), None when there is none within 1.5 m."""
        h = float(seen_hit(np.array([[x, y, z]]), np.array([0.0, 0.0, 1.0]), 1.5)[0])
        return z + h if np.isfinite(h) else None

    def roof_off(x, y, cm):
        """Whether the roof you see over (x, y) is higher than the walker's roof cm by more than a hanging piece's
        root reaches into it (0.3 m, less a margin): the piece would hang in the air under the rock."""
        cs = seen_roof(x, y, cm - 0.3)
        if cs is not None and cs > cm + ROOT_IN:
            skip("roof_off")
            return True
        return False

    def seen_floor(x, y, z):
        """The floor you see under (x, y) from z (in the air), None when there is none within 1.0 m."""
        h = float(seen_hit(np.array([[x, y, z]]), np.array([0.0, 0.0, -1.0]), 1.0)[0])
        return z - h if np.isfinite(h) else None

    def wall_hit(x, y, z, dx, dy, reach=2.4):
        """The distance from (x, y, z) along (dx, dy) to the first rock, None when there is none within `reach`."""
        st = 0.04 * np.arange(1, int(reach / 0.04))
        f_, _c = cols.interval(x + st * dx, y + st * dy, np.full(len(st), z))
        hit = np.nonzero(~np.isfinite(f_))[0]
        return float(st[hit[0]]) if len(hit) else None

    def wall_points(cx, cy, cz, dx, dy, s_vals, h_vals):
        """The wall surface over a grid: from each grid point (s along the wall from (cx, cy), h up from cz) march
        along (dx, dy) to the first rock. Returns (S, N) as (R, C, 3) arrays (N the unit normal out of the wall, smoothed
        over the neighbours), or None when a point has no wall or starts in rock."""
        tx, ty = -dy, dx
        Sg, Hg = np.meshgrid(np.asarray(s_vals, np.float64), np.asarray(h_vals, np.float64), indexing="ij")
        px, py, pz = cx + Sg * tx, cy + Sg * ty, cz + Hg
        # the wall you see (the shell's field, with its ledges, scallops and joints), not the walker's smoother one:
        # a piece laid on the walker's wall stood off the recessed rock as a card (the owner's bug of 2026-12-01)
        P0 = np.stack([px, py, pz], -1).reshape(-1, 3)
        dist = seen_hit(P0, np.array([dx, dy, 0.0]), 2.8)
        if not np.isfinite(dist).all():
            return None
        dist = dist.reshape(px.shape)
        S = np.stack([px + dist * dx, py + dist * dy, pz], -1)
        a = np.gradient(S, axis=0)
        b = np.gradient(S, axis=1)
        N = np.cross(a, b)
        N = N * np.where((N[..., 0] * dx + N[..., 1] * dy)[..., None] > 0.0, -1.0, 1.0)
        ln = np.sqrt((N * N).sum(-1, keepdims=True))
        if (ln < 1e-9).any():
            return None
        N = N / ln
        for _ in range(2):   # the wall's detail makes the normals jitter: smooth them over the neighbours
            Np = np.pad(N, ((1, 1), (1, 1), (0, 0)), mode="edge")
            N = (Np[1:-1, 1:-1] * 2.0 + Np[:-2, 1:-1] + Np[2:, 1:-1] + Np[1:-1, :-2] + Np[1:-1, 2:]) / 6.0
            N = N / np.sqrt((N * N).sum(-1, keepdims=True))
        return S, N

    def pieces_ok(V):
        """Every vertex of a wall piece clear of the seams, zones, portals and drops (the keep-out's floor test)."""
        _r, fo, ho = keep_out(V[:, 0], V[:, 1], V[:, 2])
        return bool(fo.all() and ho.all())

    def wall_feature(kind, x, y, f, c, k_dir, rng, g, big=False):
        """One wall-mounted piece by the wall at (x, y) looking along DIR8[k_dir]: a flowstone sheet (a swelling over the
        wall with gour ripples), shelfstone (a ledge with a lip), a boss (a round swelling), a crust (a wide, thin, rough
        patch), a cluster of crystals lying on the wall, a gypsum flower or helictites. Where the passage is narrow (the
        opposite wall less than 1.7 m off) a swelling stays under 0.09 m: it is relief on the wall, not a thing to walk
        into (a wall piece has no collision). Returns whether it was made."""
        dx, dy = DIR8[k_dir]
        if kind in ("sheet", "shelf", "boss", "crust"):
            W = (rng.uniform(1.4, 3.4) if big else rng.uniform(0.7, 1.9)) if kind != "boss" else rng.uniform(0.25, 0.7)
            H = (rng.uniform(1.6, 3.2) if big else rng.uniform(0.8, 1.9)) if kind in ("sheet", "crust") else \
                (0.7 if kind == "shelf" else W)
            hb = {"sheet": rng.uniform(0.05, 0.12), "shelf": rng.uniform(0.07, 0.17), "boss": rng.uniform(0.06, 0.16),
                  "crust": rng.uniform(0.02, 0.04)}[kind] * (2.4 if big and kind == "sheet" else 1.0)
            if kind == "shelf":
                z0 = rng.uniform(f + 0.5, max(c - 1.0, f + 0.6))
            else:
                z0 = min(rng.uniform(f + 0.45 + 0.5 * H, max(c - 0.5 - 0.5 * H, f + 0.5 + 0.5 * H)), c - 0.4 - 0.5 * H)
                z0 = max(z0, f + 0.1 + 0.5 * H)
            opp = wall_hit(x, y, z0, -dx, -dy, 4.0)
            fwd = wall_hit(x, y, z0, dx, dy, 2.4)
            if fwd is None:
                return False
            if opp is None or opp + fwd < (6.0 if big else 1.7):
                hb = min(hb, 0.09)
            ns, nh = (13, 13) if big else (9, 9)
            ss = np.linspace(-0.5 * W, 0.5 * W, ns)
            if kind == "shelf":
                vv = np.array([-0.12, -0.06, -0.02, 0.0, 0.06, 0.15, 0.3, 0.45, 0.6])
                hh = z0 + vv
            else:
                hh = z0 + np.linspace(-0.5 * H, 0.5 * H, nh)
            wp = wall_points(x, y, 0.0, dx, dy, ss, hh)
            if wp is None:
                return False
            S, N = wp
            sg, vg = np.meshgrid(ss, hh - z0, indexing="ij")
            if kind == "sheet":
                es = np.sqrt(np.maximum(1.0 - (2.0 * sg / W) ** 2, 0.0))
                ev = np.sqrt(np.maximum(1.0 - (2.0 * vg / H) ** 2, 0.0))
                rip = 1.0 + 0.3 * (forms.saw(vg / rng.uniform(0.16, 0.3) + rng.uniform()) - 0.5)
                hv = -0.03 + (hb + 0.03) * es * ev * rip
            elif kind == "shelf":
                es = np.sqrt(np.maximum(1.0 - (2.0 * sg / W) ** 2, 0.0))
                pv = np.where(vg < -0.1, 0.0, np.where(vg < -0.02, (vg + 0.1) / 0.08, np.where(
                    vg < 0.02, 1.0, 0.1 + 0.9 * np.maximum(1.0 - (vg - 0.02) / 0.6, 0.0))))
                hv = -0.03 + (hb + 0.03) * es * pv
            elif kind == "boss":
                r2 = (sg * sg + vg * vg) / (0.5 * W) ** 2
                lump = 1.0 + 0.25 * (forms.saw(sg * 9.0 + rng.uniform()) + forms.saw(vg * 7.0 + rng.uniform()) - 1.0)
                hv = -0.03 + (hb + 0.03) * np.sqrt(np.maximum(1.0 - r2, 0.0)) * lump
            else:   # crust
                rr = np.sqrt((2.0 * sg / W) ** 2 + (2.0 * vg / H) ** 2)
                edge = 1.0 + 0.35 * (forms.saw(sg * 5.0 + rng.uniform()) + forms.saw(vg * 4.0 + rng.uniform()) - 1.0)
                m_ = np.clip((edge - rr) / 0.3, 0.0, 1.0)
                rough = 1.0 + 0.5 * (forms.saw(sg * 23.0 + vg * 17.0) - 0.5)
                hv = -0.02 + (hb + 0.02) * m_ * rough
            for e_ in (hv[0], hv[-1], hv[:, 0], hv[:, -1]):   # the rim well into the rock, between the samples too
                np.minimum(e_, -RIM_BURY, out=e_)
            V, F = forms.wall_mesh(S, N, hv)
            if not inside(x, y) or not pieces_ok(V):
                return False
            made(kind, V, F, g)
            return True
        # crystals, a flower, helictites: small things standing on a patch of the wall
        wp = wall_points(x, y, rng.uniform(f + 0.4, max(c - 0.6, f + 0.5)), dx, dy, np.linspace(-0.2, 0.2, 3),
                         np.linspace(-0.2, 0.2, 3))
        if wp is None:
            return False
        S, N = wp
        fwd = wall_hit(x, y, float(S[1, 1, 2]), dx, dy, 2.4)
        opp = wall_hit(x, y, float(S[1, 1, 2]), -dx, -dy, 4.0)
        narrow = opp is None or fwd is None or opp + fwd < 1.7
        parts = []
        if kind == "crystal":
            tag = "crystal"
            for _k in range(4 + int(8 * rng.uniform())):
                i_, j_ = int(rng.uniform() * 3) % 3, int(rng.uniform() * 3) % 3
                nn = N[i_, j_]
                tang = np.array([rng.uniform(-1.0, 1.0), rng.uniform(-1.0, 1.0), rng.uniform(-1.0, 1.0)])
                tang = tang - nn * float(tang @ nn)
                tang = tang / max(float(np.sqrt((tang * tang).sum())), 1e-9)
                axis = (0.3 if narrow else 0.6) * nn + tang
                axis = axis / float(np.sqrt((axis * axis).sum()))
                parts.append(crystal(S[i_, j_] + rng.uniform(-0.06, 0.06) * tang, axis, rng.uniform(0.05, 0.22),
                                     rng.uniform(0.012, 0.04)))
        elif kind == "flower":
            tag = "flower"
            parts = forms.flower(S[1, 1], N[1, 1], rng.uniform(0.1, 0.2) if narrow else rng.uniform(0.15, 0.32), rng,
                                 petals=5 + int(3 * rng.uniform()))
        else:
            tag = "helictite"
            for _k in range(1 + int(3 * rng.uniform())):
                i_, j_ = int(rng.uniform() * 3) % 3, int(rng.uniform() * 3) % 3
                parts.append(forms.helictite(S[i_, j_], N[i_, j_] + np.array([0.0, 0.0, rng.uniform(-0.3, 0.3)]),
                                             rng.uniform(0.1, 0.18) if narrow else rng.uniform(0.15, 0.5),
                                             rng.uniform(0.008, 0.02), rng))
        if not parts:
            return False
        if not inside(x, y) or not pieces_ok(np.concatenate([p_[0] for p_ in parts])):
            return False
        for V, F in parts:
            made(tag, V, F, g)
        return True

    def drape(x, y, c, k_dir, Lc, drop, amp, wave, phase, tipmin, reach=3.9, jag=0.18, thick=0.035):
        """A flowstone curtain along the wall in direction k_dir from (x, y) under the roof at c: the sheet follows the
        wall just under the roof, folded by amp and wave (the swags), hung to `drop` with a scalloped lower edge; None
        when the wall or the roof gives out."""
        nx, ny = DIR8[k_dir]
        tx, ty = -ny, nx
        K = max(8, int(Lc / 0.08))
        steps = 0.1 * np.arange(1, int(reach / 0.1) + 1)
        ph2 = (phase * 7.3) % 1.0
        P, nrm, tops, bots = [], [], [], []
        for i in range(K):
            sx = -0.5 * Lc + Lc * i / (K - 1)
            q = (sx / wave + phase) % 1.0
            crest = 4.0 * q * (1.0 - q)
            fold = amp * (crest - 0.67)
            bx, by = x + sx * tx, y + sx * ty
            fa_, _c = cols.interval(bx + steps * nx, by + steps * ny, np.full(len(steps), c - 0.7))
            hit = np.nonzero(~np.isfinite(fa_))[0]
            if not len(hit):
                break
            off = float(steps[hit[0]]) - 0.12 - amp + fold
            if off < 0.0:
                break
            pxp, pyp = bx + off * nx, by + off * ny
            if not inside(pxp, pyp):
                break
            fm, cm = iv(pxp, pyp, c - 0.6)
            if cm is None or fm is None or abs(cm - c) > 1.0:
                break
            env = 1.0 - (2.0 * sx / Lc) ** 2   # longest in the middle, tapering to both ends
            edge = float(forms.saw(sx / (wave * 0.45) + ph2))   # the scalloped lower edge: points between the swags
            bot = cm - drop * (0.2 + 0.8 * env * (0.7 + 0.3 * crest)) - jag * drop * env * edge
            bot = max(bot, max(fm, tipmin - DECOR_HEAD) + DECOR_HEAD)
            if bot > cm - 0.1:
                bot = cm - 0.1
            P.append((pxp, pyp))
            nrm.append((nx, ny))
            tops.append(cm + 0.3)
            bots.append(bot)
        if len(P) < 4:
            return None
        return curtain(np.array(P), np.array(nrm), np.array(tops), np.array(bots), thick=thick)

    order = np.lexsort((cand[:, 6], cand[:, 5], cand[:, 4]))
    for idx in order:
        x, y, f, c = float(X[idx]), float(Y[idx]), float(Fz[idx]), float(Cz[idx])
        g = int(geo[idx])
        w = profs[g]["decor"]
        poor = {k: v for k, v in NARROW_MIN.items() if w.get(k, 0.0) < NARROW_POOR} if wd[idx] < NARROW_WALL else {}
        if poor:
            w = dict(w, **poor)
        rng = C.Rng(seed, int(cand[idx, 4]), int(cand[idx, 5]), int(cand[idx, 6]))
        u, u2 = rng.uniform(), rng.uniform()
        h = c - f
        near_wall = wd[idx] < 1.3
        # ---- the floor
        if floor_ok[idx] and flat[idx] < 0.2:
            pb = 0.02 * w.get("blocks", 0.0) * (1.6 if wd[idx] < 2.0 else 0.6)
            pm = 0.035 * w.get("stalagmite", 0.0) * (1.0 if h > 3.0 else 0.4)
            pc = (0.03 if h <= 5.5 else 0.01) * w.get("column", 0.0) if 2.4 <= h <= 9.0 else 0.0
            pr = 0.012 * w.get("rimstone", 0.0) if flat[idx] < 0.08 else 0.0
            px = 0.05 * w.get("crystal", 0.0) if near_wall else 0.0
            pk = 0.4 * w.get("rocks", 0.0) * (1.8 if near_wall else 0.7)
            acc = 0.0
            if u < (acc := acc + pb):
                sx = 0.5 + 1.2 * rng.uniform() ** 2
                sy, sz = sx * rng.uniform(0.6, 1.0), sx * rng.uniform(0.45, 0.8)
                sink = rng.uniform(0.08, 0.25)
                top = sz * (1.0 - sink)
                if top < COLLIDE_MIN:
                    sz = COLLIDE_MIN / (1.0 - sink) + 0.02
                rr = 0.5 * float(np.sqrt(sx * sx + sy * sy)) * 1.18
                if route_at(x, y, f) >= ROUTE_KEEP + rr and placed.free(x, y, f, rr) and sz * (1 - sink) < h - 0.6:
                    turn = rng.turn()
                    V, F, L = block(x, y, f, sx, sy, sz, turn, rng, C.TC_V, C.TC_F, sink)
                    hx, hy = float(np.abs(L[:, 0]).max()), float(np.abs(L[:, 1]).max())
                    solids.append(("rect", x, y, hx, hy, turn[0], turn[1], f - 0.2, f + SOLID_TOP))
                    placed.add(x, y, f, rr)
                    made("block", V, F, g, (V, F, TAG["block"]))
                else:
                    skip("block_room")
            elif u < (acc := acc + pm):
                n = 1 + int(4 * rng.uniform() ** 2)
                for k in range(n):
                    ox, oy = (rng.uniform(-0.7, 0.7), rng.uniform(-0.7, 0.7)) if k else (0.0, 0.0)
                    xm, ym = x + ox, y + oy
                    fm, cm = iv(xm, ym, f + 0.3)
                    if fm is None or abs(fm - f) > 0.15 or not inside(xm, ym):
                        continue
                    mite(xm, ym, fm, cm, rng, g, w, tall=rng.uniform() < 0.45 and "stalagmite" not in poor,
                         snug="stalagmite" in poor)
            elif u < (acc := acc + pc):
                rb = 0.12 + 0.05 * h + 0.4 * rng.uniform() ** 2
                if route_at(x, y, f) >= ROUTE_KEEP + 1.12 * rb and placed.free(x, y, f, 1.12 * rb):
                    turn = rng.turn()
                    V, F = column(x, y, f, c, rb, turn, rng)
                    PV, PF = lathe([(x, y, f - 0.1, 1.05 * rb), (x, y, c + 0.2, 1.05 * rb)], 8, turn, cap=True,
                                   tip=(x, y, c + 0.3))
                    solids.append(("disk", x, y, 1.15 * rb, f - 0.2, c + 0.5))
                    placed.add(x, y, f, 1.15 * rb)
                    made("column", V, F, g, (PV, PF, TAG["column"]))
                else:
                    skip("column_room")
            elif u < (acc := acc + pr):
                R = 0.4 + 0.8 * rng.uniform()
                if route_at(x, y, f) >= 0.3 + R and placed.free(x, y, f, R):
                    ring = circle(14)
                    for step in range(2 + int(4 * rng.uniform())):
                        cx_, cy_ = x + 0.55 * R * step * DIR8[wdir[idx]][0], y + 0.55 * R * step * DIR8[wdir[idx]][1]
                        Rk = R * (1.0 - 0.14 * step)
                        radii = [Rk * rng.uniform(0.75, 1.2) for _ in ring]
                        fl = []
                        for (ex, ey), rk_ in zip(ring, radii):
                            fz, _ = iv(cx_ + rk_ * ex, cy_ + rk_ * ey, f + 0.3)
                            fl.append(fz if fz is not None and abs(fz - f) < 0.25 else f)
                        hd = rng.uniform(0.03, 0.08)
                        V, F = rim(cx_, cy_, ring, radii, fl, hd, rng.uniform(0.1, 0.2))
                        made("rimstone", V, F, g)
                        V, F = pool(cx_, cy_, ring, [r_ - 0.04 for r_ in radii], min(fl) + 0.75 * hd)
                        made("pool", V, F, g)
                    placed.add(x, y, f, R)
                else:
                    skip("rim_room")
            elif u < (acc := acc + px):
                if route_at(x, y, f) >= 0.3 + 0.45 and placed.free(x, y, f, 0.4):
                    for _k in range(3 + int(7 * rng.uniform())):
                        bx, by = x + rng.uniform(-0.35, 0.35), y + rng.uniform(-0.35, 0.35)
                        fz, _ = iv(bx, by, f + 0.2)
                        if fz is None or abs(fz - f) > 0.15:
                            continue
                        L = rng.uniform(0.06, 0.28)
                        V, F = crystal((bx, by, fz), (rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), 1.0), L,
                                       rng.uniform(0.012, 0.045))
                        made("crystal", V, F, g)
                    placed.add(x, y, f, 0.4)
            elif u < (acc := acc + pk):
                for _k in range(1 + int(3 * rng.uniform() ** 2)):
                    bx, by = x + rng.uniform(-0.3, 0.3), y + rng.uniform(-0.3, 0.3)
                    fz, _ = iv(bx, by, f + 0.2)
                    if fz is None or abs(fz - f) > 0.15 or not inside(bx, by):
                        continue
                    s = 0.06 + 0.26 * rng.uniform() ** 2
                    sx, sy, sz = s, s * rng.uniform(0.55, 1.0), s * rng.uniform(0.3, 0.65)
                    fs = seen_floor(bx, by, fz + 0.3)   # on the floor you see (its scallops lower it a little)
                    if fs is not None and fs < fz:
                        fz = fs
                    if route_at(bx, by, fz) < 0.2 + s or not placed.free(bx, by, fz, 0.5 * s):
                        continue
                    V, F, _L = block(bx, by, fz, sx, sy, sz, rng.turn(), rng, C.TC_V, C.TC_F, rng.uniform(0.2, 0.4))
                    placed.add(bx, by, fz, 0.5 * s)
                    made("rock", V, F, g)
        # ---- the wall: sheets, shelves, bosses, crusts, wall crystals, gypsum flowers, helictites
        if floor_ok[idx] and hang_ok[idx] and wd[idx] <= 1.9 and h >= 1.3:
            wr = C.Rng(seed, 77, int(cand[idx, 4]), int(cand[idx, 5]), int(cand[idx, 6]))
            wu = wr.uniform()
            acc_w = 0.0
            for kind_w in ("sheet", "shelf", "boss", "crust", "crystal", "flower", "helictite"):
                acc_w += 0.085 * (1.4 if wd[idx] < NARROW_WALL else 1.0) * w.get(kind_w, 0.0)
                if wu < acc_w:
                    if placed_w.free(x, y, f, 0.55):
                        if wall_feature(kind_w, x, y, f, c, int(wdir[idx]), wr, g):
                            placed_w.add(x, y, f, 0.55)
                    else:
                        skip("wall_room")
                    break
        # ---- the roof
        tipmin = max(f, float(fnear[idx])) + DECOR_HEAD
        if not hang_ok[idx] or c - tipmin < 0.3:
            continue
        pt = 0.12 * w.get("stalactite", 0.0)
        pi_ = pt + 0.12 * w.get("icicle", 0.0)
        pu = pi_ + (0.08 * w.get("curtain", 0.0) if (wd[idx] <= 1.2 and h >= 3.2) else 0.0)
        px = pu + 0.04 * w.get("crystal", 0.0)
        if u2 < pi_:
            ice = u2 >= pt
            n = (4 + int(16 * rng.uniform() ** 2)) if ice else (3 + int(14 * rng.uniform() ** 2))
            spread = rng.uniform(0.4, 1.3)
            for k in range(n):
                ox, oy = (rng.uniform(-spread, spread), rng.uniform(-spread, spread)) if k else (0.0, 0.0)
                if ox * ox + oy * oy > spread * spread:
                    continue
                xm, ym = x + ox, y + oy
                if not inside(xm, ym):
                    continue
                fm, cm = iv(xm, ym, c - 0.2)
                if cm is None or fm is None or abs(cm - c) > 0.8:
                    continue
                low = max(tipmin, fm + DECOR_HEAD)
                room = cm - low
                if room < 0.05:
                    continue
                q = rng.uniform()
                L = min((0.08 + 1.3 * q * q * q) if ice else (0.06 + 2.4 * q * q * q * q), room)
                if roof_off(xm, ym, cm):
                    continue
                if ice:
                    rb = 0.012 + 0.05 * L
                elif L < 0.4 and rng.uniform() < 0.55:
                    rb = rng.uniform(0.005, 0.011)  # a straw
                elif L >= 0.4 and rng.uniform() < 0.12:
                    rb = rng.uniform(0.005, 0.009)  # a long soda straw
                else:
                    rb = min(0.02 + 0.1 * L * rng.uniform(0.6, 1.4), 0.45)
                # a big one has its stalagmite under it, on a floor off the route; where the two would all but
                # meet, they are one column
                if not ice and L > 0.6 and rb > 0.02 and rng.uniform() < 0.5 * w.get("stalagmite", 0.0):
                    hm = min(0.6 + 1.9 * rng.uniform() ** 2, cm - fm - 0.6)
                    rc = max(1.4 * rb, 0.15)
                    meet = (cm - L) - (fm + hm) < 0.6 and w.get("column", 0.0) > 0
                    if meet and route_at(xm, ym, fm) >= ROUTE_KEEP + 1.12 * rc and placed.free(xm, ym, fm, 1.12 * rc):
                        turn = rng.turn()
                        V, F = column(xm, ym, fm, cm, rc, turn, rng)
                        PV, PF = lathe([(xm, ym, fm - 0.1, 1.05 * rc), (xm, ym, cm + 0.2, 1.05 * rc)], 8, turn,
                                       cap=True, tip=(xm, ym, cm + 0.3))
                        solids.append(("disk", xm, ym, 1.15 * rc, fm - 0.2, cm + 0.5))
                        placed.add(xm, ym, fm, 1.15 * rc)
                        made("column", V, F, g, (PV, PF, TAG["column"]))
                        continue
                    mite(xm + rng.uniform(-0.1, 0.1), ym + rng.uniform(-0.1, 0.1), fm, cm, rng, g, w,
                         tall=hm >= COLLIDE_MIN and rng.uniform() < 0.6)
                V, F = stalactite(xm, ym, cm, L, rb, rng.turn(), rng, icicle=ice)
                tip_ = V[int(np.argmin(V[:, 2]))]
                ft_, _c = iv(float(tip_[0]), float(tip_[1]), float(tip_[2]) - 0.05)
                if ft_ is not None and tip_[2] - ft_ < DECOR_HEAD:   # the bent tip hangs over a higher floor
                    skip("tip_head")
                    continue
                made("icicle" if ice else ("straw" if rb < 0.012 else "stalactite"), V, F, g)
        elif u2 < pu:
            Lc = rng.uniform(1.0, 3.2)
            amp = rng.uniform(0.07, 0.16)
            wave = rng.uniform(0.22, 0.4)
            phase = rng.uniform()
            drop = rng.uniform(0.5, 1.8)
            res = drape(x, y, c, int(wdir[idx]), Lc, drop, amp, wave, phase, tipmin)
            if res is not None:
                made("curtain", res[0], res[1], g)
            else:
                skip("curtain_room")
        elif u2 < px:
            for _k in range(3 + int(6 * rng.uniform())):
                bx, by = x + rng.uniform(-0.4, 0.4), y + rng.uniform(-0.4, 0.4)
                if not inside(bx, by):
                    continue
                _, cm = iv(bx, by, c - 0.2)
                if cm is None or cm - 0.3 < tipmin:
                    continue
                cm = seen_roof(bx, by, cm - 0.3) or cm   # on the roof you see
                V, F = crystal((bx, by, cm), (rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), -1.0),
                               rng.uniform(0.06, 0.25), rng.uniform(0.012, 0.04))
                made("crystal", V, F, g)
        elif u2 < px + 0.05 * w.get("helictite", 0.0):
            for _k in range(1 + int(3 * rng.uniform())):
                bx, by = x + rng.uniform(-0.3, 0.3), y + rng.uniform(-0.3, 0.3)
                if not inside(bx, by):
                    continue
                _, cm = iv(bx, by, c - 0.2)
                if cm is None or cm - 0.3 < tipmin:
                    continue
                cm = seen_roof(bx, by, cm - 0.3) or cm   # on the roof you see
                V, F = forms.helictite((bx, by, cm), (rng.uniform(-0.5, 0.5), rng.uniform(-0.5, 0.5), -1.0),
                                       rng.uniform(0.12, 0.5), rng.uniform(0.008, 0.02), rng)
                if float(V[:, 2].min()) < tipmin or not pieces_ok(V):
                    continue
                made("helictite", V, F, g)
    # ---- the showpieces: a few large formations in the big chambers, where a walker on a route sees them
    n_show = int(sec.d.get("showpieces", SHOWPIECES.get(sec.key, 0)))
    rep["showpieces"] = {"wanted": n_show, "made": 0, "kinds": {}}
    if n_show:
        def tall_mite(xm, ym, fm, cm, hh, rb, rng, g_, shape):
            if route_at(xm, ym, fm) < ROUTE_KEEP + 1.12 * rb or not placed.free(xm, ym, fm, 1.12 * rb):
                return False
            turn = rng.turn()
            V, F = stalagmite(xm, ym, fm, hh, rb, turn, rng, shape=shape)
            if not pieces_ok(V):
                return False
            PV, PF = lathe([(xm, ym, fm - 0.1, rb), (xm, ym, fm + 0.5 * hh, 0.75 * rb)], 6, turn,
                           tip=(xm, ym, fm + hh), cap=True)
            solids.append(("disk", xm, ym, 1.12 * rb, fm - 0.2, fm + SOLID_TOP))
            placed.add(xm, ym, fm, 1.12 * rb)
            made("stalagmite", V, F, g_, (PV, PF, TAG["stalagmite"]))
            return True

        def big_column(xm, ym, fm, cm, rb, rng, g_):
            if route_at(xm, ym, fm) < ROUTE_KEEP + 1.12 * rb or not placed.free(xm, ym, fm, 1.12 * rb):
                return False
            turn = rng.turn()
            V, F = column(xm, ym, fm, cm, rb, turn, rng)
            if not pieces_ok(V):
                return False
            PV, PF = lathe([(xm, ym, fm - 0.1, 1.05 * rb), (xm, ym, cm + 0.2, 1.05 * rb)], 8, turn, cap=True,
                           tip=(xm, ym, cm + 0.3))
            solids.append(("disk", xm, ym, 1.15 * rb, fm - 0.2, cm + 0.5))
            placed.add(xm, ym, fm, 1.15 * rb)
            made("column", V, F, g_, (PV, PF, TAG["column"]))
            return True

        def chandelier(x_, y_, f_, c_, g_, rng):
            Lmax = c_ - f_ - DECOR_HEAD - 0.1
            if Lmax < 1.0:
                return 0
            n_ = 8 + int(6 * rng.uniform())
            spread = rng.uniform(1.0, 1.6)
            done = 0
            big = []
            for k in range(n_):
                ox, oy = (rng.uniform(-spread, spread), rng.uniform(-spread, spread)) if k else (0.0, 0.0)
                if ox * ox + oy * oy > spread * spread:
                    continue
                xm, ym = x_ + ox, y_ + oy
                if not inside(xm, ym):
                    continue
                fm, cm = iv(xm, ym, c_ - 0.2)
                if cm is None or fm is None or abs(cm - c_) > 0.8:
                    continue
                room = cm - (max(fm, f_) + DECOR_HEAD)
                if room < 0.5 or roof_off(xm, ym, cm):
                    continue
                near = 1.0 - (ox * ox + oy * oy) / (spread * spread)
                L = min(room, Lmax) * (0.3 + 0.7 * near) * rng.uniform(0.7, 1.0)
                rb = min(0.05 + 0.14 * L, 0.5) * rng.uniform(0.8, 1.2)
                V, F = stalactite(xm, ym, cm, L, rb, rng.turn(), rng)
                tip_ = V[int(np.argmin(V[:, 2]))]
                ft_, _c = iv(float(tip_[0]), float(tip_[1]), float(tip_[2]) - 0.05)
                if (ft_ is not None and tip_[2] - ft_ < DECOR_HEAD) or not pieces_ok(V):
                    continue
                made("stalactite", V, F, g_)
                done += 1
                if L > 1.0:
                    big.append((xm, ym, fm, cm, L, rb))
            for xm, ym, fm, cm, L, rb in big[:3]:   # a stalagmite under the biggest hanging ones, or a column
                gap = (cm - L) - fm
                if gap < 0.9:
                    big_column(xm, ym, fm, cm, max(1.3 * rb, 0.2), rng, g_)
                else:
                    hh = min(gap - 0.7, rng.uniform(0.8, 2.4))
                    if hh >= COLLIDE_MIN:
                        tall_mite(xm, ym, fm, cm, hh, min(0.1 + 0.18 * hh, 0.5), rng, g_, None)
            return done

        def forest(x_, y_, f_, c_, g_, rng):
            done = 0
            for k in range(4 + int(3 * rng.uniform())):
                ox, oy = (rng.uniform(-1.8, 1.8), rng.uniform(-1.8, 1.8)) if k else (0.0, 0.0)
                xm, ym = x_ + ox, y_ + oy
                if not inside(xm, ym):
                    continue
                fm, cm = iv(xm, ym, f_ + 0.3)
                if fm is None or abs(fm - f_) > 0.15:
                    continue
                hh = min(rng.uniform(1.2, 3.2), cm - fm - 0.8)
                if hh < COLLIDE_MIN:
                    continue
                if tall_mite(xm, ym, fm, cm, hh, min(0.1 + 0.15 * hh, 0.5) * rng.uniform(0.8, 1.2), rng, g_,
                             ("candle", "stack", "cone", "cone")[int(rng.uniform() * 4) % 4]):
                    done += 1
            return done

        def blades(x_, y_, f_, c_, g_, rng):
            spread = rng.uniform(0.5, 0.9)
            if route_at(x_, y_, f_) < ROUTE_KEEP + spread + 0.2 or not placed.free(x_, y_, f_, spread + 0.2):
                return 0
            parts, top = [], 0.0
            for _k in range(6 + int(5 * rng.uniform())):
                bx, by = x_ + rng.uniform(-spread, spread), y_ + rng.uniform(-spread, spread)
                fz, cz = iv(bx, by, f_ + 0.2)
                if fz is None or abs(fz - f_) > 0.15 or not inside(bx, by):
                    continue
                L = min(rng.uniform(0.6, 1.9), cz - fz - 0.8)
                if L < 0.3:
                    continue
                lean = rng.uniform(-0.45, 0.45), rng.uniform(-0.45, 0.45)
                parts.append(crystal((bx, by, fz), (lean[0], lean[1], 1.0), L, rng.uniform(0.045, 0.11)))
                top = max(top, L)
            if len(parts) < 3 or not pieces_ok(np.concatenate([p_[0] for p_ in parts])):
                return 0
            turn = rng.turn()
            PV, PF = lathe([(x_, y_, f_ - 0.1, spread), (x_, y_, f_ + 0.5 * top, 0.7 * spread)], 6, turn,
                           tip=(x_, y_, f_ + top), cap=True)
            solids.append(("disk", x_, y_, 1.1 * spread, f_ - 0.2, f_ + SOLID_TOP))
            placed.add(x_, y_, f_, 1.1 * spread)
            for k, (V, F) in enumerate(parts):
                made("crystal", V, F, g_, (PV, PF, TAG["crystal"]) if k == 0 else None)
            return len(parts)

        def terrace(x_, y_, f_, R, k_dir, g_, rng, count):
            """Rimstone steps: `count` dams stepping out from the wall, each smaller, each with its pool."""
            ring = circle(14)
            done = 0
            for step in range(count):
                cx_ = x_ + 0.55 * R * step * DIR8[k_dir][0]
                cy_ = y_ + 0.55 * R * step * DIR8[k_dir][1]
                Rk = R * (1.0 - 0.14 * step)
                radii = [Rk * rng.uniform(0.75, 1.2) for _ in ring]
                fl = []
                for (ex, ey), rk_ in zip(ring, radii):
                    fz, _c = iv(cx_ + rk_ * ex, cy_ + rk_ * ey, f_ + 0.3)
                    fl.append(fz if fz is not None and abs(fz - f_) < 0.25 else f_)
                hd = rng.uniform(0.04, 0.1)
                V, F = rim(cx_, cy_, ring, radii, fl, hd, rng.uniform(0.1, 0.2))
                if not pieces_ok(V):
                    continue
                made("rimstone", V, F, g_)
                V, F = pool(cx_, cy_, ring, [r_ - 0.04 for r_ in radii], min(fl) + 0.75 * hd)
                made("pool", V, F, g_)
                done += 1
            return done

        gh = Cz - Fz
        base_ok = floor_ok & hang_ok & (flat < 0.12)
        pools = {
            "open": np.nonzero(base_ok & (gh >= 4.5) & (wd >= 1.8) & (route >= 2.2) & (route <= 12.0))[0],
            "wall": np.nonzero(base_ok & (gh >= 3.6) & (wd >= 0.7) & (wd <= 3.4) & (route >= 1.2) & (route <= 14.0))[0],
        }
        for nm_ in pools:
            ix = pools[nm_]
            pools[nm_] = ix[np.argsort(hash3(cand[ix, 4], cand[ix, 5], 9, seed), kind="stable")] if len(ix) else ix
        seq = SHOW_SEQ.get(sec.key, SHOW_SEQ["default"])
        chosen = []
        def try_kind(si, kind):
            pool_ = pools["wall" if kind in ("drape", "cascade", "flowers") else "open"]
            tries = 0
            for idx in pool_:
                x, y, f, c = float(X[idx]), float(Y[idx]), float(Fz[idx]), float(Cz[idx])
                if any((x - px_) ** 2 + (y - py_) ** 2 < 49.0 for px_, py_ in chosen):
                    continue
                tries += 1
                if tries > 60:
                    break
                g = int(geo[idx])
                rng = C.Rng(seed, 99, si, int(cand[idx, 4]), int(cand[idx, 5]))
                tipmin = max(f, float(fnear[idx])) + DECOR_HEAD
                ok = 0
                if kind == "chandelier":
                    ok = chandelier(x, y, f, c, g, rng) >= 3
                elif kind == "column":
                    rb = rng.uniform(0.45, 0.8)
                    ok = big_column(x, y, f, c, rb, rng, g)
                elif kind == "forest":
                    ok = forest(x, y, f, c, g, rng) >= 3
                elif kind == "blades":
                    ok = blades(x, y, f, c, g, rng) >= 3
                elif kind == "drape":
                    Lc = rng.uniform(3.5, 6.5)
                    drop = min(rng.uniform(2.0, 4.5), c - f - DECOR_HEAD - 0.2)
                    if drop >= 1.2:
                        res = drape(x, y, c, int(wdir[idx]), Lc, drop, rng.uniform(0.12, 0.25), rng.uniform(0.35, 0.6),
                                    rng.uniform(), tipmin, reach=4.5, jag=0.25, thick=0.06)
                        if res is not None and pieces_ok(res[0]):
                            made("curtain", res[0], res[1], g)
                            ok = 1
                elif kind == "cascade":
                    ok = wall_feature("sheet", x, y, f, c, int(wdir[idx]), rng, g, big=True)
                    if ok:
                        terrace(x, y, f, rng.uniform(0.8, 1.3), int(wdir[idx]), g, rng, 3 + int(3 * rng.uniform()))
                elif kind == "flowers":
                    n_ok = 0
                    dx_, dy_ = DIR8[int(wdir[idx])]
                    for k in range(8):
                        along = -1.4 + 0.4 * k
                        xx, yy = x - dy_ * along, y + dx_ * along
                        n_ok += bool(wall_feature("flower", xx, yy, f, c, int(wdir[idx]), rng, g))
                    ok = n_ok >= 3
                if ok:
                    chosen.append((x, y))
                    rep["showpieces"]["made"] += 1
                    rep["showpieces"]["kinds"][kind] = rep["showpieces"]["kinds"].get(kind, 0) + 1
                    return True
            return False

        for si in range(n_show):
            for jj in range(len(seq)):
                if try_kind(si, seq[(si + jj) % len(seq)]):
                    break


    rep["pieces"] = len(pieces)
    rep["triangles"] = int(sum(len(p[1]) for p in pieces))
    rep["proxy_triangles"] = int(sum(len(p[1]) for p in proxies))
    return pieces, proxies, solids, rep


# ---------------------------------------------------------------- how far each piece sits off the shell

GAP_CELL = 0.5      # metres: the hash grid the shell's vertices are sorted into (the search reaches one cell round)
GAP_MAX = 0.03      # metres: a piece whose nearest vertex is further than this off the shell floats (the checks')


def shell_normals(V, F):
    """Area-weighted unit vertex normals of the shell, turned toward the air (the field's + side: the core's shell is
    wound with its faces' normals into the rock, so they are flipped)."""
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    fn = np.cross(b - a, c - a)
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    return N / np.maximum(np.sqrt((N * N).sum(1)), 1e-12)[:, None]


class ShellIndex:
    """The shell's vertices by GAP_CELL cell, for the signed distance of points to the shell (+ in the air): the
    distance along the nearest vertex's normal (exact on a plane; the shell's vertices are 0.125 m apart). A point
    with no shell vertex within a cell round gets +GAP_CELL (at least that far)."""

    def __init__(self, V, F, air_sign=1.0):
        self.V = np.asarray(V, np.float64)
        self.N = shell_normals(self.V, np.asarray(F, np.int64)) * air_sign
        self.code = self._code(np.floor(self.V / GAP_CELL).astype(np.int64))
        self.order = np.argsort(self.code, kind="stable")
        self.sorted = self.code[self.order]

    @staticmethod
    def _code(k):
        o = 1 << 19
        return ((k[:, 0] + o) << 40) | ((k[:, 1] + o) << 20) | (k[:, 2] + o)

    def signed(self, P):
        P = np.asarray(P, np.float64).reshape(-1, 3)
        kc = np.floor(P / GAP_CELL).astype(np.int64)
        best = np.full(len(P), np.inf)
        arg = np.full(len(P), -1, np.int64)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    q = self._code(kc + np.array([dx, dy, dz]))
                    lo = np.searchsorted(self.sorted, q, "left")
                    hi = np.searchsorted(self.sorted, q, "right")
                    for j in range(int((hi - lo).max()) if len(q) else 0):
                        m = lo + j < hi
                        idx = self.order[lo[m] + j]
                        d2 = ((self.V[idx] - P[m]) ** 2).sum(1)
                        w = np.nonzero(m)[0]
                        better = d2 < best[w]
                        best[w[better]] = d2[better]
                        arg[w[better]] = idx[better]
        s = np.full(len(P), GAP_CELL)
        ok = arg >= 0
        s[ok] = ((P[ok] - self.V[arg[ok]]) * self.N[arg[ok]]).sum(1)
        return s


def air_sign(V, F, air_points):
    """+1 when the shell's vertex normals (as `shell_normals` makes them) point into the air at the given points in
    the air (spawns), else -1."""
    idx = ShellIndex(V, F)
    s = idx.signed(air_points)
    near = np.abs(s) < GAP_CELL
    return 1.0 if not near.any() or float(np.median(s[near])) > 0 else -1.0


def open_rim(F):
    """The vertices on a mesh's open edges (edges of one face)."""
    Fa = np.asarray(F, np.int64)
    e = np.sort(np.concatenate([Fa[:, [0, 1]], Fa[:, [1, 2]], Fa[:, [2, 0]]]), 1)
    u, cnt = np.unique(e, axis=0, return_counts=True)
    return np.unique(u[cnt == 1])


def shell_index(sec_d, V, F):
    """A ShellIndex of the shell (V m, F) with its air side found from the section's spawns and seam arrivals (sec_d
    is the section's JSON)."""
    air = np.array([np.add(s["at"], [0.0, 0.0, 1.0]) for s in sec_d.get("spawns", [])]
                   + [np.add(sm["arrival"]["at"], [0.0, 0.0, 1.0]) for sm in sec_d.get("seams", [])])
    return ShellIndex(V, F, air_sign(V, F, air) if len(air) else 1.0)


def piece_gaps(index, V, F, kind, piece):
    """Per piece of the formations (form verts V, faces F, per-face tag `kind` and piece number `piece`): its tag, its
    gap (the least signed distance of its vertices to the shell, 0 when it reaches into the rock) and, for an open
    sheet, its rim's (the greatest signed distance of its open edge's vertices, which must be in the rock)."""
    s = index.signed(V)
    out = []
    order = np.argsort(piece, kind="stable")
    starts = np.r_[0, np.nonzero(np.diff(piece[order]))[0] + 1, len(order)]
    names = {v: k for k, v in TAG.items()}
    for a, b in zip(starts[:-1], starts[1:]):
        fi = order[a:b]
        Fp = F[fi]
        vs = np.unique(Fp)
        tag = int(kind[fi[0]])
        if names.get(tag) in WATER_KINDS:
            continue
        row = {"piece": int(piece[fi[0]]), "kind": names.get(tag, str(tag)), "gap": max(float(s[vs].min()), 0.0),
               "at": [round(float(x), 2) for x in V[vs].mean(0)]}
        if row["kind"] in OPEN_KINDS:
            rim = open_rim(Fp)
            row["rim"] = float(s[rim].max()) if len(rim) else 0.0
        out.append(row)
    return out


def gap_report(rows, limit=GAP_MAX):
    """Sums of piece_gaps' rows: pieces, how many float (gap over `limit`, or an open sheet whose rim stands out of
    the rock by more than it), the worst, and the largest by kind."""
    bad = [r for r in rows if r["gap"] > limit or r.get("rim", -1.0) > limit]
    by = {}
    for r in rows:
        by[r["kind"]] = round(max(by.get(r["kind"], 0.0), r["gap"], r.get("rim", 0.0)), 3)
    worst = max(rows, key=lambda r: max(r["gap"], r.get("rim", 0.0))) if rows else None
    return {"pieces": len(rows), "floating": len(bad), "by_kind_max": by,
            "worst": None if worst is None else {k: (round(v, 3) if isinstance(v, float) else v)
                                                 for k, v in worst.items()},
            "floating_by_kind": {k: sum(1 for r in bad if r["kind"] == k) for k in sorted({r["kind"] for r in bad})}}


def decor_gaps(sec_d, V, F, pieces, limit=GAP_MAX):
    """gap_report of decor's pieces [(V, F, tag, geology)] over the shell (V, F in metres): the shell's air side found
    from the section's spawns and seam arrivals (sec_d is the section's JSON), so `floating` must be 0."""
    index = shell_index(sec_d, V, F)
    if not pieces:
        return gap_report([], limit)
    PV, PF, kind, piece, n = [], [], [], [], 0
    for i, (V_, F_, tag, _g) in enumerate(pieces):
        PV.append(np.asarray(V_, np.float64))
        PF.append(np.asarray(F_, np.int64) + n)
        kind.append(np.full(len(F_), tag, np.int64))
        piece.append(np.full(len(F_), i, np.int64))
        n += len(V_)
    rows = piece_gaps(index, np.concatenate(PV), np.concatenate(PF), np.concatenate(kind), np.concatenate(piece))
    return gap_report(rows, limit)
