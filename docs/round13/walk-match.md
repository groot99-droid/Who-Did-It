# R13.4: the walk joins a match

The build plan for ROADMAP R13.4 (DECISIONS A629 (1), A631). `apps/walk` becomes the game's client: it joins a
`PartyRoom` match and plays it in first person. The server, the wire, the rules and every id stay as they are; a walk
player is a seat like any other. Written 2026-12-07 by the Story mode orchestrator after the owner's "start building
the 3d game mode" and "use the defaults and keep building. stop building the 2.5 mode".

## 1. The frame (measured 2026-12-07)

The builders lay each area on its game scene's tile grid, centred on the map (`apps/walk/src/stations/place.ts`
`tileToWorld`). With the server's positions in pixels (`TILE_PX`, 64 to a tile):

```
x = (px / 64 - w/2) * s        z = (py / 64 - h/2) * s        walk yaw = -server yaw
```

`w` by `h` is the scene's size from `@wdi/content`, and `s` is the file's `wdi_tile_m`. A file without one is a room at 1 m (`meshy_room_build.py`) or another area at 1.5 m.
`apps/walk/src/net/frame.ts` holds it. Checked against the `walk-areas` release's index: 79 spawns in 24 scenes
match the scene spawn of the same id.
- **Wild areas:** exact.
- **Village:** within 0.9 to 2.3 m, where the 3D spawns stand back from their doors. `overworld_barn` is 4.7 m off.
- **Rooms:** built at 1 m a tile, and their files carry no `wdi_tile_m`. At 1 m every room spawn is within 0.7 m of the game's, except the `apoth_shop` stairs at 1.66 m (measured by the walk/cave session).

## 2. The pieces

R13.4 runs as one branch per piece (`claude/r13-walk-net-<x>`) in the paths SESSIONS gives R13.4: `apps/walk/src/net/**`,
`apps/walk/src/lobby/**`, hooks in `apps/walk/src/main.ts` and `apps/walk/e2e/net*`. Each piece is under 400 lines and
has tests.

| Piece | What |
|---|---|
| **a** | This plan, A631 and the frame (`net/frame.ts`) with its tests |
| **b** | The connection. The Colyseus client is pinned as `apps/client` pins it (ARCHITECTURE 5.1). A lobby page in `lobby/`: name, create, join by code or by `#/join/CODE`, the seat list, Start. Two walk browsers join one room |
| **c** | Your seat. The keys and the stick send the `move` input through `moveVector` each tick. The camera rides your seat's server position, interpolated as the 2.5D view did. Its height comes from a ray down onto the collision mesh, and its yaw from the mouse. **The server's grid is the truth:** the walk's capsule only places the eye (A631 (2)) |
| **d** | Areas follow the seat. A scene change (portal transit) loads that scene's area and its frame. In the village, the section under the seat is loaded, and the next one is fetched near a seam |
| **e** | Others in the world: seats, NPCs and mobs from the scene's state, drawn as the character models (`char-models`) with their walk and idle clips at their server positions and yaws. Bodies and clues are drawn from the same state |
| **f** | The match around the walk. The role card, the day and night, the meeting and the vote, and the game over, as DOM panels over the canvas. They read the same private and public views the 2.5D client read, so they can reveal no more |
| **g** | The e2e: two walk browsers join one room and see each other move (R13.4's exit) |
| **h** | Acting in the match: E on the nearest body, clue, bell or door, Q, R and F for the card's active abilities (a seat-aimed one opens a picker), X to strike, as the 2.5D client targets them (`net/act.ts`); the server's refusal as a toast. Split h1 (the rules) and h2 (the keys) |
| **i** | The server's refusals as lines: the 2.5D client's copy (`net/refusals.ts`), carried over before R13.7 removes it |
| **j** | The e2e of a door: a seat walks the grid's route to the nearest open door and goes through it (`e2e/net-door.spec.ts`) |
| **k** | Inspecting a figure: E on the nearest living figure when nothing else is in reach, the card of what the eye reads, and the toasts when you are inspected or get a hunch (the 2.5D copy, carried over) |
| **l** | Your own death: a ghost's panel with every seat's role, the shade's without them, and the line's panel (how and where you fell) until you are back. With `?debug` the room is on `window.__walkRoom` for the server's own debug messages |

R13.5 (served boards in the walk) builds on c to f.

## 3. The defaults (A631)

1. A frozen 2.5D client may still join the same room until R13.7 removes it. The server sees no difference.
2. The server's collision is the truth where the 3D walls and its grid disagree. The walk view can clip a wall.
3. No rule changes for the narrower first-person view until a playtest asks for one.
4. The Undermere caves stay walk-only: they have no game scene.
5. Desktop first. The touch stick follows once a match plays on desktop.
