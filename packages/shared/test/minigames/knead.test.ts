// BUILDER-OWNED (docs/minigames/README.md): the `knead` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  generate,
  kneadApply,
  kneadCycles,
  kneadFold,
  kneadGrade,
  kneadOutcome,
  kneadStart,
  kneadZone,
  solve,
  type KneadGrade,
  type KneadPublic,
  type KneadStroke,
} from '../../src/rules/minigames/knead';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.knead;
const deal = (d = 1, seed = 3) => generate(d, mulberry32(seed), b).solution;

/** A push (seconds) that the rule grades `grade` for cycle `n` of `p`. */
function pushFor(p: KneadPublic, n: number, grade: KneadGrade): number {
  const start = kneadZone(p, n);
  const f =
    grade === 'good'
      ? start + p.zoneLen / 2
      : grade === 'poor'
        ? start - p.margin / 2
        : grade === 'rushed'
          ? Math.max(0.01, start - p.margin - 0.04)
          : Math.min(1, start + p.zoneLen + p.margin + 0.04);
  return Math.round(f * p.ringS * 1000) / 1000;
}

/** Plays the given grades in order, folding right each time unless `wrong` names the cycle; returns the record. */
function play(p: KneadPublic, grades: KneadGrade[], wrong: number[] = []): KneadStroke[] {
  const strokes: KneadStroke[] = [];
  const st = kneadStart();
  let t = 0;
  grades.forEach((g, i) => {
    const pushS = pushFor(p, i, g);
    const right = kneadFold(p, i);
    const fold = g === 'rushed' || g === 'tough' ? -1 : wrong.includes(i) ? (right + 1) % 4 : right;
    t += pushS + 0.5;
    strokes.push({ t: Math.round(t * 1000) / 1000, pushS, fold });
    kneadApply(p, st, pushS, fold);
  });
  return strokes;
}

describe('the knead kind', () => {
  it('narrows the green zone and the gain a level, so more cycles are needed, and keeps every zone on the ring', () => {
    const zones = [1, 2, 3, 4, 5].map((d) => deal(d).zoneLen);
    expect(zones).toEqual(b.zoneLens);
    for (let i = 1; i < zones.length; i++) expect(zones[i]!).toBeLessThan(zones[i - 1]!);
    const cycles = [1, 2, 3, 4, 5].map((d) => kneadCycles(deal(d)));
    expect(cycles).toEqual([5, 6, 7, 8, 9]);
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 20; seed++) {
        const s = deal(d, seed);
        expect(s.goal).toBe(100);
        expect(s.poorGain).toBeGreaterThan(0);
        expect(s.poorGain).toBeLessThan(s.goodGain);
        for (let n = 0; n < 40; n++) {
          const start = kneadZone(s, n);
          expect(start).toBeGreaterThanOrEqual(b.zoneMin - 1e-9);
          expect(start + s.zoneLen).toBeLessThanOrEqual(b.zoneMax + 1e-9);
          expect([0, 1, 2, 3]).toContain(kneadFold(s, n));
        }
      }
    // Boards differ by seed, and the cycles of one board are not all alike.
    expect(deal(3, 1)).not.toEqual(deal(3, 2));
    const s = deal(3, 9);
    expect(new Set(Array.from({ length: 30 }, (_, n) => kneadZone(s, n))).size).toBeGreaterThan(10);
    expect(new Set(Array.from({ length: 30 }, (_, n) => kneadFold(s, n))).size).toBe(4);
  });

  it('judges a push against its zone: the green, the margin either side, then a tear', () => {
    const s = deal(2);
    for (let n = 0; n < 10; n++) {
      expect(kneadGrade(s, n, pushFor(s, n, 'good'))).toBe('good');
      expect(kneadGrade(s, n, pushFor(s, n, 'poor'))).toBe('poor');
      expect(kneadGrade(s, n, pushFor(s, n, 'rushed'))).toBe('rushed');
      expect(kneadGrade(s, n, pushFor(s, n, 'tough'))).toBe('tough');
      // Late but inside the margin is poor, not a tear.
      const late = (kneadZone(s, n) + s.zoneLen + s.margin / 2) * s.ringS;
      expect(kneadGrade(s, n, late)).toBe('poor');
    }
  });

  it('accepts the solved record for its own board and for no other', () => {
    const s = deal(2);
    expect(check(s, solve(s))).toBe(true);
    expect(kneadOutcome(s, solve(s))).toBe('kneaded');
    expect(solve(s).strokes).toHaveLength(kneadCycles(s));
    expect(check(deal(2, 4), solve(s))).toBe(false);
    for (const junk of [null, {}, { strokes: [] }, { strokes: 'x' }, { strokes: [null] }, { strokes: [{}] }])
      expect(check(s, junk)).toBe(false);
    expect(check(s, { strokes: [{ t: 1, pushS: 0.6, fold: 9 }] })).toBe(false);
    expect(check(s, { strokes: [{ t: Number.NaN, pushS: 0.6, fold: 0 }] })).toBe(false);
    expect(check(s, { strokes: [{ t: 1, pushS: Number.POSITIVE_INFINITY, fold: 0 }] })).toBe(false);
  });

  it('adds the good gain for a push in the green and the poor gain for one in the margin', () => {
    const s = deal(1);
    // Five poor cycles are not enough, and the smoothness never passes the goal.
    expect(kneadOutcome(s, { strokes: play(s, Array(5).fill('poor')) })).toBe('incomplete');
    const st = kneadStart();
    kneadApply(s, st, pushFor(s, 0, 'poor'), kneadFold(s, 0));
    expect(st.smooth).toBe(s.poorGain);
    kneadApply(s, st, pushFor(s, 1, 'good'), kneadFold(s, 1));
    expect(st.smooth).toBe(s.poorGain + s.goodGain);
    // Poor cycles reach the goal in the end: no tear, no clock.
    const slow = Array<KneadGrade>(Math.ceil(s.goal / s.poorGain)).fill('poor');
    expect(kneadOutcome(s, { strokes: play(s, slow) })).toBe('kneaded');
    // A mix: four good and three poor make 104.
    expect(check(s, { strokes: play(s, ['good', 'poor', 'good', 'good', 'good', 'poor', 'poor']) })).toBe(
      true,
    );
  });

  it('tears the dough for a rushed push, an overworked one or a wrong fold, and the third tear spoils it', () => {
    const s = deal(1);
    const good = Array<KneadGrade>(kneadCycles(s)).fill('good');
    // Two tears of each sort are borne: the board is still won.
    expect(check(s, { strokes: play(s, ['rushed', 'tough', ...good]) })).toBe(true);
    expect(check(s, { strokes: play(s, ['good', 'rushed', ...good], [0]) })).toBe(true);
    // A third spoils it, whatever follows.
    const torn = play(s, ['rushed', 'tough', 'rushed']);
    expect(kneadOutcome(s, { strokes: torn })).toBe('torn');
    const more = play(s, ['rushed', 'tough', 'rushed', ...good]);
    expect(kneadOutcome(s, { strokes: more })).toBe('invalid');
    // A wrong fold is a tear too.
    expect(kneadOutcome(s, { strokes: play(s, ['good', 'good', 'good'], [0, 1, 2]) })).toBe('torn');
    // And a wrong fold adds nothing.
    const st = kneadStart();
    const r = kneadApply(s, st, pushFor(s, 0, 'good'), (kneadFold(s, 0) + 2) % 4);
    expect(r).toEqual({ grade: 'good', foldOk: false });
    expect(st).toMatchObject({ smooth: 0, tears: 1, n: 1 });
  });

  it('refuses a record that overlaps itself, outruns the ring, skips a fold or goes on past the end', () => {
    const s = deal(1);
    const rec = solve(s).strokes;
    // The second push begins before the first was let go.
    expect(
      kneadOutcome(s, { strokes: rec.map((k, i) => (i === 1 ? { ...k, t: rec[0]!.t + 0.1 } : k)) }),
    ).toBe('invalid');
    // No push is longer than the ring.
    expect(
      kneadOutcome(s, { strokes: rec.map((k, i) => (i === 0 ? { ...k, pushS: s.ringS + 1 } : k)) }),
    ).toBe('invalid');
    expect(kneadOutcome(s, { strokes: [{ t: 1, pushS: 0, fold: 0 }] })).toBe('invalid');
    expect(kneadOutcome(s, { strokes: [{ t: -1, pushS: 0.5, fold: 0 }] })).toBe('invalid');
    // A push that did not tear has to be folded.
    expect(kneadOutcome(s, { strokes: [{ ...rec[0]!, fold: -1 }, ...rec.slice(1)] })).toBe('invalid');
    // Nothing follows the winning cycle.
    const after = { t: rec.at(-1)!.t + 2, pushS: 0.5, fold: 0 };
    expect(kneadOutcome(s, { strokes: [...rec, after] })).toBe('invalid');
    expect(kneadOutcome(s, { strokes: rec.slice(0, -1) })).toBe('incomplete');
    expect(kneadOutcome(s, { strokes: Array.from({ length: 401 }, () => rec[0]!) })).toBe('invalid');
  });

  it('is a record of what was done: the pushes are the player to make, not the rule to excuse', () => {
    const s = deal(5, 11);
    // Every cycle a push at the very start of the ring tears; the board is never won by a hurried hand.
    const hurried = Array.from({ length: 9 }, (_, i) => ({ t: 0.2 * (i + 1), pushS: 0.1, fold: -1 }));
    expect(check(s, { strokes: hurried })).toBe(false);
    expect(kneadOutcome(s, { strokes: hurried.slice(0, 3) })).toBe('torn');
  });
});
