import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_sharpen';
import type { SharpenPublic } from '../../src/practice/rules/sharpen';
import { deal, drive, type Data } from './drive';

const steady = (d: Data) => {
  const a = Number(d.angle);
  const b = Number(d.band) * 0.3;
  return { hold: a > b ? ['left' as const] : a < -b ? ['right' as const] : [] };
};

describe('sharpen', () => {
  it('holding the needle in the band gives the edge at every level, and the rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { game, board, view } = deal('sharpenTools', mod, level, 600 + level);
      drive(view, steady);
      expect(view.over()).toBe(true);
      expect(game.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('leaning the wrong way the whole time runs out the wheel', () => {
    const { game, board, view } = deal('sharpenTools', mod, 1, 2);
    drive(view, () => ({ hold: ['right'] }));
    expect(view.over()).toBe(true);
    expect(game.judge(board.solution, view.record())).toBe(false);
  });

  it('the time asked is the hold; the band narrows with the level', () => {
    const pub = (level: number) => deal('sharpenTools', mod, level, 1).pub as unknown as SharpenPublic;
    expect(pub(1).needS).toBe(6);
    expect(pub(5).band).toBeLessThan(pub(1).band);
  });
});
