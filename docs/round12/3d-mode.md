# The 3D mode: a match played in first person

The plan for A613's second mode, written 2026-12-07 when the owner said "start building the 3d game mode". DECISIONS
A622 records it. The 3D walk-through (`apps/walk`, A610, live at `/Who-Did-It/walk/`) shows the town. This plan makes
it a way to **play a match**: the same lobby, server, rules, HUD and wire as the 2.5D mode, with the world drawn in
first person from the walk areas (`docs/walk-areas.md`) instead of the isometric sprites.

## 1. The idea in six lines

1. The server does not change. A 3D player is a seat like any other. Positions, collisions, portals, visibility and
   every verb stay as the server runs them today, so 2.5D and 3D players can share a match.
2. The 3D mode is a renderer in `apps/client`, beside the sprite world (`world3/`, A618). It is loaded by a dynamic
   `import()` behind `?mode=3d` until FP8 adds the pick. The boot, the lobby, the role card and the DOM HUD are the
   2.5D client's own.
3. The 3D world is the walk areas' GLBs from the `walk-areas` release. They are built on the game's own tile grid,
   so a server position maps onto them with one linear formula (section 2).
4. The camera is the player's eyes at the server's position of its own seat, its height from a ray down onto the
   area's collision mesh. The mouse or the right stick turns it. The movement keys go to the server as a world vector
   turned by the look (`fp/frame.ts`).
5. Other seats, NPCs, mobs, bodies and clues are drawn where the server says they are: billboards of the 2.5D figure
   sprites first (FP5), the 41 character models later (FP9).
6. The walk-only caves (The Undermere) have no game scene and are not reached in a match.

## 2. The frame (measured 2026-12-07)

The Blender builds place a tile corner `tx` at `(tx - w/2) * S` east and `ty` at `(h/2 - ty) * S` north, `w` by `h` the
scene's size, `S` the metres a tile spans (`tools/blender/meshy_village_build.py` `wx`/`wy`,
`meshy_village_look.tile_xy`). In glTF axes, with the server's positions in pixels (`TILE_PX` 64 to a tile):

```
x = (px / 64 - w/2) * S        z = (py / 64 - h/2) * S        walk yaw = -server yaw
```

Checked against the release's `walk-index.json`: 79 spawns in 24 scenes match a scene spawn by id.

| Areas | `S` | Fit |
|---|---|---|
| `cave_entry`, `cave_gallery`, `forest`, `forest_deep`, `sea_exit` | 1.5 | exact: every spawn on its tile's centre |
| The six village sections (`overworld`, 64 x 48) | 1.5 | 0.9 to 2.3 m: the 3D spawns stand off their doors; `overworld_barn` is 4.7 m off |
| The 21 rooms | about 1.0, per room | 1 to 7 m with 1.5: each room is built at its own scale, which the index does not give |

So the village and the wild areas can be played now. A room needs its frame in the index (FP1).

## 3. The steps

One branch and one PR each, under 400 lines, with tests. Owners are proposed; the orchestrator assigns them in
`docs/SESSIONS.md`.

| Step | What | Owner |
|---|---|---|
| **FP0** | This plan, A622, and `apps/client/src/fp/frame.ts` with its tests (the frame of section 2) | orchestrator |
| **FP1** | The index gains each area's frame: `frame: { w, h, tile_m }` from the scene's `wdi_map_w`, `wdi_map_h`, `wdi_tile_m`. A room's builder writes its own `wdi_tile_m`. `walk-areas.md` goes to 1.2 and `check_areas.mjs` checks every spawn against its scene within 0.6 m (1.5 m for a door stand-off). The release is rebuilt once | Blender (laptop) session |
| **FP2** | `@wdi/walk3d`: the loader, the areas, the look, the lightmap and the capsule physics move out of `apps/walk/src` into a package that both apps import. `apps/walk` keeps working and its e2e stays green | client session |
| **FP3** | `?mode=3d`: the World scene mounts the first-person view under the DOM HUD and hides the Phaser canvas. The camera rides its own seat (interpolated as the 2.5D view does), pointer lock and mouse look, WASD through `moveVector`, the touch stick for phones | client session |
| **FP4** | Areas follow the seat: a scene change (portal transit) loads that scene's area. In the village the section under the seat is loaded, and the next one is fetched near a seam. The loading screen covers a swap | client session |
| **FP5** | Others in the world: seats, NPCs, mobs, bodies, clues and nodes as upright billboards of the 2.5D sprites at their server positions. The atlas direction is taken from the facing and the camera (as `world3/facing.ts`). The interact prompt and the targets come from the same views the 2.5D mode uses | client session |
| **FP6** | The look is a facing: the input sends the look's yaw while standing, so a seat faces where its player looks (the reserved `yaw`, ARCHITECTURE 5.13). Protocol and GDD change in the same PR | server and shared |
| **FP7** | Day and night, the lamps, darkness and the lantern from the server's state, on the walk's lights (`lantern.ts`, `look.ts`) | client session |
| **FP8** | The pick: a 2.5D / 3D choice on the landing page and in Settings, kept per device. GDD 3.13 and UI.md change in the same PR (A613's rule) | client session |
| **FP9** | Figures as the character models (`char-models`, 41 GLBs) with the walk and run clips, in place of the billboards | client session |
| **FP10** | Budgets and the gate: frame time and memory on the test phone, the e2e of a 3D match beside a 2.5D one, a bot soak with two 3D clients | test session |

FP2 and FP1 can run in parallel. FP3 needs FP2. FP4 to FP7 need FP3. Rooms are playable in 3D after FP1 and FP4.

## 4. What stays the same

- Role secrecy: the 3D view reads the same private and public views as the 2.5D one. It gets nothing more, so it
  can reveal nothing more.
- Every action is queued and consumed inside `step()`. The 3D mode sends the same messages.
- Scene, portal and spawn ids, `SCENE_IDS`, `balance.json` and the rules are unchanged by FP0 to FP5 and FP7 to FP10.
  FP6 changes the input message and the GDD together.

## 5. Open (A622)

1. Mixed matches: whether a lobby may hold 2.5D and 3D players together (assumed yes: the server sees no difference),
   or the host picks one mode for the party.
2. Where the 3D walls and the server's grid disagree (the village is 1 to 5 m off in places), whether the server's
   collision stays the truth with the 3D view clipping, or the walk's capsule physics is kept on the client and the
   server reconciles. FP3 starts with the server as the truth.
3. Whether the 3D view's narrower field of view needs a rule (for example a wider report or interact reach) to keep
   it fair with the 2.5D overhead view. Measured in FP10's playtests.
4. Whether the caves of The Undermere ever join the game as scenes (new ids and prefixes, WORLD 4.3).
5. The phone: whether the 3D mode ships on phones or desktop first.
