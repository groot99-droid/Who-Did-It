// BUILDER-OWNED (docs/minigames/README.md): the `darts` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  dartsScoreAt,
  dartsScores,
  dartsSwayAt,
  generate,
  solve,
  type DartsThrow,
} from '../../src/rules/minigames/darts';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.darts;
const deal = (difficulty = 1, seed = 3) => generate(difficulty, mulberry32(seed), b);

/** A throw at `t` held so that the dart lands at (`x`, `y`) on the board. */
function landing(
  s: ReturnType<typeof deal>['solution'],
  i: number,
  t: number,
  x: number,
  y: number,
): DartsThrow {
  const off = dartsSwayAt(s.sways[i]!, t);
  return { t, x: x - off.x, y: y - off.y };
}

describe('the darts kind', () => {
  it('deals one sway and one rest place per dart, with the numbers of the bases', () => {
    const { public: p } = deal();
    expect(p.throws).toBe(b.throws);
    expect(p.sways).toHaveLength(b.throws);
    expect([p.targetScore, p.timeLimitS, p.bullFrac, p.ringFrac]).toEqual([
      b.targetScore,
      b.timeLimitS,
      b.bullFrac,
      b.ringFrac,
    ]);
    for (const s of p.sways) {
      expect(Math.hypot(s.rest.x, s.rest.y)).toBeLessThanOrEqual(p.reach);
      expect(s.x.length).toBe(s.y.length);
    }
    // A different seed is a different sway.
    expect(deal(1, 4).public.sways).not.toEqual(p.sways);
  });

  it('keeps the solution apart from what is sent', () => {
    const board = deal();
    board.public.sways[0]!.x[0]!.amp = 99;
    expect(board.solution.sways[0]!.x[0]!.amp).not.toBe(99);
  });

  it('sways wider and quicker, and with a tremor, as the difficulty rises', () => {
    const reach = (d: number) => {
      const w = deal(d).public.sways[0]!;
      return {
        amp: Math.max(w.x[0]!.amp, w.y[0]!.amp),
        waves: w.x.length,
        period: Math.max(w.x[0]!.periodS, w.y[0]!.periodS),
      };
    };
    expect(reach(1).waves).toBe(1);
    for (let d = 2; d <= 5; d++) {
      expect(reach(d).amp).toBeGreaterThan(reach(d - 1).amp);
      expect(reach(d).waves).toBe(2);
    }
    // The sway never carries a held aim further than the reach allows the hand to answer.
    for (let d = 1; d <= 5; d++)
      for (const s of deal(d).public.sways)
        for (let t = 0; t < 30; t += 0.05) {
          const off = dartsSwayAt(s, t);
          expect(Math.abs(off.x)).toBeLessThan(deal(d).public.reach);
          expect(Math.abs(off.y)).toBeLessThan(deal(d).public.reach);
        }
  });

  it('scores the bull, the ring, the board and nothing off it', () => {
    const { solution: s } = deal();
    expect(dartsScoreAt(s, 0, 0)).toBe(b.bullScore);
    expect(dartsScoreAt(s, b.bullFrac + 0.01, 0)).toBe(b.ringScore);
    expect(dartsScoreAt(s, 0, -(b.ringFrac + 0.01))).toBe(b.boardScore);
    expect(dartsScoreAt(s, 0.8, 0.8)).toBe(0);
  });

  it('replays where each dart landed: the held aim plus the sway at that moment', () => {
    const { solution: s } = deal(3);
    const throws = [landing(s, 0, 1, 0, 0), landing(s, 1, 2.5, 0.2, 0), landing(s, 2, 4, 0.5, 0.5)];
    expect(dartsScores(s, { throws })).toEqual([b.bullScore, b.ringScore, b.boardScore]);
    expect(check(s, { throws })).toBe(true);
    // The same aim a moment later lands somewhere else.
    const late = throws.map((th) => ({ ...th, t: th.t + 0.4 }));
    expect(dartsScores(s, { throws: late })).not.toEqual([b.bullScore, b.ringScore, b.boardScore]);
  });

  it('accepts the solved record, which stops when the score is made', () => {
    for (let d = 1; d <= 5; d++) {
      const { solution: s } = deal(d, d + 10);
      const a = solve(s);
      expect(check(s, a)).toBe(true);
      expect(a.throws.length).toBeLessThanOrEqual(s.throws);
      expect(check(s, { throws: a.throws.slice(0, 1) })).toBe(false);
    }
  });

  it('refuses a record short of the score, and a bare done', () => {
    const { solution: s } = deal();
    const boards = [0, 1, 2].map((i) => landing(s, i, 1 + i, 0.6, 0));
    expect(dartsScores(s, { throws: boards })).toEqual([b.boardScore, b.boardScore, b.boardScore]);
    expect(check(s, { throws: boards })).toBe(false);
    // Held in the far corner, a dart flies off the board whatever the sway.
    const wide = [0, 1, 2].map((i) => ({ t: 1 + i, x: s.reach, y: s.reach }));
    expect(dartsScores(s, { throws: wide })).toEqual([0, 0, 0]);
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { throws: [] },
      { throws: 'x' },
      { throws: [null] },
    ])
      expect(check(s, junk)).toBe(false);
  });

  it('refuses a record that is not a play of this board', () => {
    const { solution: s } = deal();
    const bull = (i: number, t: number) => landing(s, i, t, 0, 0);
    // More darts than the board has.
    expect(dartsScores(s, { throws: [1, 2, 3, 4].map((t, i) => bull(Math.min(i, 2), t)) })).toBeNull();
    // A throw before the arm is back, two at once, and one going back in time.
    expect(dartsScores(s, { throws: [bull(0, s.gapS / 2)] })).toBeNull();
    expect(dartsScores(s, { throws: [bull(0, 1), bull(1, 1.1)] })).toBeNull();
    expect(dartsScores(s, { throws: [bull(0, 2), bull(1, 1)] })).toBeNull();
    // After the time, out of reach, not numbers.
    expect(dartsScores(s, { throws: [bull(0, s.timeLimitS + 0.1)] })).toBeNull();
    expect(dartsScores(s, { throws: [{ t: 1, x: s.reach + 0.1, y: 0 }] })).toBeNull();
    expect(dartsScores(s, { throws: [{ t: 1, x: Number.NaN, y: 0 }] })).toBeNull();
    expect(dartsScores(s, { throws: [{ t: '1', x: 0, y: 0 }] })).toBeNull();
    expect(dartsScores(s, { throws: Array.from({ length: 5000 }, () => bull(0, 1)) })).toBeNull();
    // Another board's solved record misses this one.
    const other = deal(1, 99).solution;
    expect(check(s, solve(other))).toBe(false);
  });
});
