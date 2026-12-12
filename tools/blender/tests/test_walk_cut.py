"""Tests of the village cut's plan (walk_cut.py and walk_areas/village_cut.json), in plain Python: the cut is valid,
its seam nodes are where the design's build list puts them (docs/walk-areas.md, section 6), its barriers are laid as
the design counts them, and each section takes the objects the rules give it."""

import math
import os
import sys
import unittest

BLENDER = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, BLENDER)
import walk_cut as wc  # noqa: E402

MODELS = {"drystone_wall@walk": (3.97, 0.79), "split_rail_fence@walk": (7.75, 1.96), "boulder_set@walk": (2.49, 2.41)}


class Cut(unittest.TestCase):
    def setUp(self):
        self.cut = wc.load()
        self.S = wc.sections_by_id(self.cut)

    def test_valid(self):
        self.assertEqual(wc.validate(self.cut), [])

    def test_six_sections_seven_seams(self):
        self.assertEqual(sorted(self.S), ["village_east_hills", "village_mill_lane", "village_north_woods",
                                          "village_square", "village_station_street", "village_west_woods"])
        self.assertEqual(len(self.cut["seams"]), 7)
        self.assertEqual(self.cut["hub"], "village_square")

    def test_polygons_tile_the_walk_region(self):
        # the six polygons cover the old walk region (-112, -40, 206, 142) once: their areas add up to it
        total = sum(wc.poly_area(s["polygon"]) for s in self.cut["sections"])
        self.assertAlmostEqual(total, (206 + 112) * (142 + 40), places=6)
        for x in range(-110, 206, 7):
            for y in range(-39, 142, 7):
                owners = [s["id"] for s in self.cut["sections"] if wc.poly_contains(s["polygon"], x + 0.31, y + 0.17)]
                self.assertEqual(len(owners), 1, (x, y, owners))

    def test_row_counts(self):
        self.assertEqual(wc.row_count(4.4), 3)
        self.assertEqual(wc.row_count(5.0), 3)
        self.assertEqual(wc.row_count(2.0), 1)
        self.assertEqual(wc.row_count(1.0), 1)
        self.assertEqual(wc.row_count(5.4), 3)
        self.assertEqual(wc.row_count(5.5), 4)

    def test_seam_nodes_as_the_build_list_places_them(self):
        N = wc.all_seam_nodes(self.cut)
        want = {  # build_list.md step 7: side a portals, then side b's x or y
            "shore_trail_gate": ([(-48.65, -21.53), (-48.65, -23.00), (-48.65, -24.47)], -49.55, -50.75, -47.45),
            "station_crossing": ([(46.55, 6.53), (46.55, 8.00), (46.55, 9.47)], 47.45, 48.65, 45.35),
            "mill_lane_gate": ([(69.55, -15.17), (69.55, -13.70), (69.55, -12.23)], 70.45, 71.65, 68.35),
            "outlaws_trail_stile": ([(129.55, 19.60)], 130.45, 131.65, 128.35),
            "beck_gate": ([(129.55, 9.53), (129.55, 11.00), (129.55, 12.47)], 130.45, 131.65, 128.35),
            "mass_path_gate": ([(-48.65, 54.97), (-48.65, 53.50), (-48.65, 52.03)], -49.55, -50.75, -47.45),
        }
        for sid, (pa, bx, barr, aarr) in want.items():
            got = [p["xy"] for p in N[sid]["a"]["portals"]]
            for g, w in zip(got, pa):
                self.assertAlmostEqual(g[0], w[0], places=2, msg=sid)
                self.assertAlmostEqual(g[1], w[1], places=2, msg=sid)
            self.assertEqual(len(got), len(pa))
            for p in N[sid]["b"]["portals"]:
                self.assertAlmostEqual(p["xy"][0], bx, places=2)
            for p in N[sid]["b"]["arrivals"]:
                self.assertAlmostEqual(p["xy"][0], barr, places=2)
            for p in N[sid]["a"]["arrivals"]:
                self.assertAlmostEqual(p["xy"][0], aarr, places=2)
        yl = N["yard_limit_gate"]
        self.assertEqual([p["xy"] for p in yl["a"]["portals"]], [(49.1667, 91.55), (47.5, 91.55), (45.8333, 91.55)])
        self.assertEqual({p["xy"][1] for p in yl["a"]["arrivals"]}, {90.35})
        self.assertEqual({p["xy"][1] for p in yl["b"]["portals"]}, {92.45})
        self.assertEqual({p["xy"][1] for p in yl["b"]["arrivals"]}, {93.65})

    def test_seam_extras_and_facing(self):
        N = wc.all_seam_nodes(self.cut)
        p = N["station_crossing"]["a"]["portals"][1]
        self.assertEqual(p["name"], "Portal_seam_station_crossing_a_2")
        self.assertEqual(p["extras"], dict(to="overworld", toSpawn="seam_station_crossing_b_2", kind="gate",
                                           wdi_portal_id="seam_station_crossing_a_2", wdi_seam="station_crossing",
                                           wdi_seam_kind="level_crossing", wdi_width_m=4.4))
        arr = N["station_crossing"]["b"]["arrivals"][1]
        self.assertEqual(arr["name"], "Spawn_overworld_seam_station_crossing_b_2")
        self.assertFalse(arr["extras"]["wdi_picker"])
        self.assertAlmostEqual(arr["facing_deg"], 0.0)          # into Station Street: east
        self.assertAlmostEqual(N["station_crossing"]["a"]["arrivals"][0]["facing_deg"], 180.0)
        self.assertEqual(N["outlaws_trail_stile"]["a"]["portals"][0]["extras"]["wdi_seam_kind"], "stile")

    def test_every_node_in_its_own_section(self):
        for sid, sides in wc.all_seam_nodes(self.cut).items():
            for side in ("a", "b"):
                P = self.S[sides[side]["section"]]["polygon"]
                for p in sides[side]["portals"] + sides[side]["arrivals"]:
                    self.assertTrue(wc.poly_contains(P, *p["xy"]), (sid, p["name"]))

    def test_barrier_counts_as_the_design_prices_them(self):
        pieces = wc.barrier_pieces(self.cut, MODELS)
        by = {}
        for p in pieces:
            by.setdefault(p["kind"], 0)
            by[p["kind"]] += 1
        self.assertEqual(by["drystone_wall"], 152)  # round 4: b01a gone, the west gate moved 3 m south
        self.assertEqual(by["fence"], 14)     # 16 priced: the two box-built stubs (b04, b08a) are gate leaves and a post
        self.assertEqual(by["rock_line"], 2)
        self.assertEqual(by["box_gate"], 1)
        self.assertEqual(by["box_post"], 1)

    def test_fences_laid_beside_the_line(self):
        for p in wc.barrier_pieces(self.cut, MODELS):
            if p["barrier"].startswith("b03"):
                self.assertAlmostEqual(p["centre"][0], 47.0 + 0.98)
            if p["barrier"].startswith("b07"):
                self.assertAlmostEqual(p["centre"][0], 44.0 - 0.98)

    def test_a_trunk_splits_a_stretch(self):
        trunks = [("pine", -49.21, 35.02, 0.47)]
        pieces = [p for p in wc.barrier_pieces(self.cut, MODELS, trunks) if p["barrier"] == "b01b_west_wall"]
        self.assertTrue(all(p["along"][1] <= 55.82 - 0.47 + 1e-6 or p["along"][0] >= 55.82 + 0.47 - 1e-6 for p in pieces))
        self.assertTrue(any("pine" in p["blocked_by"] for p in pieces))

    def test_lay(self):
        self.assertEqual(wc.lay(10.0, 4.0), [(0.0, 4.0), (4.0, 8.0), (8.0, 10.0)])
        self.assertEqual(wc.lay(10.0, 4.0, [(3.5, 4.5)]), [(0.0, 3.5), (4.5, 8.5), (8.5, 10.0)])

    def test_edge_walls(self):
        E = wc.edge_walls(self.cut, "village_square", MODELS)
        self.assertEqual(sum(1 for w in E["walls"] if w["why"] == "edge"), len(self.S["village_square"]["polygon"]))
        west = [w for w in E["walls"] if w["why"] == "b01b_west_wall"][0]
        # the Village lies east of its west wall: the inner plane stands 0.28 m east of x -49.1
        self.assertAlmostEqual(west["a"][0] + west["inset"] * west["nrm"][0], -49.1 + wc.DRYSTONE_INSET)
        boxes = {b["why"] for b in E["boxes"]}
        self.assertEqual(boxes, {"b05_end_of_line"})          # the railway fences stand on Station Street's side
        Ess = wc.edge_walls(self.cut, "village_station_street", MODELS)
        self.assertEqual({b["why"] for b in Ess["boxes"]}, {"b03a_railway_fence", "b03b_railway_fence", "b05_end_of_line"})

    def test_gate_points_and_lens(self):
        pts = wc.gate_points(self.cut, "village_square")
        self.assertEqual(len(pts), 2 * 2 * 2 * 3)    # two seams, two sides, portals and arrivals, three points
        p = dict(xy=(0.0, 0.0), facing_deg=0.0)
        self.assertTrue(wc.in_lens(p, (10, -1), (11, 1), 30, 56.6))
        self.assertFalse(wc.in_lens(p, (-11, -1), (-10, 1), 30, 56.6))
        self.assertFalse(wc.in_lens(p, (40, -1), (41, 1), 30, 56.6))

    def test_plan_tiers(self):
        inv = [
            dict(name="Hale_Barn@0.001", cat="buildings", lo=(24.9, 15.0, 0), hi=(35.1, 26.9, 10), loc=(30, 21, 0), tris=19322),
            dict(name="Frostbound_Outpost@0.001", cat="buildings", lo=(155.5, 21.8, 16), hi=(176.6, 42.2, 28), loc=(166, 32, 16), tris=39972),
            dict(name="pine_tall@0.900", cat="trees_near", lo=(0, 0, 0), hi=(1, 1, 1), loc=(10.0, 0.0, 0.0), tris=2966),
            dict(name="pine_tall@0.901", cat="trees_near", lo=(0, 0, 0), hi=(1, 1, 1), loc=(-60.0, 25.0, 0.0), tris=2966),
            dict(name="pine_tall@0.902", cat="trees_near", lo=(0, 0, 0), hi=(1, 1, 1), loc=(-160.0, 0.0, 0.0), tris=2966),
            dict(name="HM_Rock.001", cat="rocks", lo=(150, 0, 0), hi=(151, 1, 1), loc=(150, 0, 0), tris=400),
            dict(name="cliff_section@0.001", cat="rocks", lo=(150, 0, 0), hi=(151, 1, 1), loc=(150, 0, 0), tris=6013),
            dict(name="HM_Ground_A0_00_00", cat="terrain", lo=(-56, -19, 0), hi=(-18.5, 8.5, 1), loc=(0, 0, 0), tris=5196),
            dict(name="HM_GroundSnow_A0_00", cat="terrain", lo=(-56, -27, 0), hi=(-18.5, 8.5, 1), loc=(0, 0, 0), tris=6040),
            dict(name="HM_Ground_B5_10_00", cat="terrain", lo=(158, -22.5, 0), hi=(210, 16, 1), loc=(0, 0, 0), tris=1),
        ]
        plan = wc.plan_section(self.cut, "village_square", inv)
        self.assertEqual(plan["Hale_Barn@0.001"], "full")
        self.assertEqual(plan["Frostbound_Outpost@0.001"], "standin")       # a landmark, 5,000 triangles or more
        self.assertEqual(plan["pine_tall@0.900"], "tree_near")
        self.assertEqual(plan["pine_tall@0.901"], "tree_far")              # 10.9 m west of the Village
        self.assertEqual(plan["pine_tall@0.902"], "tree_card")
        self.assertNotIn("HM_Rock.001", plan)
        self.assertEqual(plan["cliff_section@0.001"], "full")
        self.assertEqual(plan["HM_Ground_A0_00_00"], "ground")
        self.assertEqual(plan["HM_GroundSnow_A0_00"], "ground")
        self.assertEqual(plan["HM_Ground_B5_10_00"], "ground_half")        # 111 m east: half-size images

    def test_tile_of(self):
        self.assertEqual(wc.tile_of("HM_Ground_A0_01_00"), "A0_01")
        self.assertEqual(wc.tile_of("HM_GroundPath_A0_01"), "A0_01")
        self.assertEqual(wc.tile_of("HM_GroundSnow_B5_10"), "B5_10")
        self.assertEqual(wc.tile_of("HM_Ground_C_12"), "C")
        self.assertIsNone(wc.tile_of("HM_GroundSteep"))

    def test_rect_poly_dist(self):
        P = self.S["village_square"]["polygon"]
        self.assertEqual(wc.rect_poly_dist(P, (0, 0), (1, 1)), 0.0)
        self.assertAlmostEqual(wc.rect_poly_dist(P, (50, 0), (51, 1)), 3.0)
        self.assertEqual(wc.rect_poly_dist(P, (-60, -50), (60, 50)), 0.0)    # a box round the whole polygon
        self.assertAlmostEqual(wc.rect_poly_dist(P, (0, 31), (1, 32)), 0.55)  # the notch at the forest gate is outside...
        self.assertEqual(wc.rect_poly_dist(P, (0, 29), (1, 31)), 0.0)        # ... of its edge at y 30.45


if __name__ == "__main__":
    unittest.main()
