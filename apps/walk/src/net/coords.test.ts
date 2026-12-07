import { describe, expect, it } from 'vitest';
import { TILE_PX } from '@wdi/shared';
import { tileToWorld } from '../stations/place';
import { pxToWorld, speedsFor, wishToMove, worldToPx, yawFromServer, yawOfFacing } from './coords';
import { wishFromInput } from '../physics/controller';

const VILLAGE = { w: 64, h: 48, tileM: 1.5 };

describe('the server frame and the walk frame (R13.4)', () => {
  it('puts a tile centre where the stations put it', () => {
    for (const [tx, ty] of [
      [0, 0],
      [31, 23],
      [63, 47],
      [10, 40],
    ] as const) {
      const at = pxToWorld((tx + 0.5) * TILE_PX, (ty + 0.5) * TILE_PX, VILLAGE);
      const want = tileToWorld(tx, ty, VILLAGE.w, VILLAGE.h, VILLAGE.tileM);
      expect(at.x).toBeCloseTo(want.x);
      expect(at.z).toBeCloseTo(want.z);
    }
  });

  it('turns metres back into the same pixels', () => {
    const room = { w: 18, h: 11, tileM: 2 };
    const back = worldToPx(pxToWorld(321, 97, room).x, pxToWorld(321, 97, room).z, room);
    expect(back.px).toBeCloseTo(321);
    expect(back.py).toBeCloseTo(97);
  });

  it("sends a forward wish as the server's world vector: looking north moves up the map", () => {
    expect(wishToMove(wishFromInput(1, 0, 0, false))).toEqual({ dx: expect.closeTo(0), dy: -1 });
    // A quarter turn left looks west.
    const west = wishToMove(wishFromInput(1, 0, Math.PI / 2, false));
    expect(west.dx).toBeCloseTo(-1);
    expect(west.dy).toBeCloseTo(0);
  });

  it("reads the server's yaw (atan2(dx, -dy)) the walk's way round", () => {
    // The server faces east at +pi/2; the walk turns right (east) with a negative yaw.
    const east = wishFromInput(1, 0, yawFromServer(Math.PI / 2), false);
    expect(east.x).toBeCloseTo(1);
    expect(east.z).toBeCloseTo(0);
    expect(yawOfFacing('n')).toBeCloseTo(0);
    expect(yawOfFacing('w')).toBeCloseTo(Math.PI / 2);
  });

  it("walks at the server's pace", () => {
    expect(speedsFor(1.5)).toEqual({ walkSpeed: 4.5, runSpeed: 6.75 });
  });
});
