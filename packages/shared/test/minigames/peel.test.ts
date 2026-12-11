// BUILDER-OWNED (docs/minigames/README.md): the `peel` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  generate,
  loafState,
  peelAct,
  peelGrade,
  peelOutcome,
  peelPlan,
  peelStart,
  solve,
} from '../../src/rules/minigames/peel';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.peel;
const deal = (d = 1, seed = 3) => generate(d, mulberry32(seed), b).solution;

/** The record of a hand that sets the row left to right and pulls each loaf `late` seconds after the middle of its band. */
function sweep(s: ReturnType<typeof deal>, late = 0, order = [...s.heats.keys()]) {
  const acts: { t: number; slot: number }[] = [];
  const st = peelStart(s);
  for (let slot = 0; slot < s.ovens; slot++) {
    const t = slot * s.travelS + 0.01;
    acts.push({ t, slot });
    peelAct(s, st, t, slot);
  }
  for (const slot of order) {
    const want = st.inAt[slot]! + (s.bakeS + s.bandS / 2) / s.heats[slot]! + late;
    const reach = acts.at(-1)!.t + Math.abs(slot - st.at) * s.travelS + 0.01;
    const t = Math.max(want, reach);
    acts.push({ t, slot });
    peelAct(s, st, t, slot);
  }
  return acts;
}

describe('the peel kind', () => {
  it('sets the number of ovens by the level, from one oven for one loaf', () => {
    expect([1, 2, 3, 4, 5].map((d) => deal(d).ovens)).toEqual([1, 2, 3, 4, 5]);
    for (let d = 1; d <= 5; d++) {
      const s = deal(d);
      expect(s.heats).toHaveLength(s.ovens);
      expect(s.passScore).toBe(b.passScores[d - 1]);
    }
    expect(deal(0, 1).ovens).toBe(1);
    expect(deal(9, 1).ovens).toBe(5);
  });

  it('narrows the band, widens the spread of heat and raises the pass mark with the level', () => {
    expect(deal(1).bandS).toBeCloseTo(b.bandFrac * b.burnAfterS);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 30; seed++) {
        const s = deal(d, seed);
        const spread = b.heatSpread + b.heatSpreadPerLevel * (d - 1);
        for (const h of s.heats) expect(Math.abs(h - 1)).toBeLessThanOrEqual(spread + 1e-9);
        // The band always closes before the loaf burns, and the walk is never faster than the peel's gap.
        expect(s.bakeS + s.bandS).toBeLessThan(s.burnAfterS);
        expect(s.travelS).toBeGreaterThanOrEqual(s.gapS);
        if (d > 1) {
          expect(s.bandS).toBeLessThan(deal(d - 1, seed).bandS);
          expect(s.passScore).toBeGreaterThanOrEqual(deal(d - 1, seed).passScore);
        }
      }
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
    // The same rng deals the same board.
    expect(deal(4, 8)).toEqual(deal(4, 8));
  });

  it('never deals a board that a hand needing a breath to start and decide could not pass', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 60; seed++) {
        const s = deal(d, seed);
        expect(peelPlan(s, 0.6).avg, `d${d} s${seed}`).toBeGreaterThanOrEqual(s.passScore);
      }
  });

  it('reads a loaf by its age and grades a pull by its distance from the middle of the band', () => {
    const s = deal(2);
    expect(loafState(s, 0)).toBe('pale');
    expect(loafState(s, s.bakeS - 0.01)).toBe('pale');
    expect(loafState(s, s.bakeS)).toBe('baked');
    expect(loafState(s, s.bakeS + s.bandS)).toBe('baked');
    expect(loafState(s, s.bakeS + s.bandS + 0.01)).toBe('dark');
    expect(loafState(s, s.burnAfterS + 0.01)).toBe('burnt');
    const mid = s.bakeS + s.bandS / 2;
    expect(peelGrade(s, mid)).toBe(100);
    expect(peelGrade(s, mid + s.bandS / 4)).toBe(70);
    expect(peelGrade(s, mid - s.bandS / 4)).toBe(70);
    expect(peelGrade(s, s.bakeS)).toBe(40);
    expect(peelGrade(s, s.bakeS + s.bandS)).toBe(40);
    // Dark is worth little, burnt nothing, and a pale loaf cannot be pulled at all.
    expect(peelGrade(s, s.bakeS + s.bandS + 0.01)).toBeLessThanOrEqual(30);
    expect(peelGrade(s, s.bakeS + s.bandS + 0.01)).toBeLessThan(40);
    expect(peelGrade(s, s.burnAfterS)).toBeGreaterThanOrEqual(5);
    expect(peelGrade(s, s.burnAfterS + 1)).toBe(0);
    expect(peelGrade(s, 1)).toBe(-1);
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    const a = solve(s);
    expect(check(s, a)).toBe(true);
    expect(a.acts).toHaveLength(s.ovens * 2);
    expect(a.acts.at(-1)!.t).toBeLessThan(s.timeLimitS);
    for (const junk of [null, {}, { acts: [] }, { acts: 'x' }, { acts: [null] }, { acts: [{ t: 1 }] }])
      expect(check(s, junk)).toBe(false);
    expect(check(s, { acts: [{ t: 1, slot: s.ovens }] })).toBe(false);
    expect(check(s, { acts: [{ t: 1, slot: 0.5 }] })).toBe(false);
    expect(check(s, { acts: [{ t: Number.NaN, slot: 0 }] })).toBe(false);
    expect(check(s, { acts: [{ t: 1, slot: -1 }] })).toBe(false);
    // Another board's heats put the same pulls outside the band.
    const other = { ...s, heats: s.heats.map((h) => h * 1.6) };
    expect(check(other, a)).toBe(false);
  });

  it('sets a loaf in every oven, then pulls each: a row of five takes the walk back', () => {
    const s = deal(5, 4);
    const a = sweep(s);
    expect(a.slice(0, 5).map((x) => x.slot)).toEqual([0, 1, 2, 3, 4]);
    // The first loaf of the row is pulled only after the walk the length of the row.
    expect(a[5]!.t - a[0]!.t).toBeGreaterThanOrEqual(s.bakeS / Math.max(...s.heats) - 0.01);
    // The last set is already 4 ovens' walk after the first.
    expect(a[4]!.t - a[0]!.t).toBeCloseTo(4 * s.travelS, 1);
    expect(peelOutcome(s, { acts: a })).toMatch(/baked|weak/);
  });

  it('refuses a walk faster than the peel goes, and acts too close together', () => {
    const s = deal(5, 4);
    const quick = [
      { t: 0.01, slot: 0 },
      { t: 0.01 + s.travelS * 0.5, slot: 1 },
    ];
    expect(peelOutcome(s, { acts: quick })).toBe('invalid');
    // Two ovens along needs two ovens' walk.
    expect(
      peelOutcome(s, {
        acts: [
          { t: 0.01, slot: 0 },
          { t: 0.01 + s.travelS * 1.5, slot: 2 },
        ],
      }),
    ).toBe('invalid');
    expect(
      peelOutcome(s, {
        acts: [
          { t: 0.01, slot: 0 },
          { t: 0.01 + s.travelS * 2.01, slot: 2 },
        ],
      }),
    ).toBe('incomplete');
    // The first act too is a walk from oven 0.
    expect(peelOutcome(s, { acts: [{ t: s.travelS * 2.5, slot: 4 }] })).toBe('invalid');
    expect(
      peelOutcome(s, {
        acts: [
          { t: 0, slot: 0 },
          { t: s.gapS / 2, slot: 0 },
        ],
      }),
    ).toBe('invalid');
    // Acts go forward in time.
    expect(
      peelOutcome(s, {
        acts: [
          { t: 2, slot: 0 },
          { t: 1, slot: 1 },
        ],
      }),
    ).toBe('invalid');
  });

  it('refuses a loaf pulled pale, an oven that was never set, one already pulled, and a move after the last loaf', () => {
    const s = deal(2);
    const set = { t: 0.01, slot: 0 };
    expect(peelOutcome(s, { acts: [set, { t: 1, slot: 0 }] })).toBe('invalid');
    expect(peelOutcome(s, { acts: [{ t: 0.01, slot: 1 }] })).toBe('invalid');
    const a = sweep(s);
    expect(peelOutcome(s, { acts: [...a, { t: a.at(-1)!.t + 1, slot: 0 }] })).toBe('invalid');
    // An oven already pulled has nothing more to do.
    expect(
      peelOutcome(s, {
        acts: [...a.slice(0, s.ovens + 1), { t: a[s.ovens]!.t + 1, slot: a[s.ovens]!.slot }],
      }),
    ).toBe('invalid');
    // Past the time limit.
    expect(peelOutcome(s, { acts: a.map((x) => ({ ...x, t: x.t + s.timeLimitS })) })).toBe('invalid');
    expect(peelOutcome(s, { acts: Array.from({ length: 401 }, (_, i) => ({ t: i, slot: 0 })) })).toBe(
      'invalid',
    );
  });

  it('loses the batch to a loaf left to burn while the peel works elsewhere, or pulled burnt', () => {
    const s = deal(3, 1);
    const burn = s.burnAfterS / s.heats[0]! + 0.5;
    // Oven 0 burns while the peel is at oven 1 (and its own loaf is set), whatever it does next.
    const acts = [
      { t: 0.01, slot: 0 },
      { t: 0.01 + s.travelS, slot: 1 },
      { t: 0.01 + burn, slot: 1 },
    ];
    expect(peelOutcome(s, { acts })).toBe('spoiled');
    expect(check(s, { acts })).toBe(false);
    const late = sweep(s, 5);
    expect(peelOutcome(s, { acts: late })).toBe('spoiled');
  });

  it('is won by every loaf pulled and an average at the pass mark, and lost under it', () => {
    const s = deal(3, 6);
    const good = sweep(s, 0);
    expect(peelOutcome(s, { acts: good })).toBe('baked');
    // The same pulls as late as the band allows: all out, but the average is under the mark.
    const edge = (s.bandS / 2 / Math.min(...s.heats)) * 0.9;
    const weak = sweep(s, edge);
    expect(peelOutcome(s, { acts: weak })).toBe('weak');
    expect(check(s, { acts: weak })).toBe(false);
    const st = peelStart(s);
    for (const x of weak) peelAct(s, st, x.t, x.slot);
    expect(st.pulled).toBe(s.ovens);
    expect(st.outcome).toBe('weak');
  });

  it('is won by a single oven pulled inside the band at level 1', () => {
    const s = deal(1, 2);
    expect(s.ovens).toBe(1);
    const ok = [
      { t: 0, slot: 0 },
      { t: (s.bakeS + s.bandS * 0.2) / s.heats[0]!, slot: 0 },
    ];
    expect(check(s, { acts: ok })).toBe(true);
    // Dark is a pull, but it does not pass.
    const dark = [
      { t: 0, slot: 0 },
      { t: (s.bakeS + s.bandS + 0.3) / s.heats[0]!, slot: 0 },
    ];
    expect(peelOutcome(s, { acts: dark })).toBe('weak');
  });

  it('ends a board on a burnt loaf and on a finished one, and then takes no more acts', () => {
    const s = deal(1, 2);
    const st = peelStart(s);
    expect(peelAct(s, st, 0, 0)).toBe('set');
    expect(peelAct(s, st, 0.5, 0)).toBe('raw');
    expect(st.pulled).toBe(0);
    expect(peelAct(s, st, s.burnAfterS / s.heats[0]! + 1, 0)).toBe('burnt');
    expect(st.outcome).toBe('spoiled');
    expect(peelAct(s, st, 20, 0)).toBe('none');
  });
});
