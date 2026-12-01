// BUILDER-OWNED (docs/minigames/README.md): the `peel` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import { check, generate, loafState, peelOutcome, solve } from '../../src/rules/minigames/peel';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.peel;
const deal = (d = 1, seed = 3) => generate(d, mulberry32(seed), b).solution;

describe('the peel kind', () => {
  it('deals a loaf and a place more per two levels, a shorter band and a wider spread of heat per level', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).loaves)).toEqual([3, 3, 4, 4, 5]);
    expect(deal(1).bandS).toBeCloseTo(b.bandFrac * b.burnAfterS);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 30; seed++) {
        const s = deal(d, seed);
        expect(s.heats).toHaveLength(s.loaves);
        const spread = 0.1 + 0.05 * (d - 1);
        for (const h of s.heats) expect(Math.abs(h - 1)).toBeLessThanOrEqual(spread + 1e-9);
        // The band always closes before the loaf burns.
        expect(s.bakeS + s.bandS).toBeLessThan(s.burnAfterS);
        if (d > 1) expect(s.bandS).toBeLessThan(deal(d - 1, seed).bandS);
      }
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
  });

  it('reads a loaf by its age', () => {
    const s = deal(1);
    expect(loafState(s, 0)).toBe('pale');
    expect(loafState(s, s.bakeS - 0.01)).toBe('pale');
    expect(loafState(s, s.bakeS)).toBe('baked');
    expect(loafState(s, s.bakeS + s.bandS)).toBe('baked');
    expect(loafState(s, s.bakeS + s.bandS + 0.01)).toBe('dark');
    expect(loafState(s, s.burnAfterS + 0.01)).toBe('burnt');
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    const a = solve(s);
    expect(check(s, a)).toBe(true);
    expect(a.acts).toHaveLength(s.loaves * 2);
    expect(a.acts.at(-1)!.t).toBeLessThan(s.timeLimitS);
    for (const junk of [null, {}, { acts: [] }, { acts: 'x' }, { acts: [null] }, { acts: [{ t: 1 }] }])
      expect(check(s, junk)).toBe(false);
    expect(check(s, { acts: [{ t: 1, slot: s.loaves }] })).toBe(false);
    expect(check(s, { acts: [{ t: 1, slot: 0.5 }] })).toBe(false);
    // Another board's heats put the same pulls outside the band.
    const other = { ...s, heats: s.heats.map((h) => h * 1.6) };
    expect(check(other, a)).toBe(false);
  });

  it('bakes several loaves at once', () => {
    const s = deal(1);
    const ins = s.heats.map((_, slot) => ({ t: 0.5 + slot * 0.6, slot }));
    // Each loaf comes out just after its band opens, or as soon after that as the peel is free.
    const opens = ins
      .map((a) => ({ t: a.t + s.bakeS / s.heats[a.slot]! + 0.1, slot: a.slot }))
      .sort((x, y) => x.t - y.t);
    const outs: typeof ins = [];
    for (const o of opens)
      outs.push({ slot: o.slot, t: Math.max(o.t, (outs.at(-1)?.t ?? 0) + s.gapS + 0.05) });
    expect(peelOutcome(s, { acts: [...ins, ...outs] })).toBe('baked');
    expect(outs.at(-1)!.t).toBeLessThan(solve(s).acts.at(-1)!.t);
  });

  it('sends a pale loaf back to the bench to start again', () => {
    const s = deal(1);
    const a = solve(s);
    const early = [
      { t: 0.3, slot: 0 },
      { t: 1.3, slot: 0 },
    ];
    const later = a.acts.map((x) => ({ ...x, t: x.t + 2 }));
    expect(peelOutcome(s, { acts: early })).toBe('incomplete');
    expect(peelOutcome(s, { acts: [...early, ...later] })).toBe('baked');
  });

  it('loses the batch to a loaf pulled dark or left to burn', () => {
    const s = deal(1);
    const dark = (s.bakeS + s.bandS + 0.2) / s.heats[0]!;
    expect(
      peelOutcome(s, {
        acts: [
          { t: 0.3, slot: 0 },
          { t: 0.3 + dark, slot: 0 },
        ],
      }),
    ).toBe('spoiled');
    // Slot 0 burns while the peel is busy at slot 1.
    const burn = s.burnAfterS / s.heats[0]! + 0.5;
    const acts = [
      { t: 0.3, slot: 0 },
      { t: 0.3 + burn, slot: 1 },
    ];
    expect(peelOutcome(s, { acts })).toBe('spoiled');
    expect(check(s, { acts })).toBe(false);
  });

  it('refuses a loaf from an empty bench, moves too close together, a late move and one after the last loaf', () => {
    const s = deal(1);
    const a = solve(s);
    const fill = s.heats.map((_, slot) => ({ t: 0.3 + slot * 0.3, slot }));
    // Every loaf is in; pulling one pale and sliding two back is one too many.
    const pale = { t: 1.5, slot: 0 };
    expect(peelOutcome(s, { acts: [...fill, pale, { t: 1.8, slot: 0 }] })).toBe('incomplete');
    const twoPlaces = { ...s, loaves: s.loaves - 1 };
    expect(peelOutcome(twoPlaces, { acts: fill })).toBe('invalid');
    expect(
      peelOutcome(s, {
        acts: [
          { t: 0.3, slot: 0 },
          { t: 0.35, slot: 1 },
        ],
      }),
    ).toBe('invalid');
    expect(peelOutcome(s, { acts: a.acts.map((x) => ({ ...x, t: x.t + s.timeLimitS })) })).toBe('invalid');
    expect(peelOutcome(s, { acts: [...a.acts, { t: a.acts.at(-1)!.t + 1, slot: 0 }] })).toBe('invalid');
    expect(peelOutcome(s, { acts: Array.from({ length: 401 }, (_, i) => ({ t: i, slot: 0 })) })).toBe(
      'invalid',
    );
  });
});
