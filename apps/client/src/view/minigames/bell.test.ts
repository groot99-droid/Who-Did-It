// BUILDER-OWNED (docs/minigames/README.md): the `bell` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { BellPublic } from '@wdi/shared/rules';
import { BellModel } from './bell';

const bases: MinigameBases = balance.minigames;
const STEP = 0.01;
const deal = (difficulty = 2, seed = 4) => generateMinigame('bell', difficulty, mulberry32(seed), bases);

/** Runs the clock to `t`, a frame at a time. */
function runTo(m: BellModel, t: number): void {
  while (m.elapsed < t - 1e-9 && !m.done) m.tick(Math.min(STEP, t - m.elapsed));
}
/** Grabs at `t` and holds the control for `heldS`. */
function pullAt(m: BellModel, t: number, heldS: number) {
  runTo(m, t);
  m.grab();
  let r = null;
  for (let s = 0; s < heldS && r === null; s += STEP) r = m.tick(STEP);
  return r ?? m.release();
}

describe('the bell widget', () => {
  it('rings the hour with whole pulls on the swing, and the rule accepts the record', () => {
    for (let d = 1; d <= 5; d++) {
      const puzzle = deal(d, d + 3);
      const pub = puzzle.public as BellPublic;
      const m = new BellModel(pub);
      expect(checkMinigame(puzzle, m.answer())).toBe(false);
      for (let i = 0; i < pub.strokes; i++) expect(pullAt(m, pub.tops[i]!, pub.pullS + 0.1)).toBe('full');
      expect(m.state).toBe('rung');
      expect(m.sounded).toEqual(Array.from({ length: pub.strokes }, () => false));
      expect(checkMinigame(puzzle, m.answer()), `d${d}`).toBe(true);
    }
  });

  it('a held pull lets itself go at the rope’s end, and a tap is a weak clang', () => {
    const puzzle = deal();
    const pub = puzzle.public as BellPublic;
    const m = new BellModel(pub);
    runTo(m, pub.tops[0]!);
    expect(m.onSwing()).toBe(true);
    m.grab();
    let r = null;
    let ticks = 0;
    while (r === null && ticks++ < 1000) r = m.tick(STEP);
    expect(r).toBe('full');
    expect(m.holding).toBe(false);
    expect(m.pulls[0]!.len).toBe(1);
    expect(pullAt(m, pub.tops[1]!, pub.pullS * pub.weakBelow * 0.5)).toBe('weak');
    // A weak stroke still counts toward the hour.
    expect(m.strokes).toBe(2);
    expect(m.sounded).toEqual([false, true]);
    expect(m.weak).toBe(1);
    expect(m.done).toBe(false);
  });

  it('a grab off the swing rings nothing, and one weak clang too many spoils the ring', () => {
    const puzzle = deal();
    const pub = puzzle.public as BellPublic;
    const m = new BellModel(pub);
    const between = (pub.tops[0]! + pub.tops[1]!) / 2;
    runTo(m, between);
    expect(m.onSwing()).toBe(false);
    expect(pullAt(m, between, pub.pullS)).toBe('off');
    expect(m.strokes).toBe(0);
    expect(pullAt(m, pub.tops[1]!, pub.pullS)).toBe('full');
    // The same swing is rung once: the rope is off the swing until the next rise.
    expect(m.onSwing()).toBe(false);
    expect(pullAt(m, pub.tops[2]!, 0.02)).toBe('weak');
    expect(m.state).toBe('spoiled');
    expect(m.grab()).toBe(false);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('a dragged rope is as long as the hand draws it, and never runs back up', () => {
    const puzzle = deal();
    const pub = puzzle.public as BellPublic;
    const m = new BellModel(pub);
    runTo(m, pub.tops[0]!);
    m.grab(true);
    m.tick(0.3);
    expect(m.len).toBe(0);
    m.drawTo(0.7);
    m.drawTo(0.2);
    expect(m.len).toBe(0.7);
    expect(m.release()).toBe('full');
    runTo(m, pub.tops[1]!);
    m.grab(true);
    m.drawTo(pub.weakBelow / 2);
    expect(m.release()).toBe('weak');
    // A drag the hand forgets is let go by the bell.
    runTo(m, pub.tops[2]!);
    m.grab(true);
    m.drawTo(1);
    let r = null;
    for (let i = 0; i < 400 && r === null; i++) r = m.tick(STEP);
    expect(r).toBe('full');
  });

  it('draws the rope at the top of its rise on a top, down between two, and the bell at an end', () => {
    const pub = deal(1).public as BellPublic;
    const m = new BellModel(pub);
    expect(m.rise(pub.tops[0]!)).toBe(1);
    expect(m.rise((pub.tops[0]! + pub.tops[1]!) / 2)).toBeCloseTo(0, 1);
    // The edge of the moment is the edge of the catch drawn on the board.
    expect(1 - m.rise(pub.tops[0]! + pub.bandS / 2)).toBeCloseTo(m.zone);
    expect(Math.abs(m.lean(pub.tops[0]!))).toBeCloseTo(1);
    expect(m.lean(pub.tops[0]!) * m.lean(pub.tops[1]!)).toBeCloseTo(-1);
    expect(Math.abs(m.lean(0))).toBeLessThanOrEqual(1);
  });

  it('runs out of time: the board ends, and what was rung is not enough', () => {
    const puzzle = deal();
    const pub = puzzle.public as BellPublic;
    const m = new BellModel(pub);
    expect(pullAt(m, pub.tops[0]!, pub.pullS)).toBe('full');
    runTo(m, pub.timeLimitS + 1);
    expect(m.state).toBe('late');
    expect(m.elapsed).toBeLessThan(pub.timeLimitS + 0.2);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('agrees with the rule on any play: a hand that grabs at random never tells a different story', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const puzzle = deal(1 + (seed % 5), seed);
      const pub = puzzle.public as BellPublic;
      const m = new BellModel(pub);
      const rng = mulberry32(seed * 7);
      let next = 0;
      while (!m.done) {
        // Mostly near a top, sometimes anywhere; sometimes a tap.
        const top = pub.tops[next++ % pub.tops.length]!;
        const t = Math.max(m.elapsed, rng() < 0.75 ? top + (rng() - 0.5) * pub.bandS * 1.3 : top + rng());
        pullAt(m, t, rng() < 0.8 ? pub.pullS : 0.03);
      }
      expect(checkMinigame(puzzle, m.answer()), `seed ${seed}`).toBe(m.state === 'rung');
    }
  });
});
