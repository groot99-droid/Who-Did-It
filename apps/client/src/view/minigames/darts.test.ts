// BUILDER-OWNED (docs/minigames/README.md): the `darts` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { DartsPublic } from '@wdi/shared/rules';
import { DartsModel, swayAt } from './darts';

const bases: MinigameBases = balance.minigames;
const spec = balance.minigames.darts;
const deal = (difficulty = 2, seed = 4) => generateMinigame('darts', difficulty, mulberry32(seed), bases);

/** Holds the aim against the sway, so the cross stands `dx` right of the bull, and waits until the arm is back. */
function steady(m: DartsModel, dx = 0): void {
  while (!m.ready && !m.done) m.tick(0.05);
  const c = m.cross;
  m.moveAim(dx - c.x, -c.y);
}

describe('the darts widget', () => {
  it('starts each dart from its rest place, with the numbers of the board', () => {
    const puzzle = deal();
    const pub = puzzle.public as DartsPublic;
    const m = new DartsModel(pub);
    expect([pub.throws, pub.targetScore, pub.timeLimitS]).toEqual([
      spec.throws,
      spec.targetScore,
      spec.timeLimitS,
    ]);
    expect(m.aim).toEqual(pub.sways[0]!.rest);
    expect(m.left).toBe(spec.throws);
    // The arm is not back at once: a throw before `gapS` is no throw.
    expect(m.throw()).toBeNull();
    expect(m.throws).toHaveLength(0);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('lands a dart where the held aim plus the sway stood, and the cross moves with the clock', () => {
    const pub = deal().public as DartsPublic;
    const m = new DartsModel(pub);
    m.tick(1);
    const a = m.cross;
    const off = swayAt(pub.sways[0]!, 1);
    expect(a.x).toBeCloseTo(m.aim.x + off.x);
    expect(a.y).toBeCloseTo(m.aim.y + off.y);
    m.tick(0.3);
    expect(m.cross).not.toEqual(a);
    m.moveAim(-9, 9);
    expect(m.aim).toEqual({ x: -pub.reach, y: pub.reach });
  });

  it('wins with the bull held under the sway, and the rule accepts the record', () => {
    for (let d = 1; d <= 5; d++) {
      const puzzle = deal(d, d);
      const m = new DartsModel(puzzle.public as DartsPublic);
      while (!m.done) {
        steady(m);
        expect(m.throw()).toBe(spec.bullScore);
      }
      expect(m.won).toBe(true);
      expect(m.total).toBeGreaterThanOrEqual(spec.targetScore);
      expect(m.throws.length).toBeLessThan(spec.throws);
      expect(checkMinigame(puzzle, m.answer())).toBe(true);
      // A finished board takes no more darts.
      expect(m.throw()).toBeNull();
    }
  });

  it('loses on the outer board, and the rule refuses the record', () => {
    const puzzle = deal();
    const m = new DartsModel(puzzle.public as DartsPublic);
    for (let i = 0; i < spec.throws; i++) {
      steady(m, 0.6);
      expect(m.throw()).toBe(spec.boardScore);
      // The next dart starts from its own rest place.
      const next = (puzzle.public as DartsPublic).sways[i + 1];
      if (next) expect(m.aim).toEqual(next.rest);
    }
    expect(m.done).toBe(true);
    expect(m.won).toBe(false);
    expect(m.total).toBe(spec.boardScore * spec.throws);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('ends when the time runs out, with what was thrown', () => {
    const puzzle = deal();
    const m = new DartsModel(puzzle.public as DartsPublic);
    steady(m);
    m.throw();
    for (let i = 0; i < 400 && !m.done; i++) m.tick(0.1);
    expect(m.done).toBe(true);
    expect(m.timeLeft).toBe(0);
    expect(m.throw()).toBeNull();
    expect(m.answer().throws).toHaveLength(1);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('reads every throw as the rule does: the same verdict for a hundred loose hands', () => {
    const rng = mulberry32(11);
    let wins = 0;
    for (let n = 0; n < 100; n++) {
      const puzzle = deal(1 + (n % 5), 100 + n);
      const pub = puzzle.public as DartsPublic;
      const m = new DartsModel(pub);
      while (!m.done) {
        m.tick(pub.gapS + rng() * 2);
        // A hand that finds the bull roughly: somewhere within half the board of it.
        const c = m.cross;
        m.moveAim((rng() - 0.5) * 1.2 - c.x, (rng() - 0.5) * 1.2 - c.y);
        m.throw();
      }
      expect(checkMinigame(puzzle, m.answer()), `board ${n}`).toBe(m.won);
      if (m.won) wins += 1;
    }
    // Loose hands win some and lose some: the board is neither a gift nor a wall.
    expect(wins).toBeGreaterThan(5);
    expect(wins).toBeLessThan(95);
  });
});
