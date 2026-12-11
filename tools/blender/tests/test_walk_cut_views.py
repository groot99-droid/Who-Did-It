"""Tests of meshy_walk_cut.py's plain-Python helpers of fix 13 (no Blender: bpy, bmesh and mathutils are stubbed):
the walker's points of a section, the seam arrivals' first views off the trunks, the far trees' trade order and the
tiled UVs of the box-built seam pieces."""

import math
import os
import sys
import types
import unittest

try:
    import numpy  # noqa: F401  meshy_walk_cut needs it
except ImportError:  # no numpy here (plain CI image): skip the whole module
    raise unittest.SkipTest("numpy is not installed")

BLENDER = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, BLENDER)


def _stub(name, **attrs):
    if name in sys.modules:
        return sys.modules[name]
    m = types.ModuleType(name)
    m.__dict__.update(attrs)
    sys.modules[name] = m
    return m


for _name in ("bpy", "bmesh", "mathutils"):  # inside Blender the real modules are there
    try:
        __import__(_name)
    except ImportError:
        _stub(_name)
if not hasattr(sys.modules["mathutils"], "Vector"):
    sys.modules["mathutils"].__dict__.update(Matrix=object, Vector=object)
try:
    __import__("mathutils.bvhtree")
except ImportError:
    sys.modules["mathutils"].bvhtree = _stub("mathutils.bvhtree", BVHTree=object)

import meshy_walk_cut as mc  # noqa: E402
import walk_cut as wc  # noqa: E402


class WalkerPoints(unittest.TestCase):
    def test_section_points_hold_its_own_seam_nodes(self):
        cut = wc.load()
        pts = mc.walker_points(cut, "village_north_woods", [(1.0, 2.0)])
        self.assertEqual(pts[0], (1.0, 2.0))
        nodes = wc.all_seam_nodes(cut)
        own = [q for sides in nodes.values() for side in ("a", "b") if sides[side]["section"] == "village_north_woods"
               for q in sides[side]["arrivals"] + sides[side]["portals"]]
        self.assertEqual(len(pts), 1 + len(own))
        for q in own:
            self.assertIn((float(q["xy"][0]), float(q["xy"][1])), pts)

    def test_every_section_has_seam_points(self):
        cut = wc.load()
        for sec in cut["sections"]:
            self.assertGreater(len(mc.walker_points(cut, sec["id"])), 0, sec["id"])


class SeamView(unittest.TestCase):
    def test_ray_meets_a_circle_ahead_only(self):
        c = [("t", 3.0, 0.0, 0.5)]
        d, who = mc.ray_circles(0.0, 0.0, 0.0, c)
        self.assertAlmostEqual(d, 2.5)
        self.assertEqual(who, "t")
        self.assertEqual(mc.ray_circles(0.0, 0.0, 180.0, c)[1], None)
        self.assertEqual(mc.ray_circles(3.0, 0.2, 90.0, c), (0.0, "t"))   # inside its reach

    def test_clear_view_keeps_its_facing(self):
        f, run, who = mc.seam_view(0.0, 0.0, 90.0, [("far", 0.0, 10.0, 0.45)])
        self.assertEqual((f, who), (90.0, None))
        self.assertGreaterEqual(run, mc.SEAM_VIEW_M)

    def test_trunk_to_one_side_turns_within_the_contract(self):
        # a trunk 1.8 m off, 35 degrees to the left (within the view's spread): a turn to the right clears it
        a = math.radians(35.0)
        tr = [("t", 1.8 * math.cos(a), 1.8 * math.sin(a), mc.TRUNK_R)]
        f, run, who = mc.seam_view(0.0, 0.0, 0.0, tr)
        self.assertIsNone(who)
        self.assertLess(f, 0.0)
        self.assertLessEqual(abs(f), mc.SEAM_TURN_MAX)
        self.assertLess(mc.SEAM_TURN_MAX, 15.0)   # docs/walk-areas.md section 6: within 15 degrees of the travel
        self.assertGreaterEqual(run, mc.SEAM_VIEW_M)

    def test_trunk_dead_ahead_is_named(self):
        f, run, who = mc.seam_view(0.0, 0.0, 0.0, [("t", 1.2, 0.0, mc.TRUNK_R)])
        self.assertEqual(who, "t")
        self.assertLess(run, mc.SEAM_VIEW_M)
        self.assertLessEqual(abs(f), mc.SEAM_TURN_MAX)


class Trade(unittest.TestCase):
    def test_farthest_first_and_the_near_kept(self):
        pts = [(0.0, 0.0)]
        trees = [("a", 5.0, 0.0), ("b", 50.0, 0.0), ("c", 30.0, 0.0), ("d", 0.0, -25.0)]
        order = mc.demote_order(trees, pts, 20.0)
        self.assertEqual([n for _d, n in order], ["b", "c", "d"])
        self.assertEqual(len(mc.demote_order(trees, [], 20.0)), 4)   # no walker's point: every tree is far


class TiledUV(unittest.TestCase):
    def test_box_uv_runs_along_the_box(self):
        u, v = (1.0, 0.0), (0.0, 1.0)
        # a side face (2): along u and up, in repeats of 2 m
        self.assertEqual(mc.box_uv((4.0, 1.0, 3.0), u, v, 2, 2.0), (2.0, 1.5))
        # the top (5): along u and across
        self.assertEqual(mc.box_uv((4.0, 1.0, 3.0), u, v, 5, 2.0), (2.0, 0.5))
        # an end (0): across and up
        self.assertEqual(mc.box_uv((4.0, 1.0, 3.0), u, v, 0, 2.0), (0.5, 1.5))

    def test_box_uv_turns_with_the_yaw(self):
        a = math.radians(90.0)
        u, v = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        s, t = mc.box_uv((0.0, 3.0, 1.0), u, v, 2, 1.0)
        self.assertAlmostEqual(s, 3.0)
        self.assertAlmostEqual(t, 1.0)


if __name__ == "__main__":
    unittest.main()
