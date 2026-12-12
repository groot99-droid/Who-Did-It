"""Tests of the cave builder's plain-Python parts (meshy_cave_build.py), without Blender: the contract's nodes for the
Undermere's first two sections (names, extras, the seam rows only towards built neighbours, the arrivals' distances
and modes), the traversal zones' frames as the viewer reads them, the fill lights, the face split by kit and surface,
the chunks, the lilac and teal guards, the budgets and the look file. numpy only."""

import json
import math
import os
import sys
import unittest

BLENDER = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
UNDERMERE = os.path.join(BLENDER, "meshy_caves", "undermere")
sys.path.insert(0, BLENDER)

try:
    import numpy as np
    import meshy_cave_build as cb
    import meshy_cave_core as core
    import meshy_cave_lightmap as lmap
except ImportError:  # no numpy here
    np = cb = core = lmap = None


def gltf(v):
    """A Blender vector in glTF's axes (the exporter's Y up: x, z, -y)."""
    return np.array([v[0], v[2], -v[1]])


@unittest.skipIf(cb is None, "numpy is not installed")
class CaveBuildTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.look = cb.load_look()
        cls.secs = {}
        for key in ("swallow", "gallery"):
            sec, _w = core.load_section(os.path.join(UNDERMERE, f"{key}.json"))
            cls.secs[key] = (sec, [z.out() for z in core.make_zones(sec)])

    def nodes(self, key, built):
        sec, zones = self.secs[key]
        return cb.contract_nodes(sec.d, sec.net, zones, set(built), self.look)

    def test_look_is_the_networks(self):
        lk = self.look
        self.assertEqual(lk["wdi_exposure"], 2.378414230005442)
        self.assertIs(lk["wdi_baked"], True)
        self.assertIs(lk["wdi_indoor"], True)
        self.assertEqual(lk["fog_color_srgb"].upper(), "#12141C")
        self.assertGreater(lk["fog_density"], 0)
        with open(os.path.join(UNDERMERE, "design.json"), encoding="utf-8") as fh:
            design = json.load(fh)["look"]
        for k in ("wdi_exposure", "fog_color", "fog_density"):
            self.assertEqual(lk[k], design[k])
        text = json.dumps(lk).lower()
        for word in cb.BANNED:
            self.assertNotIn(word, text)
        # teal is never a light colour baked onto rock (the owner has not approved it)
        for part in ("lamp", "fill", "sky"):
            c = cb.hex_lin(lk[part]["colour"])
            self.assertFalse(c[1] > c[0] and c[1] > c[2], part)
        cache = os.path.join(BLENDER, ".cache", "materials")
        if os.path.isdir(cache):
            for kit, v in lk["kits"].items():
                for slug in (v.values() if isinstance(v, dict) else [v]):
                    self.assertTrue(os.path.isdir(os.path.join(cache, slug)), f"{kit}: {slug} is not a locked scan")

    def test_swallow_nodes(self):
        n = self.nodes("swallow", ["gallery"])
        self.assertEqual(n["area"], "under_swallow")
        ex = n["extras"]
        self.assertEqual((ex["wdi_kind"], ex["wdi_scene"]), ("cave", "undermere"))
        self.assertIs(ex["wdi_indoor"], True)
        self.assertIs(ex["wdi_baked"], True)
        self.assertEqual(ex["wdi_exposure"], self.look["wdi_exposure"])
        names = {p["name"]: p for p in n["portals"]}
        self.assertIn("Portal_um.swallow_out", names)
        self.assertEqual(names["Portal_um.swallow_out"]["extras"],
                         {"to": "overworld", "toSpawn": "mouth_swallow", "kind": "cave_mouth",
                          "wdi_portal_id": "um.swallow_out"})
        seam = names["Portal_seam_swallow_gallery_a_1"]["extras"]
        self.assertEqual((seam["to"], seam["toSpawn"], seam["kind"], seam["wdi_seam"], seam["wdi_seam_kind"]),
                         ("undermere", "seam_swallow_gallery_b_1", "gate", "swallow_gallery", "arch"))
        spawns = {s["name"]: s for s in n["spawns"]}
        self.assertIn("Spawn_undermere_mouth_swallow", spawns)
        arr = spawns["Spawn_undermere_seam_swallow_gallery_a_1"]["extras"]
        self.assertIs(arr["wdi_picker"], False)
        self.assertEqual(arr["wdi_mode"], "crawl")
        # the seams to sections not built stay closed walls, with no portal row
        self.assertEqual(sorted(c["id"] for c in n["closed_seams"]), ["swallow_killas", "swallow_river"])
        self.assertFalse(any("killas" in p["name"] or "river" in p["name"] for p in n["portals"]))
        self.assertEqual(n["problems"], [])
        x0, y0, x1, y1 = ex["wdi_walk_region"]
        for p in n["spawns"] + n["portals"]:
            self.assertTrue(x0 <= p["at"][0] <= x1 and y0 <= p["at"][1] <= y1, p["name"])
        zn = {z["name"]: z for z in n["zones"]}
        self.assertEqual(zn["Trav_sw_lakearch"]["extras"]["wdi_traverse"], "crawl")
        self.assertEqual(zn["Trav_sw_lip_face"]["extras"]["wdi_traverse"], "climb")

    def test_gallery_nodes_and_unbuilt_neighbour(self):
        n = self.nodes("gallery", [])
        self.assertEqual([p["name"] for p in n["portals"]], [])
        self.assertEqual(len(n["closed_seams"]), 2)
        n = self.nodes("gallery", ["swallow"])
        self.assertEqual([p["name"] for p in n["portals"]], ["Portal_seam_swallow_gallery_b_1"])
        self.assertEqual(n["portals"][0]["extras"]["toSpawn"], "seam_swallow_gallery_a_1")
        self.assertEqual(n["problems"], [])

    def test_seam_rows_face_each_other(self):
        a = {p["name"]: p for p in self.nodes("swallow", ["gallery"])["portals"]}["Portal_seam_swallow_gallery_a_1"]
        b = {p["name"]: p for p in self.nodes("gallery", ["swallow"])["portals"]}["Portal_seam_swallow_gallery_b_1"]
        self.assertAlmostEqual(math.dist(a["at"], b["at"]), 0.9, places=6)
        sa = {s["id"]: s for s in self.nodes("swallow", ["gallery"])["spawns"]}["undermere_seam_swallow_gallery_a_1"]
        # the arrival stands 1.65 m inside the wall, 2.1 m beyond the other file's portal
        self.assertAlmostEqual(math.dist(sa["at"], b["at"]), 2.1, places=6)
        self.assertAlmostEqual(abs(sa["at"][0] - (-52.5)), 1.65, places=6)

    def test_arrival_too_near_a_portal_is_a_problem(self):
        sec, zones = self.secs["swallow"]
        d = json.loads(json.dumps(sec.d))
        d["seams"][1]["arrival"]["at"][0] = -53.9    # 0.95 m from its own row
        n = cb.contract_nodes(d, sec.net, zones, {"gallery"}, self.look)
        self.assertTrue(any("Spawn_undermere_seam_swallow_gallery_a_1" in p for p in n["problems"]))

    def test_banned_and_repeated_names(self):
        self.assertTrue(cb.name_problems(["um_x_Torch_lamp"]))
        self.assertTrue(cb.name_problems(["Spawn_a", "Spawn_a"]))
        self.assertEqual(cb.name_problems(["Area_under_swallow", "Trav_sw_lakearch"]), [])

    def test_zone_frame_as_the_viewer_reads_it(self):
        for z in self.secs["swallow"][1] + self.secs["gallery"][1]:
            B = np.array(cb.zone_basis(z))
            self.assertTrue(np.allclose(B.T @ B, np.eye(3), atol=1e-9))
            self.assertAlmostEqual(float(np.linalg.det(B)), 1.0, places=9)
            # glTF local X along the passage, Y up, Z along axis_z (out of a climb face)
            self.assertTrue(np.allclose(gltf(B[:, 0]), gltf(z["axis_x"]), atol=2e-6))
            self.assertTrue(np.allclose(gltf(B[:, 2]), [0, 1, 0]))
            self.assertTrue(np.allclose(gltf(-B[:, 1]), gltf(z["axis_z"]), atol=2e-6))

    def test_fill_lights(self):
        f = self.look["fill"]
        pts = cb.fill_points(self.secs["swallow"][0].d, self.look)
        ids = [p["id"] for p in pts]
        self.assertIn("fill_sw_clayhall", ids)
        for p in pts:
            self.assertGreaterEqual(p["watts"], f["min_watts"])
            self.assertLessEqual(p["watts"], f["max_watts"])
        self.assertFalse(any(i.startswith("fill_sw_gullet") for i in ids))   # 2.2 m wide: under the passages' minimum
        gal = [p["id"] for p in cb.fill_points(self.secs["gallery"][0].d, self.look)]
        self.assertTrue(any(i.startswith("fill_ga_trunk_1") for i in gal))
        self.assertFalse(any(i.startswith("fill_bottomless_pit") for i in gal))

    def test_big_chamber_ring_and_climb_fill(self):
        f = self.look["fill"]
        well = core.load_json(os.path.join(UNDERMERE, "well.json"))
        ids = [p["id"] for p in cb.fill_points(well, self.look)]
        ring = [i for i in ids if i.startswith("fill_we_dome_ring_")]
        self.assertEqual(len(ring), f["big"]["ring"])                 # the 32 m dome: a ring of low lights
        self.assertIn("fill_we_dome", ids)
        self.assertIn("fill_we_dam_face_foot", ids)                    # the Flowstone Dam (3.2 m) is lit across
        pts = {p["id"]: p for p in cb.fill_points(well, self.look)}
        dome = next(c for c in well["chambers"] if c["id"] == "we_dome")
        for i in ring:
            self.assertLess(pts[i]["at"][2], dome["center"][2] + 0.5 * dome["size"][2])
            self.assertLessEqual(pts[i]["watts"], f["big"]["max_watts"])
        north = core.load_json(os.path.join(UNDERMERE, "north.json"))
        no = [p["id"] for p in cb.fill_points(north, self.look)]
        self.assertFalse(any("_ring_" in i for i in no))               # the Organ Chamber (90 m2) is under the size

    def test_adit_cutting_ground_rises_to_the_trail(self):
        fr = cb.mouth_frame([124.0, 2.5, 3.6, 127.0, 6.5, 7.6], [125.45, 4.5, 4.1], [[125.0, 3.5], [125.0, 5.5]])
        self.assertEqual((fr["axis"], fr["sign"]), (0, -1.0))          # the Adit faces west (-x)
        V, F = cb.cutting_ground(fr, (125.0, 4.5), 2.0, 4.1, {}, 40.0)
        self.assertEqual(len(F), 10)
        self.assertAlmostEqual(float(V[8:12, 2].min()), 4.1 + 1.79 - 1.0)  # the ground falls away beyond the trail
        land = V[:4]
        self.assertTrue(np.allclose(land[:, 2], 4.1))                  # the landing is level at the sill
        self.assertAlmostEqual(float(V[4:8, 0].min()), fr["plane"] - 2.5 - 6.7)

    def test_every_geology_has_its_own_locked_scans(self):
        """Each of the design's ten geologies has a kit of its own (none falls to the default), every scan a kit
        names is pinned in the material lock (not only present in someone's cache), the default kit is limestone's,
        and the cave scans of 2026-11-21 sit where the geology asks for them (CREDITS, the cave_* roles)."""
        sys.path.insert(0, os.path.join(BLENDER, "materials"))
        import roles  # noqa: E402

        kits = self.look["kits"]
        with open(os.path.join(UNDERMERE, "design.json"), encoding="utf-8") as fh:
            geology = json.load(fh)["geology"]
        self.assertEqual(len(geology), 10)
        for g in geology:
            self.assertIn(g, kits, g)
            self.assertEqual(set(kits[g]), {"wall", "floor"}, g)
        self.assertEqual(kits["default"], kits["limestone"])
        with open(roles.LOCK_FILE, encoding="utf-8") as fh:
            lock = json.load(fh)["assets"]
        for kit, v in kits.items():
            for slug in (v.values() if isinstance(v, dict) else [v]):
                self.assertIn(slug, lock, f"{kit}: {slug} is not in polyhaven.lock.json")
                self.assertEqual(lock[slug]["type"], "texture", slug)
                self.assertTrue(slug in roles.slugs(), f"{kit}: {slug} has no role")
        want = {
            "limestone": ("cave_limestone", "cave_limestone_floor"),
            "flowstone": ("cave_flowstone", "cave_flowstone_floor"),
            "breakdown": ("cave_breakdown", "cave_breakdown"),
            "gypsum": ("cave_gypsum", "cave_gypsum"),
            "lakeclay": ("mud_brown", "cave_clay"),
            "slate": ("cave_slate", "cave_slate"),
            "skarn": ("cave_skarn", "cave_granite"),
            "granite": ("cave_granite", "mine_floor"),
            "flooded": ("wet_rock", "cave_wet_gravel"),
            "ice": ("snow", "snow_trodden"),
            "moss": ("cave_lichen", "moss_rock"),
        }
        for kit, (wall, floor) in want.items():
            self.assertEqual(kits[kit]["wall"], roles.role(wall).slug, kit)
            self.assertEqual(kits[kit]["floor"], roles.role(floor).slug, kit)
        # every cave role is used by a kit
        used = {s for v in kits.values() for s in (v.values() if isinstance(v, dict) else [v])}
        for name, r in roles.ROLES.items():
            if name.startswith("cave_"):
                self.assertIn(r.slug, used, name)
        self.assertNotIn("moss", geology)   # the moss kit is a layer, never a geology's
        self.assertEqual(cb.scan_of("moss_wall", kits), "lichen_rock")
        self.assertEqual(cb.scan_of("basalt_floor", kits), kits["default"]["floor"])

    def test_face_materials_split_by_kit_and_surface(self):
        V = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [10, 10, 0], [11, 10, 0], [10, 11, 0]], float)
        F = np.array([[0, 1, 2], [0, 3, 1], [4, 5, 6]])
        geo = np.array([0, 0, 1])
        # lake clay has its own floor scan (wet clay under the varved wall); slate's wall and floor are one scan, so
        # one material, named for the wall
        keys, idx = cb.face_materials(V, F, geo, ["limestone", "lakeclay"], self.look["kits"], 0.7, [])
        self.assertEqual([keys[i] for i in idx], ["limestone_floor", "limestone_wall", "lakeclay_floor"])
        keys, idx = cb.face_materials(V, F, geo, ["limestone", "slate"], self.look["kits"], 0.7, [])
        self.assertEqual([keys[i] for i in idx], ["limestone_floor", "limestone_wall", "slate_wall"])
        # a geology the look has no kit for takes the default kit
        keys, idx = cb.face_materials(V, F, geo, ["limestone", "basalt"], self.look["kits"], 0.7, [])
        self.assertEqual(keys[idx[2]], "default_floor")
        keys, idx = cb.face_materials(V, F, geo, ["limestone", "lakeclay"], self.look["kits"], 0.7,
                                      [[9, 9, -1, 12, 12, 1]])
        self.assertEqual(keys[idx[2]], "mouth_wall")
        self.assertEqual(cb.scan_of("limestone_wall", self.look["kits"]), self.look["kits"]["limestone"]["wall"])

    def test_each_face_in_one_chunk(self):
        off = np.array([0, 3, 6])
        faces = np.array([0, 1, 2, 2, 3, 4])
        own = cb.first_chunk(off, faces, 5)
        self.assertEqual(own.tolist(), [0, 0, 0, 1, 1])

    def test_lilac_and_teal_guards(self):
        L = np.array([[1.0, 0.2, 0.8], [0.2, 1.0, 0.6], [1.0, 0.7, 0.4]])
        G = cb.guard_display(L)
        self.assertEqual(G[0, 1], 0.8)   # lilac: green up to the lesser of red and blue
        self.assertEqual(G[1, 1], 0.6)   # teal: green down to the greater of red and blue
        self.assertEqual(G[2, 1], 0.7)   # warm: as it was
        self.assertEqual(cb.lilac_share(G), 0.0)
        self.assertGreater(cb.lilac_share(np.array([[0.5, 0.3, 0.5]])), 0.0)
        # a pink texel (red 1.3 x its green, blue 1.05 x) under a warm and moon mix: lilac until the texel guard
        q = np.array([[1.3, 1.05], [1.3, 1.05]])
        L = np.array([[0.40, 0.45, 0.60], [0.21, 0.39, 1.0]])
        tex = np.array([1.3, 1.0, 1.05])
        self.assertGreater(cb.lilac_share(L[:1] * tex), 0.0)
        Lg = cb.guard_texels(L, q)
        self.assertEqual(cb.lilac_share(Lg * tex), 0.0)
        np.testing.assert_allclose(Lg[1], L[1])                      # pure moonlight is left as it is
        self.assertAlmostEqual(Lg[0, 1], L[0, 1])                     # the green is kept,
        self.assertLess(Lg[0, 2], L[0, 2])                            # the blue comes down
        self.assertLessEqual(Lg[0, 1], max(Lg[0, 0], Lg[0, 2]) + 1e-12)   # and the light never turns green

    def test_budgets(self):
        b = cb.budgets({"file_mb": 3.1, "triangles_loaded": 1600000, "draw_calls": 44, "texture_gpu_mb": None})
        self.assertTrue(b["file_mb"]["ok"])
        self.assertFalse(b["triangles_loaded"]["ok"])
        self.assertNotIn("texture_gpu_mb", b)

    def test_seam_width_measured_in_the_field(self):
        sec = self.secs["swallow"][0]
        sm = [s for s in sec.d["seams"] if s["id"] == "swallow_gallery"][0]
        w = cb.seam_width(sec, sm)
        self.assertGreater(w, 1.2)    # the Lake Arch: a crawl 1.5 m wide
        self.assertLess(w, 1.8)

    def test_gate_iron_reads_dark_and_warm(self):
        """The grille's light: never under the ink, never over the cap however hot the lamp beside it, warm where
        the lamp gives the light and grey (not the sky's blue) where it does not."""
        import meshy_room_build as rb
        lk = self.look
        ink_t = 21.35 / 255.0
        L = np.array([[0.0, 0.0, 0.0], [0.02, 0.02, 0.02], [5.0, 3.0, 1.0], [400.0, 250.0, 90.0], [0.2, 0.3, 0.9]])
        share = np.array([0.0, 0.0, 1.0, 1.0, 0.0])
        col = cb.iron_display(L, share, 33.6, lk, ink_t, rb.agx, rb.solve_display, rb.lum)
        d = rb.agx(col * lk["wdi_exposure"])
        luma = rb.lum(d)
        self.assertTrue(np.all(luma >= ink_t - 1e-3))
        self.assertTrue(np.all(luma <= lk["iron_display"]["cap"] + 1e-3))
        self.assertGreater(d[3, 0], d[3, 2] + 0.03)                 # lamp-lit: warm
        self.assertLessEqual(d[4, 2], d[4, 0] + 1e-6)               # sky-lit: the iron's grey, not blue
        self.assertEqual(cb.lilac_share(d), 0.0)
        glass = rb.agx(np.array([lk["lamp"]["glass_emit"]]) * lk["wdi_exposure"])[0]
        self.assertGreater(glass[0], glass[2] + 0.2)                 # the lamp's glass reads warm, not grey

    def test_mouth_frame_both_gates(self):
        sw = cb.mouth_frame([-59.5, -22.1, -0.6, -55.5, -18.1, 3.4], [-57.5, -19.65, -0.1],
                            [[-58.4, -20.1], [-56.6, -20.1]])
        self.assertEqual((sw["axis"], sw["sign"]), (1, -1.0))     # the Swallow faces south (-y)
        self.assertAlmostEqual(sw["plane"], -22.3)
        cu = cb.mouth_frame([30.0, 134.5, -0.05, 34.5, 138.5, 3.95], [31.55, 136.5, 0.45],
                            [[32.0, 135.8], [32.0, 137.2]])
        self.assertEqual((cu["axis"], cu["sign"]), (0, 1.0))      # the Cutting faces east (+x)
        self.assertAlmostEqual(cu["plane"], 34.7)
        self.assertEqual(cu["u"], (131.5, 141.5))

    def test_mouth_kit_and_its_boxes(self):
        kits = self.look["kits"]
        self.assertEqual(cb.mouth_kit_name(kits, {"type": "notch"}), "mouth")
        self.assertEqual(cb.mouth_kit_name(kits, {"type": "cliff_slot"}), "mouth_cliff_slot")
        self.assertEqual(cb.mouth_kit_name(kits, None), "mouth")
        self.assertEqual(cb.mouth_kit_name(kits, {"type": "adit"}), "mouth_adit")
        self.assertEqual(cb.mouth_kit_name(kits, {"type": "arch"}), "mouth_arch")
        b = [-59.5, -22.1, -0.6, -55.5, -18.1, 3.4]
        sw = cb.mouth_frame(b, [-57.5, -19.65, -0.1], [[-58.4, -20.1], [-56.6, -20.1]])
        # the Swallow's: as before, now that the mouth faces along its own axis
        self.assertEqual(cb.mouth_kit_boxes(b, sw),
                         [b[0] - 1.0, b[1] - 0.5, b[2] - 0.5, b[3] + 1.0, b[4] + 2.5, b[5] + 0.5])
        cbx = [30.0, 134.5, -0.05, 34.5, 138.5, 3.95]
        cu = cb.mouth_frame(cbx, [31.55, 136.5, 0.45], [[32.0, 135.8], [32.0, 137.2]])
        self.assertEqual(cb.mouth_kit_boxes(cbx, cu), [27.5, 133.5, -0.55, 35.0, 139.5, 4.45])  # into the cave: -x

    def test_outcrop_strips_cover_the_rock_only(self):
        us, zs = np.arange(0.0, 3.01, 0.125), np.arange(0.0, 2.01, 0.125)
        rock = np.ones((len(us) - 1, len(zs) - 1), bool)
        rock[8:12, 4:10] = False                                    # the hole
        q = cb.outcrop_strips(rock, us, zs)
        area = sum((u1 - u0) * (z1 - z0) for u0, u1, z0, z1 in q)
        self.assertAlmostEqual(area, rock.sum() * 0.125 ** 2)
        self.assertTrue(all(u1 - u0 <= 8 * 0.125 + 1e-9 for u0, u1, _, _ in q))
        self.assertLess(len(q), rock.sum() / 4)
        V = np.array([[0, 0, 0], [1, 0, 0], [1, 0, 1]], float)
        F = cb.facing(V, [(0, 1, 2)], (0, 1, 0))
        n = np.cross(V[F[0, 1]] - V[F[0, 0]], V[F[0, 2]] - V[F[0, 0]])
        self.assertGreater(n[1], 0)

    def test_colour_kept_when_a_channel_passes_one(self):
        c0 = np.array([[3.0, 2.0, 1.0], [0.2, 0.3, 0.4], [0.5, 0.8, 1.6]])
        out, f, n = cb.unit_colour(c0)
        self.assertEqual(n, 2)
        self.assertTrue(np.all(out <= 1.0 + 1e-12))
        np.testing.assert_allclose(out[1], c0[1])                      # under 1: untouched
        np.testing.assert_allclose(out[0] / out[0].max(), c0[0] / c0[0].max())   # the hue is kept, not clipped
        np.testing.assert_allclose(out, c0 * f[:, None])

    def test_timber_has_its_own_hot_cap(self):
        k_t, m_t = cb.hot_of("um_ice_timber", self.look)
        k_r, m_r = cb.hot_of("um_ice_chunk_10_14_3", self.look)
        self.assertEqual((k_r, m_r), (self.look["hot"]["knee"], self.look["hot"]["max"]))
        self.assertLess(m_t, m_r)
        self.assertLess(k_t, m_t)

    def test_every_basin_guard_is_drawn(self):
        """The core's automatic guard round a lake is collision; the walker must see a rail on that same ring."""
        sec, _w = core.load_section(os.path.join(UNDERMERE, "rising.json"))
        segs = [s for s in core.guard_segments(sec) if s[0].endswith("_basin_guard")]
        self.assertTrue(segs)
        parts = cb.lake_rails(sec)
        self.assertTrue(parts)
        V = np.concatenate([p[0] for p in parts])
        C = np.array([p[0].mean(axis=0) for p in parts])
        # a bar is centred on every guard segment's midpoint, and the rail spans the guard's height
        for _id, a, b, base, h, _th in segs:
            mid = np.array([0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])])
            self.assertLess(np.min(np.hypot(C[:, 0] - mid[0], C[:, 1] - mid[1])), 1e-6)
            self.assertAlmostEqual(V[:, 2].max(), base + h, places=6)
            self.assertLessEqual(V[:, 2].min(), base - 0.05 + 1e-6)   # every post 0.05 m into what holds it
        # a section without a lake gets none
        self.assertEqual(cb.lake_rails(self.secs["swallow"][0]), [])

    def test_posts_stand_on_the_floor(self):
        """A rail's post reaches down to the floor under it (route 2: posts floated where the floor fell away), as far
        as POST_REACH, never rises off its base, and goes 0.05 m into what holds it."""
        sec, _w = core.load_section(os.path.join(UNDERMERE, "bottom.json"))
        for c in sec.own:
            if isinstance(c, core.Chamber) and c.kind == "lake":
                base = float(c.c[2])
                for x, y in c.basin_ring():
                    foot = cb.post_foot(sec, x, y, base)
                    self.assertLessEqual(foot, base)
                    self.assertGreaterEqual(foot, base - cb.POST_REACH - 1e-9)
                    P = np.array([[x, y, foot - 0.03], [x, y, foot + 0.03]])
                    f = sec.field_points(P)
                    if foot < base:
                        self.assertLessEqual(f[0], 0.0)    # rock just under the foot,
                        self.assertGreater(f[1], 0.0)      # air just over it
                    V, _F = cb.post_box(sec, x, y, base, 1.0, 1.0, 0.0)
                    self.assertAlmostEqual(V[:, 2].max(), base + 1.0, places=6)
                    self.assertAlmostEqual(V[:, 2].min(), foot - 0.05, places=6)

    def test_no_post_floats(self):
        """Route 3's check: on every thin guard of every section, each post's foot is held: some column of its 0.1 m
        foot has rock within 0.03 m under the foot, or the foot is on a bridge's deck. A post set into a lip or
        an overhang stands at its base (the Levels' engine collar: the old scan took the rock above the foot for a
        floor); the Domes' Cataract kerbs run on the lip itself (their posts stood 2.9 m over the dome's floor)."""
        offs = ((0.0, 0.0), (0.05, 0.0), (-0.05, 0.0), (0.0, 0.05), (0.0, -0.05))
        n = 0
        for key in ("gallery", "ice", "north", "levels", "adit", "domes"):
            sec, _w = core.load_section(os.path.join(UNDERMERE, key + ".json"))
            decks = [(b["box"], b["top_z"]) for b in sec.d.get("bridges", [])]
            for gd in sec.d.get("guards", []):
                if float(gd.get("thickness", 0.12)) >= 0.15:
                    continue
                base = float(gd["base_z"])
                for a, b in zip(gd["line"][:-1], gd["line"][1:]):
                    m = max(1, int(math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / 1.2)))
                    for i in range(m + 1):
                        x, y = a[0] + i / m * (b[0] - a[0]), a[1] + i / m * (b[1] - a[1])
                        foot = cb.post_foot(sec, x, y, base)
                        held = any(x0 - 0.05 <= x <= x1 + 0.05 and y0 - 0.05 <= y <= y1 + 0.05
                                   and abs(t - foot) < 1e-6 for (x0, y0, x1, y1), t in decks)
                        P = np.array([[x + dx, y + dy, foot - 0.03] for dx, dy in offs])
                        held = held or bool((sec.field_points(P) <= 0.0).any())
                        self.assertTrue(held, (key, gd["id"], i, x, y, base, foot))
                        n += 1
        self.assertGreater(n, 50)
        # the Domes' Cataract kerbs: every post at the ledge's level, none reaching down to the dome's floor
        sec, _w = core.load_section(os.path.join(UNDERMERE, "domes.json"))
        for gd in sec.d["guards"]:
            if "cataract" in gd["id"]:
                for x, y in gd["line"]:
                    self.assertEqual(cb.post_foot(sec, x, y, float(gd["base_z"])), float(gd["base_z"]))

    def test_water_keeps_its_hue(self):
        """The shell's light is taken as a grey of its luminance, so a green-leaning light cannot turn WATER teal."""
        L = np.array([[0.02, 0.05, 0.03], [1.0, 0.5, 0.25], [0.0, 0.0, 0.0]])
        g = cb.water_grey(L)
        np.testing.assert_allclose(g[:, 0], g[:, 1])
        np.testing.assert_allclose(g[:, 1], g[:, 2])
        np.testing.assert_allclose(g[:, 0], 0.2126 * L[:, 0] + 0.7152 * L[:, 1] + 0.0722 * L[:, 2])
        w = cb.hex_lin(cb.WATER) * g[0]
        self.assertTrue(w[2] > w[1] > w[0])

    def test_timber_and_water_colours(self):
        """The timber is warm (red over green over blue, darker than route 2's), the water a dark blue-grey: neither
        teal nor lilac."""
        tb, old = cb.hex_lin(cb.TIMBER), cb.hex_lin("#6B5440")
        self.assertTrue(tb[0] > tb[1] > tb[2])
        self.assertGreater(tb[0] / tb[1], old[0] / old[1])
        self.assertLess(float(tb.sum()), float(old.sum()))
        w = cb.hex_lin(cb.WATER)
        self.assertTrue(w[2] > w[1] > w[0])
        self.assertEqual(cb.lilac_share(np.array([w, w * 3.0])), 0.0)
        self.assertFalse(w[1] > w[0] and w[1] > w[2])   # not teal
        self.assertLess(float(w.sum()), float(cb.hex_lin("#9A958A").sum()) / 4)   # far darker than the rock
        self.assertLess(cb.WATER_MAX, self.look["hot"]["knee"])

    def test_water_display_hue_clear_of_teal(self):
        """Through the viewer's AgX, WATER shows blue-grey at every level the water is graded to (the ink up to
        WATER_MAX): its hue stays over 203 degrees, clear of the teal band (160 to 200) the look checks find, and
        under 240, short of lilac (the rebuild's first Bottom stills read 199 degrees with the old #1E2A31)."""
        rb = cb._rb()
        w = cb.hex_lin(cb.WATER)
        for target in (0.09, 0.13, cb.WATER_MAX):
            s = rb.solve_display(w[None, :], target)[0]
            d = rb.agx(w * s)[0]
            mx, mn = float(d.max()), float(d.min())
            r, g, b = (float(v) for v in d)
            hue = 60.0 * ((r - g) / (mx - mn) + 4.0)   # blue is the largest channel
            self.assertEqual(mx, b)
            self.assertGreater(hue, 203.0, target)
            self.assertLess(hue, 240.0, target)

    def test_water_surfaces(self):
        """A stream lies along its passage at its depth over the floor line on the side given; a pool fills its basin
        at its level inside the rail's ring; every triangle faces up; water is never a contract node."""
        sec, _w = core.load_section(os.path.join(UNDERMERE, "river.json"))
        surf = {s["id"]: s for s in cb.water_surfaces(sec)}
        self.assertEqual(set(surf), {"ri_stream"})
        s = surf["ri_stream"]
        V, F = s["V"], s["F"]
        n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
        self.assertTrue(np.all(n[:, 2] > 0))
        p = [q for q in sec.own if q.id == "ri_canyon"][0]
        self.assertAlmostEqual(V[:, 2].max(), p.P[:, 2].max() + 0.25, places=6)
        self.assertAlmostEqual(V[:, 2].min(), p.P[:, 2].min() + 0.25, places=6)
        # south of the centre line where the canyon runs east, and within its half width plus 0.3 m
        east = [(a, b) for a, b in zip(p.P[:-1], p.P[1:]) if b[0] - a[0] > 3 * abs(b[1] - a[1])]
        self.assertTrue(east)
        a, b = east[0]
        sel = (V[:, 0] > a[0] + 0.5) & (V[:, 0] < b[0] - 0.5)
        yc = a[1] + (b[1] - a[1]) * (V[sel, 0] - a[0]) / (b[0] - a[0])
        self.assertTrue(np.all(V[sel, 1] < yc + 1e-6))
        self.assertTrue(np.all(V[sel, 1] > yc - 2.0 - 0.3 - 0.05))
        area = 0.5 * float(np.abs(n[:, 2]).sum())
        self.assertGreater(area, 0.9 * 1.6 * 80.0)
        sec, _w = core.load_section(os.path.join(UNDERMERE, "rising.json"))
        pool = cb.water_surfaces(sec)
        self.assertEqual([q["id"] for q in pool], ["rs_sump_pool"])
        V = pool[0]["V"]
        self.assertTrue(np.allclose(V[:, 2], 9.3))
        c = [q for q in sec.own if q.id == "rs_basin_water"][0]
        rx, ry = 0.3 * c.sx + 0.6, 0.3 * c.sy + 0.6
        self.assertTrue(np.all(((V[:, 0] - c.c[0]) / rx) ** 2 + ((V[:, 1] - c.c[1]) / ry) ** 2 <= 2.0))
        self.assertGreater(len(pool[0]["F"]), 20)
        self.assertEqual(cb.water_surfaces(self.secs["swallow"][0]), [])
        bad = json.loads(json.dumps(sec.d))
        bad["water"][0]["chamber"] = "rs_basin"
        errs, _w = core.validate(bad, sec.net)
        self.assertTrue(any("not a lake chamber" in e for e in errs), errs)

    def test_water_light_from_the_shell_beside_it(self):
        P = np.array([[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [0.6, 0.0, 0.0]])
        L = np.array([[1.0, 0.5, 0.25], [0.0, 1.0, 0.0], [1.0, 0.5, 0.25]])
        Vw = np.array([[0.3, 0.0, 0.2], [10.0, 0.5, 0.0], [5.0, 0.0, 0.0], [12.5, 0.0, 0.0]])
        Lw = cb.water_light(Vw, P, L)
        np.testing.assert_allclose(Lw[0], [1.0, 0.5, 0.25])
        np.testing.assert_allclose(Lw[1], [0.0, 1.0, 0.0])
        np.testing.assert_allclose(Lw[2], [0.0, 0.0, 0.0])    # nothing within 3 m
        np.testing.assert_allclose(Lw[3], [0.0, 1.0, 0.0])    # the nearest, 2.5 m off

    # ---- the rock: moss, formations

    @staticmethod
    def hue(lin):
        s = np.clip(np.asarray(lin, float), 0, 1)
        s = np.where(s <= 0.0031308, 12.92 * s, 1.055 * s ** (1 / 2.4) - 0.055)
        r, g, b = s
        mx, mn = max(r, g, b), min(r, g, b)
        if mx - mn < 1e-9:
            return None
        if mx == r:
            h = (g - b) / (mx - mn) % 6
        elif mx == g:
            h = (b - r) / (mx - mn) + 2
        else:
            h = (r - g) / (mx - mn) + 4
        return 60.0 * h

    def test_moss_grows_towards_the_light_and_not_behind_rock(self):
        V = np.array([[1.0, 0.0, 0.0], [10.0, 0.0, 0.0], [30.0, 0.0, 0.0], [1.0, 0.0, 0.0], [5.0, 0.0, 0.0]])
        N = np.array([[-1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]])
        src = [("mouth", [0.0, 0.0, 0.0])]
        w = cb.moss_weight(V, N, src)
        self.assertGreater(w[0], w[1])          # nearer, more
        self.assertEqual(w[2], 0.0)             # out of reach
        self.assertGreater(w[0], w[3])          # turned towards the light, more
        self.assertLess(w[4], w[1])             # a roof (facing down) at 5 m, less than a wall at 10 m
        wall = cb.moss_weight(V, N, src, field=lambda P: np.where(P[:, 0] > 4.0, -1.0, 1.0))
        self.assertAlmostEqual(wall[1], w[1] / 6.0)   # rock between: a sixth
        self.assertAlmostEqual(wall[0], w[0])
        self.assertTrue(np.all(cb.moss_weight(V, N, []) == 0.0))

    def test_moss_green_to_olive_never_teal(self):
        for h in (cb.MOSS_GREEN, cb.MOSS_OLIVE):
            hu = self.hue(cb.hex_lin(h))
            self.assertTrue(35.0 <= hu <= 100.0, (h, hu))
        rock_ = np.tile(cb.hex_lin("#9A958A"), (50, 1))
        t = cb.moss_tint(rock_, np.linspace(0.0, 1.0, 50), np.zeros((50, 3)))
        for c in t[10:]:
            hu = self.hue(c)
            self.assertTrue(hu is None or 35.0 <= hu <= 100.0, hu)
        sec = self.secs["swallow"][0]
        kinds = [k for k, _p in cb.moss_sources(sec)]
        self.assertIn("mouth", kinds)                   # the Swallow's gate
        self.assertEqual(cb.moss_sources(self.secs["gallery"][0]), [])

    def test_moss_faces_take_the_moss_kit(self):
        V = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], float)
        F = np.array([[0, 1, 2], [0, 3, 1]])
        keys, idx = cb.face_materials(V, F, np.zeros(2, np.int64), ["limestone"], self.look["kits"], 0.7, [],
                                      moss=np.array([True, False]))
        self.assertEqual([keys[i] for i in idx], ["moss_floor", "limestone_wall"])

    def test_formation_groups_scans_and_colours(self):
        kits = self.look["kits"]
        kind = np.array([0, 1, 2, 3, 5, 6, 7, 8, 9, 13, 14, 10, 12])
        geo = np.array([0, 0, 0, 0, 0, 0, 0, 1, 2, 1, -1, 0, 0])
        names = ["limestone", "skarn", "ice"]
        out = cb.form_split(kind, geo, names, kits, 0)
        self.assertEqual(sorted(out), [("crystal", "gypsum"), ("icicle", "ice"), ("pool", "flowstone"),
                                       ("rock", "limestone"), ("rock", "skarn"), ("speleothem", "flowstone")])
        self.assertEqual(list(out[("speleothem", "flowstone")]), [0, 1, 2, 4, 5, 6])
        self.assertEqual(list(out[("rock", "skarn")]), [9])
        self.assertEqual(sum(len(v) for v in out.values()), 11)   # the guards' and seam walls' proxies: none
        for group in cb.FORM_GROUPS:
            for g in core.load_json(os.path.join(UNDERMERE, "undermere.network.json"))["geology"]:
                c = cb.hex_lin(cb.form_albedo(group, g, "#9A958A"))
                hu = self.hue(c)
                self.assertTrue(hu is None or not (150.0 <= hu <= 190.0 or 250.0 <= hu <= 330.0), (group, g, hu))
        for name in ("um_gallery_form_speleothem_flowstone", "um_gallery_form_rock_limestone"):
            self.assertEqual(cb.name_problems([name]), [])


@unittest.skipIf(cb is None, "numpy is not installed")
class FloorShapeTest(unittest.TestCase):
    def test_route3_form_is_the_flat_term(self):
        il = {"form": 0.5, "form_ao": 1.0, "form_gamma": 1.0, "form_base": 1.0}
        ao = np.array([0.0, 0.5, 1.0])
        m = cb.floor_shape(np.array([0.0, 5.0, 0.01]), np.ones(3), ao, il)
        self.assertTrue(np.allclose(m, 1.0 + 0.5 * ao))
        del il["form_base"]
        self.assertTrue(np.allclose(cb.floor_shape(np.zeros(3), np.ones(3), ao, il), 1.0 + 0.5 * ao))

    def test_the_floor_carries_the_bake(self):
        look = cb.load_look()
        il = look["ink_lift"]
        have = np.array([0.0, 0.05, 0.2, 1.0, 10.0])
        m = cb.floor_shape(have, np.ones(5), np.ones(5), il)
        self.assertTrue(np.all(np.diff(m) > 0))                # more light baked, more lift
        self.assertLess(float(m[0]), 1.0 + float(il["form"]) * 0.1)   # far from every light: near the bare floor
        self.assertLessEqual(float(m[-1]), 1.0 + float(il["form"]) + 1e-9)
        crevice = cb.floor_shape(np.array([1.0]), np.ones(1), np.zeros(1), il)
        self.assertAlmostEqual(float(crevice[0]), 1.0 + float(il["form"]) * (1.0 - float(il["form_ao"])))

    def test_the_lantern_reads_the_occlusion_as_an_open_share(self):
        look = cb.load_look()
        open_share = cb.occlusion_open(np.array([0.0, 0.3, 1.0, 1.4]), look)
        g = float(look["ao"]["gamma"])
        self.assertTrue(np.all(open_share >= cb.AO_MIN) and np.all(open_share <= 1.0))
        self.assertAlmostEqual(float(open_share[0]), cb.AO_MIN)           # a closed crevice still takes a little
        self.assertAlmostEqual(float(open_share[1]), 0.3 ** g)
        self.assertEqual(float(open_share[2]), 1.0)
        self.assertEqual(float(open_share[3]), 1.0)                       # over 1 is open

    def test_the_look_darkens_the_bake_by_a_gain_and_the_viewer_clamps_the_ink(self):
        il = cb.load_look()["ink_lift"]
        self.assertGreater(il["dark_gain"], 1.0)
        # the floor holds the texel dark_gain times lighter than the darkest at the ink: the darkest few texels are
        # under it in the file, and the viewer's ink clamp (apps/walk lantern.ts) draws them at the ink
        self.assertLessEqual(il["dark_gain"], 2.0)
        self.assertLess(cb.load_look()["weights"]["fill"], 0.33)

    def test_the_look_names_route3s_grade(self):
        look = cb.load_look()
        lt = look["lantern"]
        self.assertEqual((lt["route3_form"], lt["route3_texture_lift"], lt["route3_dark_percentile"]), (0.5, 0.45, 0.5))
        self.assertLess(look["weights"]["fill"], 0.5)
        self.assertEqual(look["weights"]["lamp"], 1.0)


@unittest.skipIf(cb is None, "numpy is not installed")
class HoldDarkTest(unittest.TestCase):
    """hold_dark with a stand-in for the WebP encoder (the real one needs Blender): a lossy encoder that pulls some
    texels darker. After the hold no encoded texel displays under the darkest kept texel under the floor's light, so
    the ink floor that holds that texel at ink holds them all; under the other lights the low texels are raised."""

    @staticmethod
    def scan(n=6000, seed=3, specks=True):
        rng = np.random.default_rng(seed)
        lin = 0.05 + 0.25 * rng.random((n, 3)) * np.array([1.0, 0.9, 0.8])
        if specks:
            red = rng.choice(n, 12, replace=False)
            lin[red] = np.array([0.08, 0.012, 0.01]) * (0.8 + 0.4 * rng.random((12, 1)))   # saturated red specks
        return lin

    @staticmethod
    def lossy(x):
        y = np.asarray(x, np.float64).copy()
        y[::37] *= 0.7             # the encoder pulls every 37th texel down 30 %
        return np.round(y * 4095.0) / 4095.0

    def display(self, cols, ref, probe, target):
        R = cb._rb()
        c = cb.hex_lin(probe)
        s = float(R.solve_display((ref * c)[None, :], target)[0])
        return R.lum(R.agx(cols * c[None, :] * s))

    def ink(self):
        R = cb._rb()
        return float(R.lum(np.array(cb.INK, float))) / 255.0

    def test_no_texel_displays_under_ink_at_the_floor(self):
        # the floor holds the darkest kept texel at ink plus the margin: every encoded texel then clears the ink
        lin, dec, dark, lows = cb.hold_dark(self.scan(), self.lossy, margin_luma=2.0)
        self.assertEqual(lin.shape, dec.shape)
        self.assertTrue(np.allclose(dec, self.lossy(lin)))         # dec is what the encoder makes of the saved texels
        d = self.display(dec, dark, cb.FLOOR_PROBE, self.ink() + 2.0 / 255.0)
        self.assertGreaterEqual(float(d.min()), self.ink() - 1e-4)

    def test_an_encoder_the_hold_cannot_beat_raises_the_floor_only_as_needed(self):
        def stubborn(x):
            y = np.asarray(x, np.float64).copy()
            y[7] = y[7] * 0.0 + 0.004                              # one texel the encoder always makes near black
            return y
        src = self.scan()
        _lin, dec, dark, lows = cb.hold_dark(src, stubborn, rounds=3)
        self.assertEqual(len(lows), 4)
        self.assertGreater(lows[-2], 0)
        self.assertGreater(lows[-1], 1.0)
        ink_t = self.ink() + 2.0 / 255.0
        d = self.display(dec, dark, cb.FLOOR_PROBE, ink_t)
        self.assertGreaterEqual(float(d.min()), self.ink() - 1e-4)  # still clears the ink, with a darker kept texel
        self.assertLess(float(d.min()), self.ink() + 1e-3)          # and no darker than that texel needs

    def test_the_hold_lifts_the_specks_under_every_light(self):
        src = self.scan(specks=False)
        ref = src[cb.kept_dark(src, cb.hex_lin(cb.FLOOR_PROBE))]
        lin, dec, _dark, lows = cb.hold_dark(src, self.lossy, margin_luma=2.0)
        self.assertGreater(lows[0], 0)                             # the encoder's low texels
        self.assertEqual(lows[-2], 0)
        self.assertEqual(lows[-1], 1.0)
        for p in cb.PROBES:
            d = self.display(dec, ref, p, self.ink() + 2.0 / 255.0)
            self.assertGreaterEqual(float(d.min()), self.ink() - 1e-4, p)
        moved = np.any(lin > src + 1e-12, axis=1)
        self.assertLess(moved.mean(), 0.05)                        # the scan keeps its look: a few texels raised
        self.assertTrue(np.all(lin >= src - 1e-12))                # never darkened

    def test_kept_dark_is_the_least_display(self):
        R = cb._rb()
        dec = self.lossy(self.scan())
        i0 = cb.kept_dark(dec, cb.hex_lin("#FFFFFF"))
        self.assertEqual(i0, int(np.argmin(R.lum(R.agx(dec * 10.0)))))


@unittest.skipIf(cb is None, "numpy is not installed")
class RockColourTest(unittest.TestCase):
    """The rock's palettes and macro variation (realism pass 3): every palette colour is a warm, grey or cold rock colour
    (never lilac, magenta or teal, never under the ink), the variation has a spread, differs by section and keeps
    each geology's own base."""

    @classmethod
    def setUpClass(cls):
        cls.look = cb.load_look()
        cls.sec, _w = core.load_section(os.path.join(UNDERMERE, "killas.json"))

    def test_every_formation_tag_is_drawn(self):
        """A formation kind the rock module makes must be in a form group, or the builder drops it from the file."""
        grouped = {t for tags in cb.FORM_GROUPS.values() for t in tags}
        for kind, tag in core.rock.TAG.items():
            self.assertIn(tag, grouped, kind)
        self.assertEqual(cb.form_scan_kit("speleothem", "ice", {"ice": 1, "flowstone": 1}), "ice")

    def test_every_palette_colour_is_rock(self):
        ink = cb.hex_srgb("#12141C")
        for name, p in self.look["palettes"].items():
            if name == "about":
                continue
            for k in ("base", "cream", "iron", "dark", "green"):
                r, g, b = cb.hex_srgb(p[k])
                self.assertFalse(b > r and b > g and r < 0.9 * b and g < 0.9 * b and abs(r - g) > 0.3 * b, (name, k))
                self.assertFalse(g < min(r, b) - 1e-9, (name, k, "lilac"))            # lilac or magenta: green lowest
                self.assertFalse(g > r + 0.03 and b > r + 0.03 and min(g, b) - r >= 0.67 * (max(g, b) - r)
                                 and max(g, b) - r > 0.12 * max(g, b), (name, k, "teal"))
                self.assertGreater(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.2126 * ink[0] + 0.7152 * ink[1]
                                   + 0.0722 * ink[2], (name, k))

    def test_macro_variation_has_a_spread_and_differs_by_section(self):
        rng = np.random.default_rng(3)
        V = rng.uniform(-60.0, 60.0, (4000, 3))
        N = np.tile([1.0, 0.0, 0.0], (4000, 1))
        geo = np.zeros(4000, np.int64)
        names = ["limestone"]
        wet = np.zeros(4000)
        rel = np.ones((4000, 3))
        a = cb.macro_tint(V, N, geo, names, self.sec, self.look, rel, wet)
        self.assertEqual(a.shape, (4000, 3))
        self.assertTrue(np.all((a >= 0.0) & (a <= 1.0)))
        y = a @ np.array([0.2126, 0.7152, 0.0722])
        self.assertGreater(float(np.percentile(y, 90) / np.percentile(y, 10)), 1.25)   # brightness varies
        self.assertGreater(float(a.std(0).max()), 0.03)
        base = cb.hex_srgb(self.look["palettes"]["limestone"]["base"])
        self.assertLess(float(np.abs(np.median(a, 0) - base).max()), 0.12)              # still limestone grey
        sec2, _w = core.load_section(os.path.join(UNDERMERE, "spar.json"))
        b = cb.macro_tint(V, N, geo, names, sec2, self.look, rel, wet)
        self.assertGreater(float(np.abs(a - b).mean()), 0.01)                           # each section its own

    def test_a_damp_place_goes_green_and_hue_stats_measure_the_spread(self):
        rng = np.random.default_rng(4)
        V = rng.uniform(-60.0, 60.0, (4000, 3))
        N = np.tile([1.0, 0.0, 0.0], (4000, 1))
        geo, names, rel = np.zeros(4000, np.int64), ["limestone"], np.ones((4000, 3))
        dry = cb.macro_tint(V, N, geo, names, self.sec, self.look, rel, np.zeros(4000))
        damp = cb.macro_tint(V, N, geo, names, self.sec, self.look, rel, np.ones(4000))
        self.assertGreater(float((damp[:, 1] - damp[:, 0]).mean()), float((dry[:, 1] - dry[:, 0]).mean()))
        st = cb.hue_stats(cb.srgb_to_lin(damp))
        self.assertGreater(st["luma_p10_p90_ratio"], 1.2)
        self.assertGreater(st["hue_circ_std_deg"], 0.0)
        self.assertEqual(cb.hue_stats(np.zeros((0, 3))), {})

    def test_near_min_finds_the_nearest_within_reach(self):
        P = np.array([[0.0, 0, 0], [5.0, 0, 0], [0.5, 0.5, 0]])
        Q = np.array([[0.3, 0, 0], [9.0, 9, 9]])
        d = cb.near_min(P, Q, 1.0)
        self.assertAlmostEqual(float(d[0]), 0.3, places=9)
        self.assertTrue(np.isinf(d[1]))
        self.assertAlmostEqual(float(d[2]), float(np.hypot(0.2, 0.5)), places=9)

    def test_mist_merges_the_section_into_the_default(self):
        m = cb.mist_for("river", self.look)
        self.assertEqual(m["colour"], self.look["mist"]["default"]["colour"])
        self.assertGreater(m["wet_gain"], self.look["mist"]["default"]["wet_gain"])
        self.assertEqual(cb.mist_for("nowhere", self.look), {k: v for k, v in self.look["mist"]["default"].items()})

    @staticmethod
    def box(x0, y0, z0, x1, y1, z1):
        """A closed box's 12 triangles (the walls of a room), numpy arrays."""
        V = np.array([[x, y, z] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], float)
        F = [[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6],
             [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]]
        return V, np.array(F)

    def test_ray_dist_meets_the_walls_of_a_box(self):
        V, F = self.box(-1.0, -3.0, 0.0, 1.0, 9.0, 3.0)
        D = np.array([cb.yaw_dir(0.0), cb.yaw_dir(90.0), cb.yaw_dir(180.0), [0.0, 0.0, -1.0]])
        d = cb.ray_dist(V, F, [0.0, 0.0, 1.6], D, 20.0)
        self.assertTrue(np.allclose(d, [9.0, 1.0, 3.0, 1.6]))
        self.assertEqual(float(cb.ray_dist(V, F, [0.0, 0.0, 1.6], D[:1], 5.0)[0]), 5.0)
        # the viewer's yaw: 0 looks north, + turns left, so west is 90
        self.assertTrue(np.allclose(cb.yaw_dir(90.0)[:2], [-1.0, 0.0]))
        self.assertAlmostEqual(cb.yaw_of(-1.0, 0.0), 90.0)

    def test_a_spawn_facing_the_wall_turns_down_the_passage(self):
        # a corridor 2 m wide running north, the spawn 0.8 m from its south end looking south (at the wall)
        V, F = self.box(-1.0, -0.8, 0.0, 1.0, 20.0, 3.0)
        yaws, dist = cb.eye_ring(V, F, [0.0, 0.0, 1.6])
        y, clear, depth, kept = cb.best_yaw(yaws, dist, 180.0, 180.0, 180.0)
        self.assertFalse(kept)
        self.assertLessEqual(abs(cb.ang_diff(y, 0.0)), 4.0)
        self.assertGreaterEqual(clear, cb.AIM_CLEAR)
        # looking north already: kept
        self.assertTrue(cb.best_yaw(yaws, dist, 0.0, 180.0, 0.0)[3])
        # a seam arrival turns at most AIM_SEAM_TOL off its travel (the contract allows 15 degrees)
        y2, clear2, _d, _k = cb.best_yaw(yaws, dist, 180.0, cb.AIM_SEAM_TOL, 180.0)
        self.assertLessEqual(abs(cb.ang_diff(y2, 180.0)), cb.AIM_SEAM_TOL + 1e-9)
        self.assertLess(cb.AIM_SEAM_TOL, 15.0)

    def test_aim_spawns_keeps_seam_arrivals_in_the_contracts_cone_and_moves_a_spawn_off_the_wall(self):
        V, F = self.box(-1.0, -0.8, 0.0, 1.0, 20.0, 3.0)
        nodes = {"portals": [{"id": "seam_x_b_1", "at": [0.0, 1.0, 0.0], "extras": {"kind": "gate"}}],
                 "seams": [{"arrival": "undermere_seam_x_b_1", "portal": "seam_x_b_1"}],
                 "spawns": [{"id": "undermere_seam_x_b_1", "at": [0.0, -0.2, 0.0], "yaw_deg": 180.0,
                             "extras": {"wdi_facing_deg": 180.0}},
                            {"id": "undermere_here", "at": [0.85, 12.0, 0.0], "yaw_deg": -90.0,
                             "extras": {"wdi_facing_deg": -90.0}},
                            {"id": "undermere_slot", "at": [0.0, 6.0, 0.0], "yaw_deg": -90.0,
                             "extras": {"wdi_facing_deg": -90.0, "wdi_mode": "sidle"}}]}
        rows = {r["spawn"]: r for r in cb.aim_spawns(nodes, V, F)}
        seam, here, slot = nodes["spawns"]
        self.assertLessEqual(abs(cb.ang_diff(seam["yaw_deg"], 180.0)), cb.AIM_SEAM_TOL)
        self.assertEqual(seam["at"], [0.0, -0.2, 0.0])
        self.assertTrue(rows["undermere_seam_x_b_1"]["short"])
        # still short whichever way its cone allows: it keeps the authored yaw
        self.assertTrue(rows["undermere_seam_x_b_1"]["kept"])
        self.assertEqual(seam["yaw_deg"], 180.0)
        self.assertIn("moved_from", rows["undermere_here"])
        self.assertLess(here["at"][0], 0.85)
        self.assertAlmostEqual(here["at"][2], 0.0, places=3)
        # it looked at the near wall (east: yaw -90, the wall at x = 1); now along the corridor (the longer way, south)
        self.assertLessEqual(abs(cb.ang_diff(here["yaw_deg"], 180.0)), 30.0)
        self.assertEqual(here["extras"]["wdi_facing_deg"], here["yaw_deg"])
        # a sidling arrival is turned to its wall by the viewer: left as authored
        self.assertEqual(slot["yaw_deg"], -90.0)
        self.assertTrue(rows["undermere_slot"]["kept"])

    def test_a_seam_arrivals_cone_is_centred_on_the_plane_normal(self):
        # the travel comes from seam_travel (the plane), not from the return portal, which here stands off to one side
        V, F = self.box(-1.0, -10.0, 0.0, 1.0, 20.0, 3.0)
        nodes = {"portals": [{"id": "seam_x_b_1", "at": [0.6, 1.0, 0.0], "extras": {"kind": "gate"}}],
                 "seams": [{"arrival": "undermere_seam_x_b_1", "portal": "seam_x_b_1"}],
                 "spawns": [{"id": "undermere_seam_x_b_1", "at": [0.0, -0.2, 0.0], "yaw_deg": 150.0,
                             "extras": {"wdi_facing_deg": 150.0}}]}
        rows = cb.aim_spawns(nodes, V, F, travel={"undermere_seam_x_b_1": 180.0})
        self.assertEqual(rows[0]["travel"], 180.0)
        self.assertLessEqual(abs(cb.ang_diff(nodes["spawns"][0]["yaw_deg"], 180.0)), cb.AIM_SEAM_TOL + 1e-9)
        sec_d = {"seams": [{"id": "x", "side": "b", "plane": {"axis": "y", "at": 0.25, "toward": "+"},
                            "portal": [0.0, 0.7, 0.0], "arrival": {"at": [0.0, -0.95, 0.0]}},
                           {"id": "w", "side": "a", "plane": {"axis": "x", "at": 99.0, "toward": "-"},
                            "portal": [99.45, 9.5, 0.0], "arrival": {"at": [100.65, 9.5, 0.0]}}]}
        t = cb.seam_travel(sec_d)
        self.assertAlmostEqual(abs(cb.ang_diff(t["undermere_seam_x_b_1"], 180.0)), 0.0)
        self.assertAlmostEqual(t["undermere_seam_w_a_1"], -90.0)

    def test_a_chamber_spawn_keeps_a_clear_view_and_turns_a_blocked_one_for_clearance(self):
        # a room 8 m by 3 m (x by y) with the eye 1.5 m from its west wall
        V, F = self.box(-1.5, -1.5, 0.0, 6.5, 1.5, 3.0)
        yaws, dist = cb.eye_ring(V, F, [0.0, 0.0, 1.6])
        # looking north it sees 1.5 m straight ahead: blocked, turned (for clearance: east, down the room)
        y, cl, de, kept = cb.free_yaw(yaws, dist, 0.0)
        self.assertFalse(kept)
        self.assertGreater(cl, 1.5)
        self.assertLessEqual(abs(cb.ang_diff(y, 0.0)), cb.AIM_FREE_CAP + 1e-9)
        # looking east it already sees over 2 m clear: kept, though no deeper heading is wanted
        self.assertTrue(cb.free_yaw(yaws, dist, -90.0)[3])
        # a blocked view over AIM_BLIND turns at most AIM_FREE_CAP
        V2, F2 = self.box(-1.2, -1.2, 0.0, 1.2, 30.0, 3.0)
        yaws2, dist2 = cb.eye_ring(V2, F2, [0.0, 0.0, 1.6])
        y2, _c2, _d2, k2 = cb.free_yaw(yaws2, dist2, 180.0)   # facing the south wall 1.2 m off
        self.assertFalse(k2)
        self.assertLessEqual(abs(cb.ang_diff(y2, 180.0)), cb.AIM_FREE_CAP + 1e-9)

    def test_recheck_nodes_redoes_the_distances_and_the_region_on_moved_spawns(self):
        sec_d = {"region": {"boxes": [[0.0, 0.0, 0.0, 4.0, 4.0, 3.0]]}}
        nodes = {"spawns": [{"id": "undermere_a", "name": "Spawn_undermere_a", "at": [2.0, 2.0, 0.0]}],
                 "portals": [{"id": "p", "name": "Portal_p", "at": [2.0, 3.5, 0.0]}],
                 "extras": {}, "static_problems": ["kept"]}
        cb.recheck_nodes(nodes, sec_d)
        self.assertEqual(nodes["problems"], ["kept"])
        nodes["spawns"][0]["at"] = [2.0, 2.8, 0.0]
        cb.recheck_nodes(nodes, sec_d)
        self.assertEqual(len(nodes["problems"]), 2)
        nodes["spawns"][0]["at"] = [5.0, 2.0, 0.0]
        cb.recheck_nodes(nodes, sec_d)
        self.assertEqual(nodes["extras"]["wdi_walk_region"][2], 5.0)

    def test_the_cascades_big_sheets_are_not_cards(self):
        T = core.rock.TAG
        fk = np.array([T["sheet"]] * (cb.CARD_PIECE_MAX + 1) + [T["sheet"]] * cb.CARD_PIECE_MAX + [T["boss"]])
        fp = np.array([7] * (cb.CARD_PIECE_MAX + 1) + [9] * cb.CARD_PIECE_MAX + [11])
        drop = cb.card_faces(fk, fp)
        self.assertFalse(drop[:cb.CARD_PIECE_MAX + 1].any())
        self.assertTrue(drop[cb.CARD_PIECE_MAX + 1:].all())
        self.assertEqual(cb.showpiece_sheets(fk, fp), 1)
        self.assertEqual(cb.CARD_PIECE_MAX, 128)

    def test_wall_cards_are_the_open_sheets(self):
        T = core.rock.TAG
        fk = np.array([T["stalactite"], T["sheet"], T["crust"], T["boss"], T["shelf"], T["rock"]])
        self.assertEqual(cb.card_faces(fk).tolist(), [False, True, True, True, True, False])

    def test_the_cards_stay_in_the_file(self):
        # dropping them after the bake left their shadow printed on the wall (the sweep of 2026-12-03)
        self.assertFalse(hasattr(cb, "drop_cards"))

    def test_nearest_index(self):
        rng = np.random.default_rng(3)
        Q = rng.uniform(-6.0, 6.0, (400, 3))
        P = np.vstack([rng.uniform(-6.0, 6.0, (60, 3)), [[40.0, 0.0, 0.0]]])   # the last has nothing within r
        want = np.array([int(np.argmin(((Q - p) ** 2).sum(1))) for p in P])
        self.assertEqual(cb.nearest_index(P, Q, 0.5).tolist(), want.tolist())

    def test_wall_key(self):
        self.assertEqual(cb.wall_key("limestone_floor"), "limestone_wall")
        self.assertEqual(cb.wall_key("moss_wall"), "moss_wall")
        self.assertEqual(cb.wall_key("granite_floor_x_floor"), "granite_floor_x_wall")

    def test_a_card_is_dressed_as_the_wall_behind_it(self):
        # a wall in the plane x = 0 (two materials along z), a card 5 cm proud of it and a stalactite apart
        ys, zs = np.meshgrid(np.linspace(0.0, 2.0, 9), np.linspace(0.0, 2.0, 9))
        Vw = np.stack([np.zeros(81), ys.ravel(), zs.ravel()], 1)
        tint = np.stack([np.full(81, 0.2), Vw[:, 1] / 10.0, np.full(81, 0.1)], 1)
        near = {"V": Vw, "tint": tint, "wet": Vw[:, 2] / 4.0, "key": (Vw[:, 2] > 1.5).astype(np.int32),
                "keys": ["sandstone_floor", "slate_wall"]}
        Vc = np.array([[0.05, 0.5, 0.5], [0.06, 1.0, 0.5], [0.05, 0.5, 1.0], [0.06, 1.0, 1.0],
                       [3.0, 3.0, 3.0], [3.1, 3.0, 3.0], [3.0, 3.1, 3.0]])
        F = np.array([[0, 1, 2], [1, 3, 2], [4, 5, 6]])
        card = np.array([True, True, False])
        rel = cb.relief_rows(Vc, F, card, np.array([4, 4, 9]), np.full(3, 1.5), near)
        self.assertEqual(rel["verts"].tolist(), [True] * 4 + [False] * 3)
        self.assertEqual(rel["faces"].tolist(), [0, 1])
        for i in range(4):
            j = int(np.argmin(((Vw - Vc[i]) ** 2).sum(1)))
            self.assertTrue(np.allclose(rel["tint"][i], tint[j]))
            self.assertAlmostEqual(rel["wet"][i], Vw[j, 2] / 4.0)
        # a floor key is read as its kit's wall; the card's majority wins
        self.assertEqual(rel["face_key"].tolist(), ["sandstone_wall", "sandstone_wall"])
        # the shell's own projection (x is the dominant axis: UV = (y, z) / repeat), so the scan runs on from the wall
        self.assertTrue(np.allclose(rel["uv"][0], Vc[F[0]][:, [1, 2]] / 1.5, atol=1e-6))
        self.assertEqual(rel["uv"].shape, (2, 3, 2))


    def test_a_seam_stub_fades_into_the_ink_at_its_far_end_only(self):
        sec, _w = core.load_section(os.path.join(UNDERMERE, "gallery.json"))
        ends = cb.stub_ends(sec.d)
        self.assertTrue(ends)
        self.assertEqual(len(ends), len([sm for sm in sec.d["seams"] if float(sm.get("stub_m", 0)) > 0]))
        for sid, ax, at, sign, stub, L, (u0, z0, u1, z1) in ends:
            self.assertAlmostEqual(L, max(stub - cb.STUB_FADE_END - cb.STUB_FADE_START, 0.5))
            uc, zc = 0.5 * (u0 + u1), 0.5 * (z0 + z1)

            def at_s(s_, u=uc, z=zc):
                q = np.zeros((1, 3))
                q[0, ax], q[0, 1 - ax], q[0, 2] = at + sign * s_, u, z
                return float(cb.stub_fade_weight(q, [ends[[e[0] for e in ends].index(sid)]])[0])
            # this file's side of the plane, the arrival's place and the stub's first part keep their light
            self.assertEqual(at_s(-1.65), 0.0)
            self.assertEqual(at_s(0.5), 0.0)
            self.assertEqual(at_s(cb.STUB_FADE_START - 0.01), 0.0)   # the stitch band both files share
            self.assertEqual(at_s(stub - cb.STUB_FADE_END - L - 0.01), 0.0)
            # it rises without a step and is complete before the far end
            ws = [at_s(s_) for s_ in np.linspace(stub - cb.STUB_FADE_END - L, stub, 40)]
            self.assertTrue(all(b >= a - 1e-12 for a, b in zip(ws, ws[1:])))
            self.assertTrue(max(abs(b - a) for a, b in zip(ws, ws[1:])) < 0.12)
            self.assertAlmostEqual(at_s(stub - cb.STUB_FADE_END), cb.STUB_FADE_MAX)
            self.assertAlmostEqual(at_s(stub), cb.STUB_FADE_MAX)
            self.assertLess(cb.STUB_FADE_MAX, 1.0)   # the far rock keeps a trace of its light
            # outside the stub's prism nothing fades: beside the window, and past the stub
            self.assertEqual(at_s(stub - 0.1, u=u1 + cb.STUB_FADE_SIDE + 0.2), 0.0)
            self.assertEqual(at_s(stub - 0.1, z=z1 + cb.STUB_FADE_SIDE + 0.2), 0.0)
            self.assertEqual(at_s(stub + 0.6), 0.0)
        # the stub's faces are vertex-lit already: the page's seam weight is 0 over the whole stub
        for sid, ax, at, sign, stub, L, (u0, z0, u1, z1) in ends:
            q = np.zeros((30, 3))
            q[:, ax] = at + sign * np.linspace(0.05, stub, 30)
            q[:, 1 - ax], q[:, 2] = 0.5 * (u0 + u1), 0.5 * (z0 + z1)
            planes = [(sid, ax, at, sign, (u0, z0, u1, z1), stub)]
            self.assertTrue(np.all(lmap.seam_weight(q, planes) <= 1e-9))

    @staticmethod
    def _tube(length: float, bend_at: float | None = None):
        """A square tube 1 m wide and high along +x from x = 0 (open at both ends), or one closed by a wall at
        x = bend_at that turns off along +y (a bend: the far wall faces the plane)."""
        def quad(a, b, c, d):
            return [a, b, c], [a, c, d]
        end = length if bend_at is None else bend_at
        P = [[0, -0.5, 0], [end, -0.5, 0], [end, 0.5, 0], [0, 0.5, 0],
             [0, -0.5, 1], [end, -0.5, 1], [end, 0.5, 1], [0, 0.5, 1]]
        F = quad(0, 1, 2, 3) + quad(4, 5, 6, 7) + quad(0, 1, 5, 4) + quad(3, 2, 6, 7)
        if bend_at is not None:
            F += quad(1, 2, 6, 5)
        return np.array(P, float), np.array(F, np.int64)

    def test_a_bent_stub_is_not_faded_a_straight_one_is(self):
        end = ("s", 0, 0.0, 1.0, 8.0, 6.7, (-0.5, 0.0, 0.5, 1.0))
        V, F = self._tube(8.0)
        ok, free = cb.stub_open(V, F, end)
        self.assertTrue(ok)
        self.assertTrue(np.all(free >= 8.0 - cb.STUB_OPEN_FROM - cb.STUB_OPEN_SLACK))
        V, F = self._tube(8.0, bend_at=5.0)
        ok, free = cb.stub_open(V, F, end)
        self.assertFalse(ok)
        self.assertTrue(np.allclose(free, 5.0 - cb.STUB_OPEN_FROM, atol=1e-6))
        # a near bend keeps the full fade (the Adit), a far one keeps over half its light (the Rising's crawl)
        self.assertAlmostEqual(cb.bent_fade_max(3.6), cb.STUB_FADE_MAX)
        self.assertAlmostEqual(cb.bent_fade_max(7.8), cb.STUB_BEND_MAX)
        self.assertLess(cb.STUB_BEND_MAX, 0.5)
        hs = np.linspace(3.0, 9.0, 25)
        ms = [cb.bent_fade_max(h) for h in hs]
        self.assertTrue(all(b <= a + 1e-12 for a, b in zip(ms, ms[1:])))
        q = np.array([[7.9, 0.0, 0.5]])
        self.assertAlmostEqual(float(cb.stub_fade_weight(q, [end + (0.45,)])[0]), 0.45 * float(
            cb.stub_fade_weight(q, [end])[0]) / cb.STUB_FADE_MAX, places=6)

    def test_a_card_takes_the_light_of_the_wall_round_it_not_under_it(self):
        # a wall in the plane x = 0 on a 0.1 m grid: dark (its shadow) under the card, lit round it
        ys, zs = np.meshgrid(np.linspace(-1.0, 1.0, 21), np.linspace(-1.0, 1.0, 21))
        Ps = np.stack([np.zeros(ys.size), ys.ravel(), zs.ravel()], 1)
        under = (np.abs(Ps[:, 1]) <= 0.21) & (np.abs(Ps[:, 2]) <= 0.21)
        Cs = np.where(under[:, None], 0.05, 0.4).astype(np.float32) * np.ones((1, 4), np.float32)
        Os = np.where(under, 0.8, 0.1)
        # a card 0.4 m square, 5 cm proud, centred on the wall's origin (piece 7)
        Pc = np.array([[0.05, y, z] for y in (-0.2, 0.0, 0.2) for z in (-0.2, 0.0, 0.2)])
        own = np.full((len(Pc), 4), 0.3, np.float32)
        C, O, ok = cb.card_light_rows(Pc, np.full(len(Pc), 7), Ps, Cs, Os, own, np.full(len(Pc), 0.5))
        self.assertTrue(np.allclose(C[:, :3], 0.4))
        self.assertTrue(np.allclose(O, 0.1))
        self.assertEqual(C.shape, (9, 4))
        self.assertTrue(ok.all())

    def test_a_shadowed_wall_vertex_does_not_smudge_a_card_and_it_is_never_darker_than_its_own_light(self):
        # round 3's smudge: the ring held a few vertices in a formation's shadow, and a card vertex took one of them
        ys, zs = np.meshgrid(np.linspace(-1.0, 1.0, 21), np.linspace(-1.0, 1.0, 21))
        Ps = np.stack([np.zeros(ys.size), ys.ravel(), zs.ravel()], 1)
        dark = (Ps[:, 1] > 0.25) & (Ps[:, 1] < 0.45) & (Ps[:, 2] > 0.25) & (Ps[:, 2] < 0.45)
        Cs = np.where(dark[:, None], 0.01, 0.4).astype(np.float32) * np.ones((1, 4), np.float32)
        Os = np.where(dark, 0.9, 0.1)
        Pc = np.array([[0.05, y, z] for y in (-0.2, 0.0, 0.2) for z in (-0.2, 0.0, 0.2)])
        own = np.full((len(Pc), 4), 0.2, np.float32)
        C, O, ok = cb.card_light_rows(Pc, np.zeros(len(Pc), int), Ps, Cs, Os, own, np.full(len(Pc), 0.3))
        lum = C[:, :3] @ np.array([0.2126, 0.7152, 0.0722])
        self.assertTrue(ok.all())
        self.assertGreater(lum.min(), cb.CARD_RING_SHARE * 0.4 - 1e-6)   # no smudge at the corner by the shadow
        self.assertTrue(np.all(O <= 0.3 + 1e-9))                         # the lantern never dimmer than its own
        # a card whose own light is brighter than the wall round it keeps at least CARD_OWN_FLOOR of it
        own = np.full((len(Pc), 4), 0.7, np.float32)
        C, O, ok = cb.card_light_rows(Pc, np.zeros(len(Pc), int), Ps, Cs, Os, own, np.full(len(Pc), 0.3))
        lum = C[:, :3] @ np.array([0.2126, 0.7152, 0.0722])
        self.assertTrue(np.all(lum >= cb.CARD_OWN_FLOOR * 0.7 - 1e-5))

    def test_the_cards_fill_is_the_viewers(self):
        # round 5 (under_adit 180): the cards' vertex light goes through the viewer's dim-light fill, as the page does
        import re
        cfg = open(os.path.join(BLENDER, "..", "..", "apps", "walk", "src", "config.ts"), encoding="utf8").read()
        m = re.search(r"fill:\s*\{([^}]*)\}", cfg)
        self.assertIsNotNone(m)
        vals = {k: float(v) for k, v in re.findall(r"(\w+):\s*([0-9.]+)", m.group(1))}
        self.assertEqual(vals, cb.VIEWER_FILL)
        warm = np.array([[0.0447, 0.0373, 0.0248], [2.0, 1.6, 1.0]])
        out = cb.viewer_fill_rows(warm)
        w = np.array([0.2126, 0.7152, 0.0722])
        # dim light: most of its colour gone (red over blue falls from 1.8 towards 1); bright light: untouched
        self.assertLess(out[0, 0] / out[0, 2], 1.25)
        self.assertGreater(out[0] @ w, warm[0] @ w)                  # the lift
        self.assertTrue(np.allclose(out[1], warm[1]))
        self.assertTrue(np.allclose(cb.viewer_fill_rows(warm, 0.0), warm))
        half = cb.viewer_fill_rows(warm, np.array([0.5, 0.5]))
        self.assertTrue(np.allclose(half, 0.5 * (warm + out)))

    def test_the_cards_fill_is_on_by_default(self):
        # A634: every cave's cards take the fill; --no-card-fill leaves it out
        self.assertTrue(cb.parse(["--section", "x.json"]).card_fill)
        self.assertTrue(cb.parse(["--section", "x.json", "--card-fill"]).card_fill)
        self.assertFalse(cb.parse(["--section", "x.json", "--no-card-fill"]).card_fill)

    def test_a_card_with_no_wall_round_it_keeps_its_own_look(self):
        Ps = np.array([[5.0, 5.0, 5.0], [5.1, 5.0, 5.0]])     # the shell's nearest rock is metres away
        Cs = np.full((2, 4), 0.02, np.float32)
        Pc = np.array([[0.0, y, z] for y in (-0.2, 0.2) for z in (-0.2, 0.2)])
        own = np.full((len(Pc), 4), 0.3, np.float32)
        C, O, ok = cb.card_light_rows(Pc, np.zeros(len(Pc), int), Ps, Cs, np.zeros(2), own, np.full(len(Pc), 0.4))
        self.assertFalse(ok.any())
        self.assertTrue(np.allclose(C, own))
        self.assertTrue(np.allclose(O, 0.4))

    def test_the_gate_lamp_is_a_caged_glass_and_the_vista_is_not_lilac(self):
        hx, hy, hz = cb.LAMP_GLASS_HALF
        self.assertLess(max(hx, hy), 0.07)
        parts = cb.lamp_cage((1.0, 2.0, 3.0), (1.0, 0.0))
        self.assertEqual(len(parts), 5)
        V, _F = cb.merge(parts)
        self.assertGreater(V[:, 0].max() - V[:, 0].min(), 2 * hx)
        self.assertGreater(V[:, 2].max() - V[:, 2].min(), 2 * hz)
        import meshy_room_build as rb
        d = rb.agx(np.array([cb.LAMP_GLASS_EMIT]) * self.look["wdi_exposure"])[0]
        self.assertTrue(np.all(np.asarray(cb.LAMP_GLASS_EMIT) <= 1.0))
        self.assertGreater(d[0], d[2] + 0.1)            # warm, a lantern ...
        self.assertGreater(d[1], 0.78)                  # ... yellow-white, not the old peach (#F0B481, green 0.71)
        self.assertLess(d[0] - d[1], 0.1)
        for h in (cb.VISTA_SNOW, cb.VISTA_GRAVEL, cb.VISTA_WALL):
            r, g, b = (int(h[i:i + 2], 16) for i in (1, 3, 5))
            self.assertGreaterEqual(r, b, h)   # never bluer than red: no lilac under the sky's blue light

    def test_the_vista_light_is_taken_to_the_villages_blue_ink_at_its_own_luminance(self):
        blue = np.array([[0.10, 0.14, 0.40], [0.02, 0.03, 0.08], [0.30, 0.28, 0.25]])
        out = cb.neutral_rows(blue)
        w = np.array([0.2126, 0.7152, 0.0722])
        self.assertTrue(np.allclose(out @ w, blue @ w))
        ink = cb.neutral_rows(blue, 1.0)
        # the hue is the village's fog: blue over green over red, so it reads blue (round 3b: grey) and never lilac
        self.assertTrue((ink[:, 2] > ink[:, 1]).all() and (ink[:, 1] > ink[:, 0]).all())
        g = np.array(cb.VISTA_INK)
        self.assertTrue(np.allclose(ink / ink.sum(1, keepdims=True), g / g.sum(), atol=1e-9))
        # a warm row turns blue; the result keeps a little of the bake's own colour
        self.assertGreater(out[2, 2], out[2, 0])
        self.assertTrue(np.allclose(out, (1 - cb.VISTA_NEUTRAL) * blue + cb.VISTA_NEUTRAL * ink))
        self.assertTrue(np.allclose(cb.guard_display(out.copy()), out))   # the lilac and teal guards leave it

    def test_a_stubs_open_far_end_is_found(self):
        end = ("s", 0, 0.0, 1.0, 8.0, 6.7, (-0.5, 0.0, 0.5, 1.0))
        V, F = self._tube(8.0)
        self.assertGreater(cb.stub_hole(V, F, end, cell=0.0), 0)       # the open far end, at x = 8
        V2, F2 = self._tube(8.0, bend_at=5.0)
        self.assertEqual(cb.stub_hole(V2, F2, end, cell=0.0), 0)       # closed by the bend's wall, 3 m short of it

    def test_every_seam_arrival_sees_4m_of_passage_ahead(self):
        # round 4: the seam passages run straight about 5 m from the plane before they turn (levels_adit's arrivals
        # saw rock 1.3 and 1.9 m ahead in round 3b); the field along the arrival's facing at its eye
        eye = {"walk": 1.6, "crawl": 0.55, "sidle": 1.6, "climb": 1.6}
        net = json.load(open(os.path.join(UNDERMERE, "undermere.network.json"), encoding="utf-8"))
        # round 5: swallow's Killas slot is back in its round-3b bend. Straightened (round 4) it ran into the Clay
        # Hall's west wall with no rock between, so killas' stub had to run 34 m through the hall to end in rock and the
        # slot lined up with the swallow spawn (a black bar at heading 180). Its arrival sees rock 0.7 m ahead, as live.
        exempt = {("swallow", "swallow_killas")}
        short = []
        for key in net["sections"]:
            sec, _w = core.load_section(os.path.join(UNDERMERE, f"{key}.json"))
            for sm in sec.d["seams"]:
                if (key, sm["id"]) in exempt:
                    continue
                a = sm["arrival"]
                y = math.radians(a.get("yaw_deg", 0.0))
                o = np.array(a["at"], float) + [0.0, 0.0, eye[a["mode"]]]
                ts = np.arange(0.0, 4.0, 0.05)
                f = sec.field_points(o + ts[:, None] * np.array([-math.sin(y), math.cos(y), 0.0]))
                if (f <= 0).any():
                    short.append((key, sm["id"], round(float(ts[np.argmax(f <= 0)]), 2)))
        self.assertEqual(short, [])

    def test_every_stub_ends_in_rock(self):
        # round 4: each stub runs on until the neighbour's passage has left the window's prism, so its far face is
        # rock and the viewer never shows the clear colour through it (round 3b: navy rectangles at five stub ends)
        net = json.load(open(os.path.join(UNDERMERE, "undermere.network.json"), encoding="utf-8"))
        wrong = []
        for key in net["sections"]:
            sec, _w = core.load_section(os.path.join(UNDERMERE, f"{key}.json"))
            for sm in sec.d["seams"]:
                ax = 0 if sm["plane"]["axis"] == "x" else 1
                sg = 1.0 if sm["plane"].get("toward", "+") == "+" else -1.0
                u0, z0, u1, z1 = sm["window"]
                far = float(sm["stub_m"]) + (0.125 if sg > 0 else 0.0)
                uu, zz = np.meshgrid(np.arange(u0 - 0.25, u1 + 0.25 + 1e-9, 0.0625),
                                     np.arange(z0 - 0.25, z1 + 0.25 + 1e-9, 0.0625))
                P = np.zeros((uu.size, 3))
                P[:, ax], P[:, 1 - ax], P[:, 2] = sm["plane"]["at"] + sg * far, uu.ravel(), zz.ravel()
                if (sec.field_points(P) > 0).any():
                    wrong.append((key, sm["id"], float(sm["stub_m"])))
        self.assertEqual(wrong, [])

if __name__ == "__main__":
    unittest.main()
