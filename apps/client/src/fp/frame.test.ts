import { TILE_PX } from '@wdi/shared';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TILE_M,
  gameToWalk,
  moveVector,
  serverYawToWalk,
  walkToGame,
  walkYawToServer,
} from './frame';

const centre = (t: number) => (t + 0.5) * TILE_PX; // the server puts a spawn at its tile's centre (Portals.ts)

describe('the 3D mode frame (FP0)', () => {
  // Measured 2026-12-07: spawns of `walk-index.json` on the `walk-areas` release against the scenes' own spawns.
  it.each([
    ['cave_entry gallery', 10, 1, { w: 20, h: 14 }, 0.75, -8.25],
    ['cave_entry sea', 18, 4, { w: 20, h: 14 }, 12.75, -3.75],
    ['sea_exit cave', 1, 5, { w: 18, h: 10 }, -11.25, 0.75],
  ])('puts %s where the walk index has it', (_name, tx, ty, size, x, z) => {
    const p = gameToWalk(centre(tx), centre(ty), { ...size, tileM: DEFAULT_TILE_M });
    expect(p.x).toBeCloseTo(x, 6);
    expect(p.z).toBeCloseTo(z, 6);
  });

  it('round-trips a position', () => {
    const f = { w: 64, h: 48, tileM: 1.5 };
    const p = gameToWalk(1234.5, 987.25, f);
    const g = walkToGame(p.x, p.z, f);
    expect(g.x).toBeCloseTo(1234.5, 9);
    expect(g.y).toBeCloseTo(987.25, 9);
  });

  it('turns the facings the way the walk index writes them', () => {
    // The scenes' facings against the index's yaw_deg: s 180, w 90, e -90, n 0.
    const server = { n: 0, e: Math.PI / 2, s: Math.PI, w: -Math.PI / 2 };
    expect(serverYawToWalk(server.w)).toBeCloseTo(Math.PI / 2);
    expect(serverYawToWalk(server.e)).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(serverYawToWalk(server.s))).toBeCloseTo(Math.PI);
    expect(walkYawToServer(serverYawToWalk(0.3))).toBeCloseTo(0.3);
  });

  it('walks forward along the look and strafes to its right', () => {
    const north = moveVector(1, 0, 0);
    expect(north.x).toBeCloseTo(0);
    expect(north.y).toBeCloseTo(-1);
    const westLook = Math.PI / 2;
    const fwd = moveVector(1, 0, westLook);
    expect(fwd.x).toBeCloseTo(-1);
    expect(fwd.y).toBeCloseTo(0);
    const right = moveVector(0, 1, westLook); // looking west, right is north
    expect(right.x).toBeCloseTo(0);
    expect(right.y).toBeCloseTo(-1);
    // The server's yaw of a forward step is the look turned back to its frame.
    const yaw = 0.7;
    const v = moveVector(1, 0, yaw);
    expect(Math.atan2(v.x, -v.y)).toBeCloseTo(walkYawToServer(yaw));
  });
});
