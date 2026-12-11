// BUILDER-OWNED (docs/minigames/README.md): the `bell` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import { bellJudge, bellRead, bellTopNear, check, generate, solve } from '../../src/rules/minigames/bell';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.bell;
const deal = (difficulty = 2, seed = 3) => generate(difficulty, mulberry32(seed), b).solution;
const onTops = (s: ReturnType<typeof deal>, n = s.strokes): number[] => s.tops.slice(0, n);

describe('the bell kind: the board', () => {
  it('asks one stroke more a level and narrows the moment as it gets harder', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).strokes)).toEqual([0, 1, 2, 3, 4].map((n) => b.pulls + n));
    expect(deal(1).bandS).toBeCloseTo(b.bandFrac * b.periodS, 2);
    expect(deal(5).bandS).toBeLessThan(deal(1).bandS);
    expect(deal(5).bandS).toBeCloseTo(deal(1).bandS / (1 + 4 * b.narrowPerLevel), 2);
    expect(deal(5).bandS).toBeGreaterThan(0.3);
    for (let d = 1; d <= 5; d++) expect(deal(d).perfectS).toBeCloseTo(deal(d).bandS * b.perfectFrac, 2);
  });

  it('swings evenly at level 1 and unevenly above it, always inside the time, with tops to spare', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 20; seed++) {
        const s = deal(d, seed);
        const gaps = s.tops.slice(1).map((t, i) => t - s.tops[i]!);
        expect(s.tops.length).toBeGreaterThanOrEqual(s.strokes + s.maxWeak + 4);
        expect(s.tops.at(-1)!).toBeLessThan(s.timeLimitS);
        // A whole swing is watched before the first moment comes.
        expect(s.tops[0]!).toBeGreaterThanOrEqual(b.periodS);
        // No two moments ever touch, so a pull belongs to one swing.
        expect(Math.min(...gaps)).toBeGreaterThan(s.bandS * 1.5);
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

describe('the bell kind: one pull', () => {
  const s = deal();
  const t0 = s.tops[0]!;
  it('is Perfect in the middle of the moment and Good at its edge', () => {
    expect(bellJudge(s, -1, t0)).toEqual({ verdict: 'perfect', top: 0 });
    expect(bellJudge(s, -1, t0 + s.perfectS / 2 - 0.001).verdict).toBe('perfect');
    expect(bellJudge(s, -1, t0 + s.perfectS / 2 + 0.01).verdict).toBe('good');
    expect(bellJudge(s, -1, t0 - s.bandS / 2 + 0.001).verdict).toBe('good');
    expect(bellJudge(s, -1, t0 + s.bandS / 2 - 0.001).verdict).toBe('good');
  });
  it('is Early before the moment and Late after it', () => {
    expect(bellJudge(s, -1, t0 - s.bandS / 2 - 0.01).verdict).toBe('early');
    expect(bellJudge(s, -1, t0 + s.bandS / 2 + 0.01).verdict).toBe('late');
    expect(bellJudge(s, -1, 0).verdict).toBe('early');
  });
  it('is Again when the end was rung already', () => {
    expect(bellJudge(s, 0, t0 + 0.05).verdict).toBe('again');
    expect(bellJudge(s, 0, s.tops[1]!).verdict).toBe('perfect');
  });
});

describe('the bell kind: the replay', () => {
  it('rings the hour with pulls on the tops, and with pulls anywhere inside the moment', () => {
    const s = deal();
    expect(bellRead(s, onTops(s))).toMatchObject({
      outcome: 'rung',
      strokes: s.strokes,
      perfect: s.strokes,
      weak: 0,
    });
    const edge = s.bandS / 2 - 0.002;
    const early = onTops(s).map((t) => t - edge);
    const late = onTops(s).map((t) => t + edge);
    expect(bellRead(s, early)).toMatchObject({ outcome: 'rung', perfect: 0 });
    expect(check(s, { pulls: early })).toBe(true);
    expect(check(s, { pulls: late })).toBe(true);
    expect(check(s, solve(s))).toBe(true);
  });

  it('counts a pull off the swing as weak, forgives maxWeak of them, and spoils the ring on the next', () => {
    const s = deal();
    const between = (s.tops[0]! + s.tops[1]!) / 2;
    const pulls = [between, ...s.tops.slice(1, s.strokes + 1)];
    const r = bellRead(s, pulls);
    expect(r).toMatchObject({ outcome: 'rung', weak: 1, strokes: s.strokes });
    expect(r.verdicts[0]).toMatch(/early|late/);
    // maxWeak is forgiven; one more spoils the board, and the record ends there.
    const weakAt = (i: number) => (s.tops[i]! + s.tops[i + 1]!) / 2;
    const spoiled = [weakAt(0), weakAt(1), weakAt(2)];
    expect(bellRead(s, spoiled.slice(0, s.maxWeak))).toMatchObject({ outcome: 'short', weak: s.maxWeak });
    expect(bellRead(s, spoiled)).toMatchObject({ outcome: 'spoiled', weak: s.maxWeak + 1 });
    expect(bellRead(s, [...spoiled, s.tops[3]!]).outcome).toBe('invalid');
    expect(check(s, { pulls: [...spoiled, ...onTops(s).slice(3)] })).toBe(false);
  });

  it('lets a swing go by: a late hour is still rung', () => {
    const s = deal();
    const skipping = [...onTops(s, s.strokes - 1), s.tops[s.strokes + 2]!];
    expect(check(s, { pulls: skipping })).toBe(true);
  });

  it('rings an end once: a second pull in the same moment is Again, and weak', () => {
    const s = deal();
    const t = s.tops[0]!;
    expect(bellRead(s, [t - 0.05, t + 0.05])).toMatchObject({
      outcome: 'short',
      strokes: 1,
      weak: 1,
      verdicts: ['perfect', 'again'],
    });
  });

  it('refuses a record that is short, out of order, late, of another board or not a record', () => {
    const s = deal();
    expect(check(s, { pulls: onTops(s, s.strokes - 1) })).toBe(false);
    expect(check(s, { pulls: [...onTops(s)].reverse() })).toBe(false);
    expect(check(s, { pulls: [...onTops(s), s.tops[s.strokes]!] })).toBe(false);
    expect(check(s, { pulls: onTops(s).map((t) => t + s.timeLimitS) })).toBe(false);
    expect(check(s, { pulls: [-1, ...onTops(s)] })).toBe(false);
    // The rhythm of another board: half a swing out of step.
    expect(check(s, { pulls: onTops(s).map((t) => t + s.periodS / 2) })).toBe(false);
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { pulls: [] },
      { pulls: 'x' },
      { pulls: [null] },
      { pulls: [7, 'x'] },
      { pulls: [{ t: 1, len: 1 }] },
      { pulls: [NaN] },
      { pulls: [Infinity] },
      { pulls: Array.from({ length: 5000 }, (_, i) => i) },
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
