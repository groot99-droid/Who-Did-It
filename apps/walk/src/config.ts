// The walk page's build settings: where its world comes from. The viewer's constants are in @wdi/walk3d (config.ts);
// the package reads no build env, so the addresses are worked out here and passed in.

/** Where the world GLB comes from when neither `?glb=` nor a dropped file gives one. The Pages deploy downloads
 * `hollowmere_walk.glb` from the `walk-glb` release into the walk's folder and sets `VITE_WALK_GLB` to its name, so
 * it loads from the same origin. Without that (a local build, CI, no release yet) there is no default and the page
 * asks for a file. */
const WALK_GLB_FILE: string | undefined = import.meta.env.VITE_WALK_GLB;
export const DEFAULT_GLB_URL: string | null = WALK_GLB_FILE
  ? `${import.meta.env.BASE_URL}${WALK_GLB_FILE}`
  : null;

/** The index a build opens when the address names no world (docs/walk-areas.md, section 2): `VITE_WALK_INDEX`, a
 * `walk-index.json` beside the page or a full address. It wins over `DEFAULT_GLB_URL`; `?glb=` wins over both. The
 * Pages deploy sets it to `walk-index.json` when the `walk-areas` release holds one; otherwise it is null. */
const WALK_INDEX_FILE: string | undefined = import.meta.env.VITE_WALK_INDEX;
export const DEFAULT_INDEX_URL: string | null = WALK_INDEX_FILE
  ? /^[a-z]+:/i.test(WALK_INDEX_FILE)
    ? WALK_INDEX_FILE
    : `${import.meta.env.BASE_URL}${WALK_INDEX_FILE}`
  : null;
