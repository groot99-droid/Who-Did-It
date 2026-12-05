import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_pry';
import type { PryPublic } from '../../src/practice/rules/pry';
import { deal, drive, type Data } from './drive';

const lean = (aimAt: number) => (d: Data) =>
  d.holding && Number(d.gauge) >= Number(d.lo) + (Number(d.hi) - Number(d.lo)) * aimAt
    ? {}
    : { hold: ['a' as const] };

describe('pry', () => {
  it('letting go in the give band draws every nail at every level, and the rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { game, board, view, pub } = deal('pryCrate', mod, level, 300 + level);
      drive(view, lean(0.5));
      expect(view.hud().data).toMatchObject({ nail: (pub as unknown as PryPublic).nails, slips: 0 });
      expect(game.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('leaning past the band slips, and the third slip splits the crate', () => {
    const { game, board, view } = deal('pryCrate', mod, 1, 2);
    // Lean on and on: after each slip, let go for a frame and lean again.
    let k = 0;
    drive(view, (d) => (d.holding || k++ % 2 === 0 ? { hold: ['a'] } : {}));
    expect(view.hud().data).toMatchObject({ nail: 0, slips: 3, last: 'slipped' });
    expect(game.judge(board.solution, view.record())).toBe(false);
  });

  it('the nails follow the hold and the level', () => {
    const nails = (level: number) => (deal('pryCrate', mod, level, 1).pub as unknown as PryPublic).nails;
    expect([1, 2, 3, 4, 5].map(nails)).toEqual([2, 2, 3, 3, 4]);
  });
});
