import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_break';
import type { BreakPublic } from '../../src/practice/rules/break';
import type { Action } from '../../src/stations/actions';
import { deal, drive, type Data } from './drive';

/** Keeps the ring on the crack with the arrows, and swings when it sits on it. */
const aim = (d: Data) => {
  const dx = Number(d.cx) - Number(d.rx);
  const dy = Number(d.cy) - Number(d.ry);
  const hold: Action[] = [];
  if (dx > 0.02) hold.push('right');
  if (dx < -0.02) hold.push('left');
  if (dy > 0.02) hold.push('up');
  if (dy < -0.02) hold.push('down');
  const on = Math.hypot(dx, dy) < Number(d.radius) * 0.4;
  return { hold, tap: on && !d.swinging ? (['a'] as Action[]) : [] };
};

describe('break', () => {
  it('a record that follows the crack wins at every level, and the rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { game, board, view } = deal('breakBoulder', mod, level, 200 + level);
      drive(view, aim);
      expect(view.over()).toBe(true);
      expect(game.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('swinging where the ring rests misses, and the fifth miss loses', () => {
    const { game, board, view } = deal('breakOre', mod, 3, 9);
    drive(view, (d) => ({ tap: d.swinging ? [] : ['a'] }));
    expect(view.over()).toBe(true);
    expect(view.hud().data).toMatchObject({ misses: 5 });
    expect(game.judge(board.solution, view.record())).toBe(false);
  });

  it('the hits follow the hold; bare hands on rubble ask twice the hits in a smaller ring', () => {
    const pub = (id: string, stem?: string) => deal(id, mod, 2, 1, stem).pub as unknown as BreakPublic;
    expect(pub('breakBoulder').hits).toBe(3);
    expect(pub('breakRock').hits).toBe(2);
    const bare = pub('breakRock', 'rubble');
    expect(bare.bare).toBe(true);
    expect(bare.hits).toBe(2 * Math.ceil(12 * 0.5));
    expect(bare.radius).toBeLessThan(pub('breakRock').radius);
    const { game, board, view } = deal('breakRock', mod, 1, 5, 'rubble');
    drive(view, aim);
    expect(game.judge(board.solution, view.record())).toBe(true);
  });
});
