// BUILDER-OWNED (docs/minigames/README.md): the `rake` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  bedFlat,
  check,
  generate,
  glowStartAt,
  rakeOutcome,
  rakeStroke,
  solve,
} from '../../src/rules/minigames/rake';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.rake;
const deal = (d = 1, seed = 3) => generate(d, mulberry32(seed), b).solution;

describe('the rake kind', () => {
  it('deals an uneven bed: a heap more per two levels, a tighter level and a quicker glow per level', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).heaps.length)).toEqual([5, 5, 6, 6, 7]);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 30; seed++) {
        const s = deal(d, seed);
        expect(bedFlat(s.heaps, s.level, s.flatTolerance)).toBe(false);
        expect(s.level).toBeCloseTo(s.heaps.reduce((a, x) => a + x, 0) / s.heaps.length);
        for (const h of s.heaps) expect(h >= 0 && h <= 1).toBe(true);
        expect(s.timbers).toBe(b.timbers);
        expect(s.glowFrac).toBe(b.glowFrac);
      }
    expect(deal(1).flatTolerance).toBeCloseTo(b.flatTolerance);
    expect(deal(5).flatTolerance).toBeLessThan(deal(1).flatTolerance);
    expect(deal(5).glowPeriodS).toBeLessThan(deal(1).glowPeriodS);
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
  });

  it('a stroke drags what stands above the head onto the next heap and loses nothing', () => {
    const heaps = [0.2, 0.9, 0.5];
    expect(rakeStroke(heaps, 1, 2, 0.5)).toBeCloseTo(0.4);
    expect(heaps[0]).toBeCloseTo(0.2);
    expect(heaps[1]).toBeCloseTo(0.5);
    expect(heaps[2]).toBeCloseTo(0.9);
    // A head above the heap moves nothing.
    expect(rakeStroke(heaps, 0, 1, 0.6)).toBe(0);
    expect(heaps.reduce((a, x) => a + x, 0)).toBeCloseTo(1.6);
  });

  it('keeps the glow on the bed and moves it', () => {
    const s = deal(2);
    const seen = new Set<number>();
    for (let t = 0; t < s.glowPeriodS; t += 0.1) {
      const g = glowStartAt(s, t);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g + s.glowFrac).toBeLessThanOrEqual(1 + 1e-9);
      seen.add(Math.round(g * 10));
    }
    expect(seen.size).toBeGreaterThan(4);
    expect(glowStartAt(s, 1)).toBeCloseTo(glowStartAt(s, 1 + s.glowPeriodS));
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    const a = solve(s);
    expect(check(s, a)).toBe(true);
    expect(a.drops).toHaveLength(s.timbers);
    expect(check(deal(2, 4), a)).toBe(false);
    for (const junk of [
      null,
      {},
      { strokes: [], drops: [] },
      { strokes: 'x', drops: [] },
      { strokes: [null] },
    ])
      expect(check(s, junk)).toBe(false);
    expect(rakeOutcome(s, { ...a, drops: [...a.drops, ...a.drops, ...a.drops] })).toBe('invalid');
  });

  it('wants the bed flat before a billet is set', () => {
    const s = deal(1);
    const a = solve(s);
    expect(rakeOutcome(s, { strokes: a.strokes, drops: [] })).toBe('incomplete');
    expect(rakeOutcome(s, { strokes: a.strokes.slice(0, 1), drops: [] })).toBe('incomplete');
    expect(rakeOutcome(s, { strokes: a.strokes.slice(0, 1), drops: a.drops })).toBe('invalid');
    // A stroke between heaps that are not neighbours, or off the bed, is no stroke.
    const first = a.strokes[0]!;
    expect(rakeOutcome(s, { strokes: [{ ...first, from: 0, to: 2 }], drops: [] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: [{ ...first, from: -1, to: 0 }], drops: [] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: [{ ...first, h: 2 }], drops: [] })).toBe('invalid');
    // A drop from before the last stroke.
    expect(rakeOutcome(s, { strokes: a.strokes, drops: a.drops.map((p) => ({ ...p, t: 0 })) })).toBe(
      'invalid',
    );
  });

  it('spends a billet that misses the glow, bears the spares and no more', () => {
    const s = deal(3);
    const a = solve(s);
    const t0 = a.strokes.at(-1)!.t;
    const off = (t: number) => {
      const g = glowStartAt(s, t);
      return { t, x: g > 0.5 ? 0 : 1 };
    };
    const hit = (t: number) => ({ t, x: glowStartAt(s, t) + s.glowFrac / 2 });
    const times = Array.from({ length: s.timbers + s.spares + 1 }, (_, i) => t0 + 1 + i * (s.dropGapS + 0.1));
    // Two misses, then every billet on the glow.
    const borne = [off(times[0]!), off(times[1]!), ...times.slice(2, 2 + s.timbers).map(hit)];
    expect(check(s, { strokes: a.strokes, drops: borne })).toBe(true);
    // A third miss and the stack is spent.
    expect(rakeOutcome(s, { strokes: a.strokes, drops: times.slice(0, 3).map(off) })).toBe('spent');
    // Drops closer together than the gap, or one past the clock.
    const quick = a.drops.map((_, i) => hit(t0 + 1 + i * 0.1));
    expect(rakeOutcome(s, { strokes: a.strokes, drops: quick })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: a.strokes, drops: [hit(b.timeLimitS + 1)] })).toBe('invalid');
    expect(rakeOutcome(s, { strokes: a.strokes, drops: a.drops.slice(0, -1) })).toBe('incomplete');
  });

  it('refuses a record longer than the board reads', () => {
    const s = deal(1);
    const a = solve(s);
    const many = Array.from({ length: s.maxStrokes + 1 }, () => a.strokes[0]!);
    expect(rakeOutcome(s, { strokes: many, drops: [] })).toBe('invalid');
  });
});
