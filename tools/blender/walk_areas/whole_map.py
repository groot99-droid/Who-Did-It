"""Gather the whole walkable HollowMere into one folder of area files, the folder the contract's index needs
(docs/walk-areas.md, section 2: one folder, `walk-<areaId>.glb` beside `walk-index.json`).

    python tools/blender/walk_areas/whole_map.py --out tools/blender/build/whole_map \
        --village <folder of walk-village_*.glb> --caves <folder of walk-under_*.glb> \
        --rooms <folder of <sceneId>.glb> --wild <folder of walk-<scene>.glb>

Standard library only; no Blender. Every file is copied (never linked or moved), with its `<file>.collision.f32`
where there is one. The village sections, the caves and the wild areas are copied as they are. A room file of
`meshy_room_build.py` (`<sceneId>.glb`, made before the contract named its file and Area extras) is written as
`walk-room_<sceneId>.glb` with three extras added to its `Area_room_<sceneId>` node and nothing else changed:

- `wdi_area`: `room_<sceneId>`;
- `wdi_kind`: `room`;
- `wdi_walk_region`: the plan rectangle (Blender x east, y north) round its collision mesh's bounds (the accessor's
  min and max, which a Draco-compressed mesh carries too), its spawns, its portals and the origin, rounded out to
  0.05 m.

Only the GLB's JSON chunk is rewritten (padded with spaces to four bytes, as the format says); its binary chunk is
copied byte for byte. A room whose Area already has all three extras is copied as it is. Then run `walk_index.py`
on the folder (its README gives the command).
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import shutil
import struct
import sys


def read_glb(path):
    with open(path, "rb") as fh:
        b = fh.read()
    magic, version, length = struct.unpack_from("<III", b, 0)
    if magic != 0x46546C67 or version != 2:
        raise ValueError(f"{path}: not a glTF 2 binary")
    clen, ctype = struct.unpack_from("<II", b, 12)
    if ctype != 0x4E4F534A:
        raise ValueError(f"{path}: the first chunk is not JSON")
    j = json.loads(b[20:20 + clen].decode("utf-8"))
    rest = b[20 + clen:]
    return j, rest


def write_glb(path, j, rest):
    body = json.dumps(j, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    body += b" " * ((4 - len(body) % 4) % 4)
    total = 12 + 8 + len(body) + len(rest)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(body), 0x4E4F534A))
        fh.write(body)
        fh.write(rest)


def plan_xy(node):
    t = node.get("translation") or [0.0, 0.0, 0.0]
    return t[0], -t[2]   # glTF (x, y up, z) -> Blender plan (x, -z)


def room_file(src, out_dir):
    scene = os.path.splitext(os.path.basename(src))[0]
    area = f"room_{scene}"
    j, rest = read_glb(src)
    nodes = j["nodes"]
    roots = j["scenes"][j.get("scene", 0)]["nodes"]
    an = next((nodes[i] for i in roots if nodes[i].get("name") == f"Area_{area}"), None)
    cn = next((nodes[i] for i in roots if nodes[i].get("name") == f"HM_Collision_{area}"), None)
    if an is None or cn is None:
        raise ValueError(f"{src}: no Area_{area} or HM_Collision_{area} at the scene root")
    ex = an.setdefault("extras", {})
    added = []
    if "wdi_walk_region" not in ex:
        xs, ys = [0.0], [0.0]
        mesh = j["meshes"][cn["mesh"]]
        for p in mesh["primitives"]:
            acc = j["accessors"][p["attributes"]["POSITION"]]
            lo, hi = acc["min"], acc["max"]
            xs += [lo[0], hi[0]]
            ys += [-hi[2], -lo[2]]
        stack = list(an.get("children", []))
        while stack:
            n = nodes[stack.pop()]
            stack += n.get("children", [])
            if n.get("name", "").startswith(("Spawn_", "Portal_")):
                x, y = plan_xy(n)
                xs.append(x)
                ys.append(y)

        def out(v, up):
            return round((math.ceil(v / 0.05) if up else math.floor(v / 0.05)) * 0.05, 2)
        ex["wdi_walk_region"] = [out(min(xs), False), out(min(ys), False), out(max(xs), True), out(max(ys), True)]
        added.append("wdi_walk_region")
    for k, v in (("wdi_area", area), ("wdi_kind", "room")):
        if k not in ex:
            ex[k] = v
            added.append(k)
    dst = os.path.join(out_dir, f"walk-{area}.glb")
    if added:
        write_glb(dst, j, rest)
    else:
        shutil.copyfile(src, dst)
    return dict(area=area, src=os.path.basename(src), added=added, walk_region=ex["wdi_walk_region"])


def copy_with_collision(src, out_dir):
    dst = os.path.join(out_dir, os.path.basename(src))
    shutil.copyfile(src, dst)
    f32 = src + ".collision.f32"
    if os.path.isfile(f32):
        shutil.copyfile(f32, dst + ".collision.f32")
    return os.path.basename(src)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="whole_map.py", description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--village", help="a folder of walk-village_*.glb (the village cut)")
    ap.add_argument("--caves", help="a folder of walk-under_*.glb (the Undermere)")
    ap.add_argument("--rooms", help="a folder of <sceneId>.glb (meshy_room_build.py) or walk-room_*.glb")
    ap.add_argument("--wild", help="a folder of walk-<scene>.glb (meshy_wild_walk.py)")
    a = ap.parse_args(argv)
    os.makedirs(a.out, exist_ok=True)
    if glob.glob(os.path.join(a.out, "walk-*.glb")):
        print(f"{a.out} already holds area files: give an empty folder", file=sys.stderr)
        return 2
    done = dict(village=[], caves=[], rooms=[], wild=[])
    if a.village:
        done["village"] = [copy_with_collision(p, a.out) for p in sorted(glob.glob(os.path.join(a.village, "walk-village_*.glb")))]
    if a.caves:
        done["caves"] = [copy_with_collision(p, a.out) for p in sorted(glob.glob(os.path.join(a.caves, "walk-under_*.glb")))]
    if a.wild:
        done["wild"] = [copy_with_collision(p, a.out) for p in sorted(glob.glob(os.path.join(a.wild, "walk-*.glb")))]
    if a.rooms:
        for p in sorted(glob.glob(os.path.join(a.rooms, "*.glb"))):
            base = os.path.basename(p)
            if base.startswith("walk-room_"):
                done["rooms"].append(dict(area=base[5:-4], src=base, added=[]))
                copy_with_collision(p, a.out)
            elif not base.startswith("walk-"):
                done["rooms"].append(room_file(p, a.out))
    for k, v in done.items():
        print(f"{k}: {len(v)}")
    for r in done["rooms"]:
        if r["added"]:
            print(f"  {r['area']}: added {', '.join(r['added'])}; walk region {r['walk_region']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
