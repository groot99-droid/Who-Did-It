import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_forage';
import type { ForagePublic } from '../../src/practice/rules/forage';
import { deal, drive, type Data } from './drive';

/** Walks the marker to the next true plant not yet picked, and picks it. */
const pickTrue = (d: Data) => {
  const plants = String(d.plants);
  const picked = String(d.picked);
  const next = [...plants].findIndex((x, i) => x === '1' && picked[i] === '0');
  const c = Number(d.cursor);
  if (next === c) return { tap: ['a' as const] };
  return { tap: [next > c ? ('right' as const) : ('left' as const)] };
};

describe('forage', () => {
  for (const id of ['herb', 'mushroom', 'berries', 'resin'])
    it(`picking the true ${id} wins at every level, and the rule agrees`, () => {
      for (let level = 1; level <= 5; level++) {
        const { game, board, view } = deal(id, mod, level, 700 + level);
        drive(view, pickTrue);
        expect(view.hud().data).toMatchObject({ spoiled: 0 });
        expect(game.judge(board.solution, view.record())).toBe(true);
      }
    });

  it('a look-alike spoils one gathered; too few left loses', () => {
    const { game, board, view, pub } = deal('herb', mod, 5, 3);
    const p = pub as unknown as ForagePublic;
    expect(p.plants.length).toBeGreaterThanOrEqual(6);
    expect(p.plants.length).toBeLessThanOrEqual(9);
    expect(p.plants.filter((x) => x === 0).length).toBeGreaterThan(1);
    // Pick every plant from the first on.
    drive(view, (d) => (String(d.picked)[Number(d.cursor)] === '0' ? { tap: ['a'] } : { tap: ['right'] }));
    expect(Number(view.hud().data.spoiled)).toBeGreaterThan(0);
    const won = game.judge(board.solution, view.record());
    expect(won).toBe(view.hud().data.gathered === p.need);
    expect(game.judge(board.solution, { events: [] })).toBe(false);
  });

  it('the patch asks the yield, and the tell fades with the level', () => {
    const pub = (id: string, level: number) => deal(id, mod, level, 1).pub as unknown as ForagePublic;
    expect(pub('herb', 1).need).toBe(2);
    expect(pub('mushroom', 1).need).toBe(1);
    expect(pub('herb', 5).tell).toBeLessThan(pub('herb', 1).tell);
  });
});
