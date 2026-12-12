import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_dig';
import type { DigPublic } from '../../src/practice/rules/dig';
import { deal, drive, type Data } from './drive';

const dig = (d: Data) =>
  d.holding && Number(d.depth) >= (Number(d.lo) + Number(d.hi)) / 2 ? {} : { hold: ['a' as const] };

describe('dig', () => {
  it('letting go in the ore band wins at every level, and the rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { game, board, view } = deal('tinOre', mod, level, 400 + level);
      drive(view, dig);
      expect(view.hud().data).toMatchObject({ breaks: 0 });
      expect(game.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('digging past the band breaks the vein, twice loses; letting go short keeps the hole', () => {
    const { game, board, view } = deal('tinOre', mod, 1, 3);
    view.input('a', true);
    view.update(0.3);
    view.input('a', false);
    expect(view.hud().data).toMatchObject({ last: 'short', got: 0 });
    expect(Number(view.hud().data.depth)).toBeGreaterThan(0);
    // Lean on and on: after each slip, let go for a frame and lean again.
    let k = 0;
    drive(view, (d) => (d.holding || k++ % 2 === 0 ? { hold: ['a'] } : {}));
    expect(view.hud().data).toMatchObject({ breaks: 2, got: 0 });
    expect(game.judge(board.solution, view.record())).toBe(false);
  });

  it('the holes follow the hold, with a spade', () => {
    const { pub, spec } = deal('tinOre', mod, 1, 1);
    expect(spec).toMatchObject({ kind: 'dig', holdS: 4, variant: 'spade' });
    expect((pub as unknown as DigPublic).holes).toBe(2);
  });
});
