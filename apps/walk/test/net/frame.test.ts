import { TILE_PX } from '@wdi/shared';
import { describe, expect, it } from 'vitest';
import {
  areaFrame,
  gameToWalk,
  moveVector,
  serverYawToWalk,
  walkToGame,
  walkYawToServer,
} from '../../src/net/frame';
import { tileToWorld } from '../../src/stations/place';

const centre = (t: number) => (t + 0.5) * TILE_PX; // the server puts a spawn at its tile's centre (Portals.ts)

describe('R13.4: the server-to-walk frame', () => {
  // Measured 2026-12-07: `walk-index.json` of the `walk-areas` release against the scenes' own spawns.
  it.each([
    ['cave_entry gallery', 10, 1, 20, 14, 0.75, -8.25],
    ['cave_entry sea', 18, 4, 20, 14, 12.75, -3.75],
    ['sea_exit cave', 1, 5, 18, 10, -11.25, 0.75],
  ])('puts %s where the walk index has it', (_name, tx, ty, w, h, x, z) => {
    const p = gameToWalk(centre(tx), centre(ty), areaFrame(w, h, {}));
    expect(p.x).toBeCloseTo(x, 6);
    expect(p.z).toBeCloseTo(z, 6);
  });

  it('agrees with the stations’ tile frame and reads the file’s tile size', () => {
    const f = areaFrame(17, 11, { wdi_tile_m: 1 });
    expect(f.tileM).toBe(1);
    const a = gameToWalk(centre(5), centre(1), f);
    const b = tileToWorld(5, 1, 17, 11, 1);
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.z).toBeCloseTo(b.z, 9);
    expect(areaFrame(4, 4, { wdi_tile_m: 'x' }).tileM).toBe(1.5);
  });

  it('lays a room without a tile size at 1 m', () => {
    // Measured 2026-12-07: `bakery_mixing_room`, tile (8, 1) of the 18 x 11 bakery, is at x -0.5 in `walk-room_bakery`.
    const f = areaFrame(18, 11, {}, 'room');
    expect(f.tileM).toBe(1);
    expect(gameToWalk(centre(8), centre(1), f).x).toBeCloseTo(-0.5, 6);
    expect(areaFrame(18, 11, { wdi_tile_m: 1.5 }, 'room').tileM).toBe(1.5);
  });

  it('round-trips a position', () => {
    const f = areaFrame(64, 48, {});
    const p = gameToWalk(1234.5, 987.25, f);
    const g = walkToGame(p.x, p.z, f);
    expect(g.x).toBeCloseTo(1234.5, 9);
    expect(g.y).toBeCloseTo(987.25, 9);
  });

  it('turns the facings the way the walk index writes them', () => {
    // The scenes' facings against the index's yaw_deg: s 180, w 90, e -90, n 0.
    expect(serverYawToWalk(-Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(serverYawToWalk(Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(serverYawToWalk(Math.PI))).toBeCloseTo(Math.PI);
    expect(walkYawToServer(serverYawToWalk(0.3))).toBeCloseTo(0.3);
  });

  it('walks forward along the look and strafes to its right', () => {
    const north = moveVector(1, 0, 0);
    expect(north.x).toBeCloseTo(0);
    expect(north.y).toBeCloseTo(-1);
    const fwd = moveVector(1, 0, Math.PI / 2); // looking west
    expect(fwd.x).toBeCloseTo(-1);
    expect(fwd.y).toBeCloseTo(0);
    const right = moveVector(0, 1, Math.PI / 2); // looking west, right is north
    expect(right.x).toBeCloseTo(0);
    expect(right.y).toBeCloseTo(-1);
    const v = moveVector(1, 0, 0.7);
    expect(Math.atan2(v.x, -v.y)).toBeCloseTo(walkYawToServer(0.7));
  });
});
