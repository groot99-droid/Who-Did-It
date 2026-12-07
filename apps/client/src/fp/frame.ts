// The 3D mode's frame (docs/round12/3d-mode.md, step FP0; DECISIONS A622): how a server position and facing map
// onto the first-person world of the walk areas (docs/walk-areas.md). The Blender builds lay each area on the game
// scene's own tile grid, centred on the map: a tile's centre (tx + 0.5, ty + 0.5) sits at
// x = (tx + 0.5 - w / 2) * tileM east and z = (ty + 0.5 - h / 2) * tileM south, in glTF axes (x east, y up, z south).
// The server's positions are pixels, TILE_PX to a tile, so the map is linear and needs no table.
import { TILE_PX } from '@wdi/shared';

/** The village, the woods and the caves are built at 1.5 m a tile (`meshy_village_look.TILE_M`). */
export const DEFAULT_TILE_M = 1.5;

/** One area's frame: the game scene's size in tiles and the metres a tile spans in the area's file. */
export interface AreaFrame {
  w: number;
  h: number;
  tileM: number;
}

export interface WalkPoint {
  x: number;
  z: number;
}

export interface GamePoint {
  x: number;
  y: number;
}

/** A server position (pixels) to the area's plan position (metres, glTF axes). */
export function gameToWalk(px: number, py: number, f: AreaFrame): WalkPoint {
  return { x: (px / TILE_PX - f.w / 2) * f.tileM, z: (py / TILE_PX - f.h / 2) * f.tileM };
}

/** The inverse of `gameToWalk`. */
export function walkToGame(x: number, z: number, f: AreaFrame): GamePoint {
  return { x: (x / f.tileM + f.w / 2) * TILE_PX, y: (z / f.tileM + f.h / 2) * TILE_PX };
}

/**
 * The server's yaw (`atan2(dx, -dy)`: 0 faces north, east is +pi/2) to the walk viewer's yaw (0 looks along -z,
 * positive turns left, so west is +pi/2): one is the other with its sign turned.
 */
export function serverYawToWalk(yaw: number): number {
  return -yaw;
}

export function walkYawToServer(yaw: number): number {
  return -yaw;
}

/**
 * The movement keys of a first-person view (forward, right as -1, 0 or 1) under the walk yaw to the world-frame
 * vector the server reads (`dx` east, `dy` south). The server normalises it, so only its direction matters.
 */
export function moveVector(forward: number, right: number, yaw: number): GamePoint {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  // Forward looks along (-sin, -cos) in (x, z); right is that turned a quarter clockwise seen from above.
  return { x: -s * forward + c * right, y: -c * forward - s * right };
}
