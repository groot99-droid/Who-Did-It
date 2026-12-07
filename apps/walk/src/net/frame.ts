// R13.4 (DECISIONS A631, docs/round13/walk-match.md): how the server's positions and facings map onto a walk area.
// The builders lay each area on its game scene's tile grid, centred on the map (`stations/place.ts` `tileToWorld`):
// a tile's centre sits at x = (tx + 0.5 - w/2) * s east and z = (ty + 0.5 - h/2) * s south, glTF axes. The server
// holds positions in pixels, TILE_PX to a tile, with a spawn at its tile's centre, so the map is linear.
import { TILE_PX } from '@wdi/shared';
import { TILE_M } from '../stations/place';

/** One area's frame: its game scene's size in tiles and the metres a tile spans (`wdi_tile_m`, else 1.5). */
export interface AreaFrame {
  w: number;
  h: number;
  tileM: number;
}

/**
 * Rooms are laid out at 1 m a tile (`tools/blender/meshy_room_build.py`, `set_tile_m(1.0)`), and their files carry no
 * `wdi_tile_m` (measured on the `walk-areas` release, 2026-12-07); the village and the wild areas are 1.5 m.
 */
export const ROOM_TILE_M = 1;

/**
 * The frame of a loaded area: the scene's size from the content, the tile from the file's extras, else by its kind
 * (a room 1 m, anything else `TILE_M`).
 */
export function areaFrame(
  w: number,
  h: number,
  extras: Record<string, unknown>,
  kind: string | null = null,
): AreaFrame {
  const s = Number(extras.wdi_tile_m);
  const fallback = kind === 'room' ? ROOM_TILE_M : TILE_M;
  return { w, h, tileM: Number.isFinite(s) && s > 0 ? s : fallback };
}

/** A server position (pixels) to the area's plan position (metres, glTF x and z). */
export function gameToWalk(px: number, py: number, f: AreaFrame): { x: number; z: number } {
  return { x: (px / TILE_PX - f.w / 2) * f.tileM, z: (py / TILE_PX - f.h / 2) * f.tileM };
}

/** The inverse of `gameToWalk`. */
export function walkToGame(x: number, z: number, f: AreaFrame): { x: number; y: number } {
  return { x: (x / f.tileM + f.w / 2) * TILE_PX, y: (z / f.tileM + f.h / 2) * TILE_PX };
}

/**
 * The server's yaw (`atan2(dx, -dy)`: 0 faces north, east is +pi/2) to the walk's yaw (0 looks along -z, positive
 * turns left, so west is +pi/2): the one is the other with its sign turned. Its own inverse.
 */
export const serverYawToWalk = (yaw: number): number => -yaw;
export const walkYawToServer = (yaw: number): number => -yaw;

/**
 * The movement keys (forward, right: -1, 0 or 1) under the walk's yaw to the world vector the server reads
 * (`dx` east, `dy` south). The server normalises it, so only its direction matters.
 */
export function moveVector(forward: number, right: number, yaw: number): { x: number; y: number } {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  // Forward looks along (-sin, -cos) in (x, z); right is that turned a quarter clockwise seen from above.
  return { x: -s * forward + c * right, y: -c * forward - s * right };
}
