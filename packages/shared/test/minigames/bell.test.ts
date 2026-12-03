// BUILDER-OWNED (docs/minigames/README.md): the `bell` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import { bellRead, bellTopNear, check, generate, solve, type BellPull } from '../../src/rules/minigames/bell';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.bell;
const deal = (difficulty = 2, seed = 3) => generate(difficulty, mulberry32(seed), b).solution;
const whole = (s: ReturnType<typeof deal>, n = s.strokes): BellPull[] =>
  s.tops.slice(0, n).map((t) => ({ t, len: 1 }));

describe('the bell kind: the board', () => {
  it('asks one stroke more per two levels and narrows the moment as it gets harder', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).strokes)).toEqual([
      b.pulls,
      b.pulls,
      b.pulls + 1,
      b.pulls + 1,
      b.pulls + 2,
    ]);
    expect(deal(1).bandS).toBeCloseTo(b.bandFrac * b.periodS);
    expect(deal(5).bandS).toBeLessThan(deal(1).bandS);
    expect(deal(5).bandS).toBeGreaterThan(0.2);
  });

  it('swings evenly at level 1 and unevenly above it, always inside the time, with tops to spare', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 20; seed++) {
        const s = deal(d, seed);
        const gaps = s.tops.slice(1).map((t, i) => t - s.tops[i]!);
        expect(s.tops.length).toBeGreaterThanOrEqual(s.strokes + s.maxWeak + 4);
        expect(s.tops.at(-1)!).toBeLessThan(s.timeLimitS);
        expect(s.tops[0]!).toBeGreaterThanOrEqual(b.periodS * 0.75);
        // No two moments ever touch, so a grab belongs to one swing.
        expect(Math.min(...gaps)).toBeGreaterThan(s.bandS * 2);
        const uneven = Math.max(...gaps) - Math.min(...gaps);
        if (d === 1) expect(uneven).toBeLessThan(0.005);
        else expect(uneven).toBeGreaterThan(0.01);
      }
  });

  it('draws only from its rng', () => {
    expect(generate(3, mulberry32(9), b)).toEqual(generate(3, mulberry32(9), b));
    expect(deal(3, 9).tops).not.toEqual(deal(3, 10).tops);
  });

  it('finds the top nearest a moment', () => {
    expect(bellTopNear([2, 4, 6], 0)).toBe(0);
    expect(bellTopNear([2, 4, 6], 3.2)).toBe(1);
    expect(bellTopNear([2, 4, 6], 99)).toBe(2);
    expect(bellTopNear([], 1)).toBe(-1);
  });
});

describe('the bell kind: the replay', () => {
  it('rings the hour with whole pulls on the swing, and with pulls anywhere inside the moment', () => {
    const s = deal();
    expect(bellRead(s, whole(s))).toEqual({ outcome: 'rung', strokes: s.strokes, weak: 0 });
    const edge = s.bandS / 2 - 0.002;
    const early = s.tops.slice(0, s.strokes).map((t) => ({ t: t - edge, len: 0.5 }));
    const late = s.tops.slice(0, s.strokes).map((t) => ({ t: t + edge, len: 0.5 }));
    expect(check(s, { pulls: early })).toBe(true);
    expect(check(s, { pulls: late })).toBe(true);
    expect(check(s, solve(s))).toBe(true);
  });

  it('counts a short pull on the swing as a weak stroke and forgives maxWeak of them', () => {
    const s = deal();
    const pulls = whole(s);
    pulls[2] = { t: pulls[2]!.t, len: s.weakBelow - 0.01 };
    expect(bellRead(s, pulls)).toEqual({ outcome: 'rung', strokes: s.strokes, weak: 1 });
    pulls[4] = { t: pulls[4]!.t, len: 0 };
    expect(bellRead(s, pulls.slice(0, 5))).toMatchObject({ outcome: 'spoiled', weak: 2 });
    // The record ends where the ring is spoiled.
    expect(bellRead(s, pulls).outcome).toBe('invalid');
  });

  it('gives no stroke to a grab off the swing, and counts it weak', () => {
    const s = deal();
    const off = { t: (s.tops[0]! + s.tops[1]!) / 2, len: 1 };
    const pulls = [s.tops[0]!, s.tops[1]!].map((t) => ({ t, len: 1 }));
    expect(bellRead(s, [pulls[0]!, off, pulls[1]!])).toEqual({ outcome: 'short', strokes: 2, weak: 1 });
    // A swing may be let go by: a late hour is still rung.
    const skipping = [...whole(s, s.strokes - 1), { t: s.tops[s.strokes + 2]!, len: 1 }];
    expect(check(s, { pulls: skipping })).toBe(true);
  });

  it('rings a swing once: a second grab in the same moment is off the swing', () => {
    const s = deal();
    const t = s.tops[0]!;
    expect(
      bellRead(s, [
        { t: t - 0.05, len: 1 },
        { t: t + 0.05, len: 1 },
      ]),
    ).toEqual({ outcome: 'short', strokes: 1, weak: 1 });
  });

  it('refuses a record that is short, out of order, late, of another board or not a record', () => {
    const s = deal();
    expect(check(s, { pulls: whole(s, s.strokes - 1) })).toBe(false);
    expect(check(s, { pulls: [...whole(s)].reverse() })).toBe(false);
    expect(check(s, { pulls: [...whole(s), { t: s.tops[s.strokes]!, len: 1 }] })).toBe(false);
    expect(check(s, { pulls: whole(s).map((p) => ({ ...p, len: 1.5 })) })).toBe(false);
    expect(check(s, { pulls: whole(s).map((p) => ({ ...p, t: p.t + s.timeLimitS })) })).toBe(false);
    expect(check(s, solve(deal(2, 4)))).toBe(false);
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { pulls: [] },
      { pulls: 'x' },
      { pulls: [null] },
      { pulls: [7] },
      { pulls: [{ t: 'now', len: 1 }] },
      { pulls: [{ t: NaN, len: 1 }] },
      { pulls: [{ t: 1 }] },
      { pulls: Array.from({ length: 5000 }, (_, i) => ({ t: i, len: 1 })) },
      { marks: [0] },
    ])
      expect(check(s, junk), JSON.stringify(junk)).toBe(false);
  });

  it('solves every difficulty and seed', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 30; seed++) {
        const s = deal(d, seed);
        expect(check(s, JSON.parse(JSON.stringify(solve(s)))), `d${d} s${seed}`).toBe(true);
      }
  });
});
