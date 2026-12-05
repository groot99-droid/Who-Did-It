import { describe, expect, it } from 'vitest';
import * as mod from '../../src/practice/v_saw';
import type { SawPublic } from '../../src/practice/rules/saw';
import { deal, drive, type Data } from './drive';

/** Starts with Left, then each stroke on the other side when a stroke's time has passed. */
const tempo = (d: Data) => {
  if (Number(d.lastSide) === 0) return { tap: ['left' as const] };
  if (Number(d.sinceS) >= Number(d.strokeS))
    return { tap: [Number(d.lastSide) < 0 ? ('right' as const) : ('left' as const)] };
  return {};
};

describe('saw', () => {
  it('strokes in tempo saw through at every level, with either saw, and the rule agrees', () => {
    for (const id of ['sawLogs', 'sawLogsByHand'])
      for (let level = 1; level <= 5; level++) {
        const { game, board, view } = deal(id, mod, level, 500 + level);
        drive(view, tempo);
        expect(view.hud().data).toMatchObject({ jams: 0 });
        expect(game.judge(board.solution, view.record())).toBe(true);
      }
  });

  it('the same side twice or a rushed stroke binds the blade, and the fourth bind loses', () => {
    const { game, board, view } = deal('sawLogs', mod, 1, 1);
    drive(view, () => ({ tap: ['left'] }));
    expect(view.hud().data).toMatchObject({ jams: 4, cut: 0 });
    expect(game.judge(board.solution, view.record())).toBe(false);
  });

  it('the hand saw is twice as long and narrower', () => {
    const head = deal('sawLogs', mod, 1, 1).pub as unknown as SawPublic;
    const hand = deal('sawLogsByHand', mod, 1, 1).pub as unknown as SawPublic;
    expect(hand.strokes).toBe(head.strokes * 2);
    expect(hand.band).toBeLessThan(head.band);
    expect(hand.hand).toBe(true);
  });
});
