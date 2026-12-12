import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_chop';
import type { ChopPublic } from '../../src/practice/rules/chop';
import { deal, drive, type Data } from './drive';

/** Picks the glowing side, raises the axe and lets go in the middle of the band. */
const clean = (d: Data) => {
  if (d.swinging) return Number(d.meter) >= 1 - Number(d.band) / 2 ? {} : { hold: ['a' as const] };
  if (d.side !== d.notch) return { tap: [d.notch === -1 ? ('left' as const) : ('right' as const)] };
  return { hold: ['a' as const] };
};

describe('chop', () => {
  it('a clean record wins at every level, and the rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { game, board, view } = deal('chopLumber', mod, level, 100 + level);
      drive(view, clean);
      expect(view.over()).toBe(true);
      expect(view.hud().data).toMatchObject({ glances: 0 });
      expect(game.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('a wrong side or an early release glances, and the third sticks the axe', () => {
    const { game, board, view } = deal('chopLumber', mod, 1, 4);
    drive(view, (d) => (d.swinging ? {} : { hold: ['a'] }));
    expect(view.over()).toBe(true);
    expect(view.hud().data).toMatchObject({ cut: 0, glances: 3, last: 'early' });
    expect(game.judge(board.solution, view.record())).toBe(false);
    expect(game.judge(board.solution, { events: [] })).toBe(false);
    expect(game.judge(board.solution, { events: [[0, 9, 1]] })).toBe(false);
  });

  it('the cuts follow the hold, and a better axe widens the band', () => {
    const cuts = (id: string) => (deal(id, mod, 1, 1).pub as unknown as ChopPublic).cuts;
    expect(cuts('grubStump')).toBe(3);
    expect(cuts('chopLumber')).toBe(4);
    expect(cuts('fellThickLog')).toBe(5);
    const band = (id: string, level: number) => (deal(id, mod, level, 1).pub as unknown as ChopPublic).band;
    expect(band('fellThickLog', 3)).toBeGreaterThan(band('chopLumber', 3));
    expect(band('chopLumber', 5)).toBeLessThan(band('chopLumber', 1));
  });
});
