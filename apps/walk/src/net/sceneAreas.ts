/**
 * R13.4 (A629): which area of a walk index draws a server scene. `areas.ts` reads what the viewer needs to walk; a
 * match also needs each area's server scene, the ground it covers (`walk_region_xy`, so a scene split into sections
 * finds the section a seat stands in) and each portal's game id (`portal_id`, what `act.enterPortal` names). This
 * module reads those three from the same index JSON (docs/walk-areas.md 4) and imports nothing.
 */

export interface SceneArea {
  id: string;
  scene: string;
  kind: string;
  /** x0, z0, x1, z1 in walk metres (glTF z = -north), or null when the index gives none. */
  region: [number, number, number, number] | null;
  /** Viewer portal id (`wbdoor`) to the game's (`wb.door`). */
  portalIds: Map<string, string>;
  /** The viewer ids of the portals that are seams: walk-only crossings between two areas of one server scene. */
  seams: Set<string>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The rectangle of a plan-view `_xy` (x east, y north) in glTF x and z. */
function regionOf(v: unknown): SceneArea['region'] {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number' && Number.isFinite(n)))
    return null;
  const [x0, y0, x1, y1] = v as number[];
  return [Math.min(x0!, x1!), Math.min(-y0!, -y1!), Math.max(x0!, x1!), Math.max(-y0!, -y1!)];
}

/** Every area of a raw walk index with its scene, region and portal ids; nothing for a malformed index. */
export function sceneAreas(raw: unknown): SceneArea[] {
  if (!isObject(raw) || !isObject(raw.areas)) return [];
  const out: SceneArea[] = [];
  for (const [id, a] of Object.entries(raw.areas)) {
    if (!isObject(a) || typeof a.scene !== 'string') continue;
    const portalIds = new Map<string, string>();
    const seams = new Set<string>();
    for (const p of Array.isArray(a.portals) ? a.portals : []) {
      if (isObject(p) && typeof p.id === 'string' && typeof p.portal_id === 'string')
        portalIds.set(p.id, p.portal_id);
      if (isObject(p) && typeof p.id === 'string' && typeof p.seam === 'string') seams.add(p.id);
    }
    out.push({
      id,
      scene: a.scene,
      kind: typeof a.kind === 'string' ? a.kind : '',
      region: regionOf(a.walk_region_xy),
      portalIds,
      seams,
    });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * The area that draws `sceneId` at walk position (x, z): the one whose region holds the point, else the nearest
 * region's, else the first of the scene's; null when no area draws the scene (not built in 3D yet).
 */
export function areaOfScene(
  areas: readonly SceneArea[],
  sceneId: string,
  x: number,
  z: number,
): SceneArea | null {
  const mine = areas.filter((a) => a.scene === sceneId);
  if (mine.length <= 1) return mine[0] ?? null;
  const gap = (a: SceneArea): number => {
    if (!a.region) return Infinity;
    const [x0, z0, x1, z1] = a.region;
    return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  };
  return mine.reduce((best, a) => (gap(a) < gap(best) ? a : best));
}
