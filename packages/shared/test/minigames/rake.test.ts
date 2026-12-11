// BUILDER-OWNED (docs/minigames/README.md): the `rake` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  bedFlat,
  check,
  evenColumns,
  generate,
  levelPlan,
  rakeOutcome,
  rakeStroke,
  solve,
  spotAt,
  strokeAllowed,
  type RakePublic,
} from '../../src/rules/minigames/rake';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.rake;
const deal = (d = 1, seed = 3): RakePublic => generate(d, mulberry32(seed), b).solution;

describe('the rake kind', () => {
  it('deals an uneven bed: a column more per two levels, a tighter line, a smaller budget and narrower spots', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).heaps.length)).toEqual([5, 5, 6, 6, 7]);
    expect([1, 2, 3, 4, 5].map((d) => deal(d).timbers)).toEqual([3, 3, 4, 4, 5]);
    expect([1, 2, 3, 4, 5].map((d) => deal(d).tolerance)).toEqual([2, 1, 0, 0, 0]);
    expect([1, 2, 3, 4, 5].map((d) => deal(d).spares)).toEqual([2, 2, 1, 1, 0]);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 40; seed++) {
        const s = deal(d, seed);
        expect(bedFlat(s.heaps, s.level, s.tolerance)).toBe(false);
        expect(evenColumns(s.heaps, s.level, s.tolerance)).toBeLessThanOrEqual(s.heaps.length - 2);
        // Coal is only moved: the line is the mean.
        expect(s.heaps.reduce((a, x) => a + x, 0)).toBe(s.heaps.length * s.level);
        for (const h of s.heaps) expect(Number.isInteger(h) && h >= 0 && h <= s.depth).toBe(true);
        // The budget is the fewest strokes plus what the level leaves to spare.
        const plan = levelPlan(s.heaps, s.level, s.depth)!;
        expect(plan.length).toBeGreaterThanOrEqual(b.minStrokes + Math.floor((d - 1) / 2));
        expect(s.strokes).toBe(plan.length + Math.max(0, b.slack - (d - 1) * b.slackLessPerLevel));
        // The spots are apart, on the bed, and as wide as the level says.
        expect(s.spots).toHaveLength(s.timbers);
        s.spots.forEach((x, i) => {
          expect(x - s.spotHalf).toBeGreaterThan(0);
          expect(x + s.spotHalf).toBeLessThan(1);
          if (i > 0) expect(x - s.spots[i - 1]!).toBeGreaterThan(2 * s.spotHalf);
        });
      }
    expect(deal(1).spotHalf).toBeCloseTo(b.spotHalf);
    expect(deal(5).spotHalf).toBeLessThan(deal(1).spotHalf);
    expect(deal(5).strokes - levelPlan(deal(5).heaps, deal(5).level, deal(5).depth)!.length).toBeLessThan(
      deal(1).strokes - levelPlan(deal(1).heaps, deal(1).level, deal(1).depth)!.length,
    );
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
  });

  it('a stroke drags what stands above the head onto the next column and loses nothing', () => {
    const heaps = [2, 9, 5];
    expect(rakeStroke(heaps, 1, 2, 5)).toBe(4);
    expect(heaps).toEqual([2, 5, 9]);
    // A head above the column moves nothing, and a stroke that moves nothing cannot be made.
    expect(rakeStroke(heaps, 0, 1, 6)).toBe(0);
    expect(strokeAllowed(heaps, 10, 0, 1, 6)).toBe(false);
    expect(strokeAllowed(heaps, 10, 2, 1, 4)).toBe(true);
    // Not neighbours, off the bed, a head off the hearth, a part of a coal, or no room on the far side.
    expect(strokeAllowed(heaps, 10, 2, 0, 0)).toBe(false);
    expect(strokeAllowed(heaps, 10, -1, 0, 0)).toBe(false);
    expect(strokeAllowed(heaps, 10, 2, 1, -1)).toBe(false);
    expect(strokeAllowed(heaps, 10, 2, 1, 11)).toBe(false);
    expect(strokeAllowed(heaps, 10, 2, 1, 4.5)).toBe(false);
    expect(strokeAllowed(heaps, 10, 1, 2, 0)).toBe(false);
    expect(heaps.reduce((a, x) => a + x, 0)).toBe(16);
  });

  it('plans a level in one stroke for each boundary the coal has to cross, and no more', () => {
    // A peak of 3 over the line feeds a hollow of 1 and one of 2, on either side.
    const plan = levelPlan([2, 7, 3, 4, 4], 4, 10)!;
    expect(plan).toEqual([
      { from: 1, to: 0, leave: 5 },
      { from: 1, to: 2, leave: 4 },
    ]);
    const bed = [2, 7, 3, 4, 4];
    for (const k of plan) rakeStroke(bed, k.from, k.to, k.leave);
    expect(bed).toEqual([4, 4, 4, 4, 4]);
    // A pile carried over two columns: the first stroke feeds the second.
    expect(levelPlan([8, 4, 0], 4, 10)).toEqual([
      { from: 0, to: 1, leave: 4 },
      { from: 1, to: 2, leave: 4 },
    ]);
    expect(levelPlan([4, 4, 4], 4, 10)).toEqual([]);
    // A bed whose coal is not the line's mean cannot be levelled.
    expect(levelPlan([5, 5, 5], 4, 10)).toBeNull();
  });

  it('finds the spot a billet lies on, and each spot only once', () => {
    const s = deal(2);
    const taken = s.spots.map(() => false);
    expect(spotAt(s, s.spots[1]!, taken)).toBe(1);
    expect(spotAt(s, s.spots[1]! + s.spotHalf + 0.01, taken)).toBe(-1);
    taken[1] = true;
    expect(spotAt(s, s.spots[1]!, taken)).toBe(-1);
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    const a = solve(s);
    expect(check(s, a)).toBe(true);
    expect(a.sets).toHaveLength(s.timbers);
    expect(a.strokes.length).toBeLessThanOrEqual(s.strokes);
    expect(check(deal(2, 4), a)).toBe(false);
    for (const junk of [
      null,
      {},
      { strokes: [], sets: [] },
      { strokes: 'x', sets: [] },
      { strokes: [null], sets: [] },
      { strokes: [{ from: 'a', to: 1, leave: 0 }], sets: [] },
      { strokes: a.strokes },
      { strokes: a.strokes, sets: 'x' },
      { strokes: a.strokes, sets: [NaN, 1, 2] },
    ])
      expect(check(s, junk)).toBe(false);
    expect(rakeOutcome(s, { ...a, sets: [...a.sets, ...a.sets, ...a.sets] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: Array.from({ length: 5000 }, () => a.strokes[0]), sets: [] })).toBe(
      'over',
    );
  });

  it('wants the bed level before a billet is set, and no stroke after it is', () => {
    const s = deal(1);
    const a = solve(s);
    expect(rakeOutcome(s, { strokes: a.strokes, sets: [] })).toBe('incomplete');
    expect(rakeOutcome(s, { strokes: a.strokes.slice(0, 1), sets: [] })).toBe('incomplete');
    expect(rakeOutcome(s, { strokes: a.strokes.slice(0, 1), sets: a.sets })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: [], sets: a.sets })).toBe('invalid');
    // A stroke between columns that are not neighbours, off the bed, or one that moves nothing.
    const first = a.strokes[0]!;
    expect(rakeOutcome(s, { strokes: [{ ...first, to: first.from + 2 }], sets: [] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: [{ ...first, from: -1, to: 0 }], sets: [] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: [{ ...first, leave: s.depth }], sets: [] })).toBe('invalid');
    // The rake is put away once the bed is level: one more stroke is no part of the play.
    const heaps = [...s.heaps];
    for (const k of a.strokes) rakeStroke(heaps, k.from, k.to, k.leave);
    const more = heaps.flatMap((h, i) =>
      i + 1 < heaps.length && h > 0 ? [{ from: i, to: i + 1, leave: h - 1 }] : [],
    )[0]!;
    expect(rakeOutcome(s, { strokes: [...a.strokes, more], sets: a.sets })).toBe('invalid');
  });

  it('holds the strokes to the budget: one more than it allows is over', () => {
    for (const d of [1, 3, 5]) {
      const s = deal(d);
      const a = solve(s);
      const wasted = (n: number): RakeStrokes =>
        // Back and forth across the first boundary, as a hand that is lost does: it only has to be legal.
        Array.from({ length: n }, (_, i) =>
          i % 2 === 0 ? { from: 0, to: 1, leave: 0 } : { from: 1, to: 0, leave: 0 },
        );
      // The solved record leaves the budget's slack unspent; spending it all on a wandering stroke is over.
      expect(rakeOutcome(s, { strokes: [...wasted(s.strokes), ...a.strokes], sets: a.sets })).toBe('over');
      expect(a.strokes.length).toBeLessThanOrEqual(s.strokes);
    }
  });

  it('spends a billet let go off the glow, bears the spares and no more', () => {
    const s = deal(1);
    const a = solve(s);
    const off = (): number => {
      const x = [0.01, 0.99].find(
        (v) =>
          spotAt(
            s,
            v,
            s.spots.map(() => false),
          ) < 0,
      )!;
      return x;
    };
    // Two misses, then every billet on its spot.
    expect(check(s, { strokes: a.strokes, sets: [off(), off(), ...a.sets] })).toBe(true);
    // A third miss and the stack is spent.
    expect(rakeOutcome(s, { strokes: a.strokes, sets: [off(), off(), off()] })).toBe('spent');
    // A spot is taken once: a second billet on it is a miss.
    expect(rakeOutcome(s, { strokes: a.strokes, sets: [a.sets[0], a.sets[0], a.sets[0], a.sets[0]] })).toBe(
      'spent',
    );
    expect(rakeOutcome(s, { strokes: a.strokes, sets: a.sets.slice(0, -1) })).toBe('incomplete');
    // Nothing after the last billet, and nothing off the bed.
    expect(rakeOutcome(s, { strokes: a.strokes, sets: [...a.sets, a.sets[0]] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: a.strokes, sets: [-0.2, ...a.sets] })).toBe('invalid');
  });

  it('is a game that has to be played: the first columns raked alone never win, a plan does', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 10; seed++) {
        const s = deal(d, seed);
        const a = solve(s);
        expect(check(s, a), `d${d} s${seed}`).toBe(true);
        expect(check(s, { ...a, strokes: a.strokes.slice(0, -1) })).toBe(false);
      }
  });
});

type RakeStrokes = { from: number; to: number; leave: number }[];
