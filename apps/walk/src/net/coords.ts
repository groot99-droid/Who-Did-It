import balanceJson from '@wdi/content/data/balance.json';
import { DIRECTIONS, TILE_PX } from '@wdi/shared';

/**
 * R13.4 (A629): the server's frame and the walk's. The server keeps a seat in pixels of its scene (`TILE_PX` to a
 * tile, x east, y south) and a yaw of `atan2(dx, -dy)` (0 faces north, turning east is positive). The walk builds each
 * area in metres (`tileM` to a tile, x east, z south, the scene's centre on the origin, `stations/place.ts`
 * `tileToWorld`) and keeps a yaw where 0 looks along -z (north) and positive turns left (west).
 */

/** A scene's size in tiles and the metres to a tile in the area that draws it. */
export interface Frame {
  w: number;
  h: number;
  tileM: number;
}

/** A server position (pixels) as walk metres. */
export const pxToWorld = (px: number, py: number, f: Frame): { x: number; z: number } => ({
  x: (px / TILE_PX - f.w / 2) * f.tileM,
  z: (py / TILE_PX - f.h / 2) * f.tileM,
});

/** Walk metres as a server position (pixels). */
export const worldToPx = (x: number, z: number, f: Frame): { px: number; py: number } => ({
  px: (x / f.tileM + f.w / 2) * TILE_PX,
  py: (z / f.tileM + f.h / 2) * TILE_PX,
});

/** The server's yaw as the walk's (the walk turns the other way round), within (-pi, pi]. */
export const yawFromServer = (yaw: number): number => {
  const a = -yaw % (2 * Math.PI);
  if (a > Math.PI) return a - 2 * Math.PI;
  if (a <= -Math.PI) return a + 2 * Math.PI;
  return a;
};

/** The facing of a `sceneEnter` (`DIRECTIONS`, each an eighth of a turn east of the last, as `Portals.ts` reads it). */
export const yawOfFacing = (facing: string): number => {
  const i = (DIRECTIONS as readonly string[]).indexOf(facing);
  return i < 0 ? 0 : yawFromServer((i * Math.PI) / 4);
};

/** A walk wish (world x and z, at most 1 long) as `input.move`'s world-frame vector: z is the server's y. */
export const wishToMove = (wish: { x: number; z: number }): { dx: number; dy: number } => ({
  dx: wish.x,
  dy: wish.z,
});

/** The server's speeds (`balance.json` `movement`, GDD 3.7) in walk metres a second, so the two agree. */
export const speedsFor = (tileM: number): { walkSpeed: number; runSpeed: number } => ({
  walkSpeed: balanceJson.movement.walkTilesPerS * tileM,
  runSpeed: balanceJson.movement.runTilesPerS * tileM,
});
