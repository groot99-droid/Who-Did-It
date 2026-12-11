// BUILDER-OWNED (docs/minigames/README.md): the `bell` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { BellPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { BellModel } from './bell';

const bases: MinigameBases = balance.minigames;
const STEP = 0.01;
const deal = (difficulty = 2, seed = 4) => generateMinigame('bell', difficulty, mulberry32(seed), bases);

/** Runs the clock to `t`, a frame at a time. */
function runTo(m: BellModel, t: number): void {
  while (m.elapsed < t - 1e-9 && !m.done) m.tick(Math.min(STEP, t - m.elapsed));
}
const pullAt = (m: BellModel, t: number) => {
  runTo(m, t);
  return m.pull();
};

describe('the bell widget: the model', () => {
  it('rings the hour with pulls on the swing, and the rule accepts the record', () => {
    for (let d = 1; d <= 5; d++) {
      const puzzle = deal(d, d + 3);
      const pub = puzzle.public as BellPublic;
      const m = new BellModel(pub);
      expect(checkMinigame(puzzle, m.answer())).toBe(false);
      for (let i = 0; i < pub.strokes; i++) expect(pullAt(m, pub.tops[i]!)).toBe('perfect');
      expect(m.state).toBe('rung');
      expect([m.strokes, m.perfect, m.weak]).toEqual([pub.strokes, pub.strokes, 0]);
      expect(checkMinigame(puzzle, m.answer()), `d${d}`).toBe(true);
    }
  });

  it('calls a pull Good at the edge of the moment, Early before it and Late after it', () => {
    const pub = deal().public as BellPublic;
    const m = new BellModel(pub);
    expect(pullAt(m, pub.tops[0]! - pub.bandS / 2 - 0.05)).toBe('early');
    expect(m.weak).toBe(1);
    expect(m.strokes).toBe(0);
    expect(pullAt(m, pub.tops[0]! + pub.bandS / 2 - 0.02)).toBe('good');
    expect(m.perfect).toBe(0);
    // That end is rung: a second pull in it is Already rung, and weak.
    expect(pullAt(m, pub.tops[0]! + pub.bandS / 2 - 0.01)).toBe('again');
    expect(m.weak).toBe(2);
    expect(pullAt(m, pub.tops[1]! + pub.bandS / 2 + 0.05)).toBe('late');
    expect(m.state).toBe('spoiled');
    expect(m.pull()).toBeNull();
  });

  it('knows when a pull would ring, and which end the bell is heading to', () => {
    const pub = deal().public as BellPublic;
    const m = new BellModel(pub);
    expect(m.onSwing).toBe(false);
    expect(m.next).toBe(0);
    runTo(m, pub.tops[0]! - pub.bandS / 2 + 0.02);
    expect(m.onSwing).toBe(true);
    pullAt(m, pub.tops[0]!);
    expect(m.onSwing).toBe(false);
    runTo(m, pub.tops[0]! + pub.bandS);
    expect(m.next).toBe(1);
  });

  it('draws the bell at an end on a top, at the other end on the next, and the moment where the rule has it', () => {
    const pub = deal(1).public as BellPublic;
    const m = new BellModel(pub);
    expect(m.lean(pub.tops[0]!)).toBeCloseTo(m.endOf(0));
    expect(m.lean(pub.tops[1]!)).toBeCloseTo(m.endOf(1));
    expect(m.endOf(0) * m.endOf(1)).toBe(-1);
    expect(Math.abs(m.lean(0))).toBeLessThanOrEqual(1);
    // The edge of the moment is where the arc's teal end begins: the bell's lean at that time is the zone's start.
    expect(Math.abs(m.lean(pub.tops[1]! - pub.bandS / 2))).toBeCloseTo(m.zoneStart(1), 5);
  });

  it('runs out of time: the board ends, and what was rung is not enough', () => {
    const puzzle = deal();
    const pub = puzzle.public as BellPublic;
    const m = new BellModel(pub);
    expect(pullAt(m, pub.tops[0]!)).toBe('perfect');
    runTo(m, pub.timeLimitS + 1);
    expect(m.state).toBe('late');
    expect(m.elapsed).toBeLessThan(pub.timeLimitS + 0.2);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('agrees with the rule on any play: a hand that pulls at random never tells a different story', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const puzzle = deal(1 + (seed % 5), seed);
      const pub = puzzle.public as BellPublic;
      const m = new BellModel(pub);
      const rng = mulberry32(seed * 7);
      let next = 0;
      while (!m.done) {
        // Mostly near a top, sometimes anywhere.
        const top = pub.tops[next++ % pub.tops.length]!;
        const t = Math.max(
          m.elapsed + STEP,
          rng() < 0.75 ? top + (rng() - 0.5) * pub.bandS * 1.3 : top + rng(),
        );
        pullAt(m, t);
      }
      expect(checkMinigame(puzzle, m.answer()), `seed ${seed}`).toBe(m.state === 'rung');
    }
  });
});

describe('the bell widget: its words', () => {
  const copy = C as Record<string, string>;
  it('has a line for the goal, the counts, every verdict and every end, and none is left unfilled', () => {
    for (const verdict of ['perfect', 'good', 'early', 'late', 'again'])
      expect(copy[`minigame.bell.verdict.${verdict}`], verdict).toBeTruthy();
    for (const key of [
      'hint',
      'act',
      'how',
      'keys',
      'stroke',
      'weakCount',
      'wait',
      'now',
      'rung',
      'spoiled',
      'late',
    ])
      expect(copy[`minigame.bell.${key}`], key).toBeTruthy();
    expect(fill(C['minigame.bell.hint'], { hour: 'six', maxWeak: 2 })).toBe(
      'Ring all six strokes on the swing, with no more than 2 weak pulls.',
    );
    expect(fill(C['minigame.bell.stroke'], { n: 3, hour: 6 })).toBe('Stroke 3 of 6');
    expect(fill(C['minigame.bell.weakCount'], { weak: 1, max: 2 })).toBe('Weak 1 of 2');
  });

  it('names the hour for every board the levels deal', () => {
    const words = C['minigame.bell.hourWords'].split(' ');
    for (let d = 1; d <= 5; d++) {
      const pub = deal(d).public as BellPublic;
      expect(words[pub.strokes - 1], `d${d}`).toBeTruthy();
    }
  });
});
