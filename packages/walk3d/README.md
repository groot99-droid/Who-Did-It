# @wdi/walk3d

The first-person 3D view's reusable code (`docs/round12/3d-mode.md`, FP2): loading a GLB or a walk index
(`docs/walk-areas.md`), the areas, the look and fog, the cave lightmap, the lantern, the capsule physics and dispose.
The walk-through (`apps/walk`) imports it; the client's 3D mode (FP3) will. The walk's README describes how each part
behaves.

It reads no build env (`import.meta.env`): the app works out where its world is and passes the address in
(`worldFromQuery`, `glbFromQuery`). Versions are pinned as in ARCHITECTURE 5.1.

```sh
pnpm --filter @wdi/walk3d test        # the controller maths, the traverse zones, the GLB contract
pnpm --filter @wdi/walk3d typecheck
```
