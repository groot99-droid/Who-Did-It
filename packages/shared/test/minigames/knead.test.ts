// BUILDER-OWNED (docs/minigames/README.md): the `knead` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  foldBack,
  generate,
  kneadOutcome,
  solve,
  type KneadStroke,
} from '../../src/rules/minigames/knead';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.knead;
const deal = (d = 1, seed = 3) => generate(d, mulberry32(seed), b).solution;

describe('the knead kind', () => {
  it('deals a stroke more per two levels, a narrower window per level, and never the same side twice running', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).folds)).toEqual([6, 6, 7, 7, 8]);
    const lens = [1, 2, 3, 4, 5].map((d) => deal(d).readyLenS);
    expect(lens[0]).toBeCloseTo(b.pushMaxS - b.pushMinS);
    for (let i = 1; i < lens.length; i++) expect(lens[i]!).toBeLessThan(lens[i - 1]!);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 30; seed++) {
        const s = deal(d, seed);
        expect(s.sides).toHaveLength(s.folds);
        expect(s.readyS).toHaveLength(s.folds);
        s.sides.forEach((side, i) => {
          expect([0, 1, 2, 3]).toContain(side);
          if (i > 0) expect(side).not.toBe(s.sides[i - 1]);
        });
        for (const opens of s.readyS) {
          expect(opens).toBeGreaterThanOrEqual(b.pushMinS - 1e-9);
          expect(opens + s.readyLenS).toBeLessThanOrEqual(b.pushMaxS + 1e-9);
        }
      }
    // Boards differ by seed.
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    expect(check(s, solve(s))).toBe(true);
    expect(kneadOutcome(s, solve(s))).toBe('kneaded');
    expect(check(deal(2, 4), solve(s))).toBe(false);
    for (const junk of [null, {}, { strokes: [] }, { strokes: 'x' }, { strokes: [null] }, { strokes: [{}] }])
      expect(check(s, junk)).toBe(false);
    expect(check(s, { strokes: [{ t: 1, pushS: 0.6, fold: 9 }] })).toBe(false);
    expect(check(s, { strokes: [{ t: Number.NaN, pushS: 0.6, fold: 0 }] })).toBe(false);
  });

  it('counts a rushed push as a tear and spoils the dough past maxTears', () => {
    const s = deal(1);
    const good = solve(s).strokes;
    const rush = (t: number): KneadStroke => ({ t, pushS: b.tearBelowS - 0.05, fold: -1 });
    const shifted = (by: number) => good.map((k) => ({ ...k, t: k.t + by }));
    // Two tears are borne.
    expect(check(s, { strokes: [rush(0.3), rush(0.6), ...shifted(1)] })).toBe(true);
    // A third spoils it, and nothing may follow.
    const torn = [rush(0.3), rush(0.6), rush(0.9)];
    expect(kneadOutcome(s, { strokes: torn })).toBe('torn');
    expect(kneadOutcome(s, { strokes: [...torn, ...shifted(1)] })).toBe('invalid');
  });

  it('gives nothing for a push outside its window or a fold the wrong way, and loses nothing either', () => {
    const s = deal(3);
    const good = solve(s).strokes;
    const first = good[0]!;
    const side = s.sides[0]!;
    const short = { t: 0.35, pushS: b.tearBelowS + 0.01, fold: -1 };
    const slack = { t: 2.4, pushS: s.readyS[0]! + s.readyLenS + 0.2, fold: foldBack(side) };
    const misfold = { t: 3.6, pushS: first.pushS, fold: side };
    const rest = good.map((k) => ({ ...k, t: k.t + 4 }));
    expect(check(s, { strokes: [short, slack, misfold, ...rest] })).toBe(true);
    expect(kneadOutcome(s, { strokes: [short, slack, misfold, ...rest.slice(1)] })).toBe('incomplete');
    expect(kneadOutcome(s, { strokes: good.slice(0, -1) })).toBe('incomplete');
  });

  it('refuses pushes that overlap, run past the clock or follow the last fold', () => {
    const s = deal(1);
    const good = solve(s).strokes;
    // The second push would have begun before the first was let go.
    const overlap = good.map((k, i) => (i === 1 ? { ...k, t: good[0]!.t + 0.1 } : k));
    expect(kneadOutcome(s, { strokes: overlap })).toBe('invalid');
    expect(kneadOutcome(s, { strokes: good.map((k) => ({ ...k, t: k.t + b.timeLimitS })) })).toBe('invalid');
    const after = { t: good.at(-1)!.t + 2, pushS: 0.5, fold: -1 };
    expect(kneadOutcome(s, { strokes: [...good, after] })).toBe('invalid');
    expect(kneadOutcome(s, { strokes: [{ t: 1, pushS: 0, fold: -1 }] })).toBe('invalid');
    expect(kneadOutcome(s, { strokes: Array.from({ length: 401 }, () => good[0]!) })).toBe('invalid');
  });
});
