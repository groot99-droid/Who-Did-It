// BUILDER-OWNED (docs/minigames/README.md): the `rake` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { RakePublic } from '@wdi/shared/rules';
import { RakeModel, glowStartAt } from './rake';

const bases: MinigameBases = balance.minigames;
const deal = (difficulty = 2, seed = 4) => generateMinigame('rake', difficulty, mulberry32(seed), bases);

/** Rakes the bed flat as a hand would: the head at the level, swept to one end and back. */
function rakeFlat(m: RakeModel) {
  m.place(0, m.pub.level);
  for (let i = 0; i < 6 && m.phase === 'rake'; i++) {
    m.tick(0.3);
    m.moveTo(i % 2 === 0 ? m.heaps.length - 1 : 0);
  }
}

/** Carries the billet to the middle of the glow and lets it go. */
function setBillet(m: RakeModel) {
  m.tick(m.pub.dropGapS + 0.1);
  m.carry(m.glow + m.pub.glowFrac / 2);
  return m.drop();
}

describe('the rake widget', () => {
  it('plays the board it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const puzzle = deal(d, seed);
        const m = new RakeModel(puzzle.public as RakePublic);
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        expect(m.phase).toBe('rake');
        rakeFlat(m);
        expect(m.phase).toBe('set');
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        while (!m.done) expect(setBillet(m)).toBe('set');
        expect(m.won).toBe(true);
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(m.answer())))).toBe(true);
      }
  });

  it('drags only what stands above the head, loses no coal and records only strokes that moved some', () => {
    const m = new RakeModel(deal().public as RakePublic);
    const total = () => m.heaps.reduce((a, x) => a + x, 0);
    const before = total();
    // The head rides above every heap: the rake moves and the bed does not.
    m.place(0, 1);
    m.moveTo(m.heaps.length - 1);
    expect(m.col).toBe(m.heaps.length - 1);
    expect(m.strokes).toHaveLength(0);
    expect(m.heaps).toEqual((deal().public as RakePublic).heaps);
    // Lowered onto the floor it drags a whole heap along.
    m.lift(-1);
    expect(m.head).toBe(0);
    m.moveTo(m.col - 1);
    expect(m.heaps[m.heaps.length - 1]).toBe(0);
    expect(m.strokes).toHaveLength(1);
    expect(total()).toBeCloseTo(before);
    // The control sweeps on and turns round at the end of the bed.
    m.place(0, 1);
    m.facing = -1;
    m.sweep();
    expect(m.col).toBe(1);
    // A billet cannot be set on an uneven bed.
    expect(m.drop()).toBe('none');
    m.carry(0.9);
    expect(m.x).toBe(0.5);
  });

  it('puts the rake away once the bed is flat', () => {
    const m = new RakeModel(deal().public as RakePublic);
    rakeFlat(m);
    const strokes = m.strokes.length;
    const col = m.col;
    m.place(0, 0);
    m.moveTo(m.heaps.length - 1);
    m.lift(-0.5);
    expect(m.col).toBe(col);
    expect(m.strokes).toHaveLength(strokes);
    expect(m.flat).toBe(true);
  });

  it('spends a billet dropped off the glow, bears the spares, and loses the hearth past them', () => {
    const puzzle = deal(3);
    const m = new RakeModel(puzzle.public as RakePublic);
    rakeFlat(m);
    const miss = () => {
      m.tick(m.pub.dropGapS + 0.1);
      m.carry(m.glow > 0.5 ? 0 : 1);
      return m.drop();
    };
    expect(miss()).toBe('miss');
    // A second billet at once is too soon.
    m.carry(m.glow + m.pub.glowFrac / 2);
    expect(m.drop()).toBe('wait');
    expect(miss()).toBe('miss');
    expect(m.missed).toBe(m.pub.spares);
    const borne = new RakeModel(puzzle.public as RakePublic);
    rakeFlat(borne);
    borne.tick(1);
    borne.carry(borne.glow > 0.5 ? 0 : 1);
    expect(borne.drop()).toBe('miss');
    while (!borne.done) setBillet(borne);
    expect(checkMinigame(puzzle, borne.answer())).toBe(true);
    expect(miss()).toBe('miss');
    expect(m.spent).toBe(true);
    expect(m.done).toBe(true);
    expect(m.drop()).toBe('none');
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('moves the glow as the rule does and stops at the time limit', () => {
    const m = new RakeModel(deal().public as RakePublic);
    rakeFlat(m);
    const seen: number[] = [];
    for (let t = 0; t < m.pub.glowPeriodS; t += 0.1) {
      m.tick(0.1);
      seen.push(m.glow);
      expect(m.glow).toBeCloseTo(glowStartAt(m.pub, m.elapsed));
    }
    // In one period it travels the whole bed.
    expect(Math.min(...seen)).toBeLessThan(0.05);
    expect(Math.max(...seen)).toBeGreaterThan(1 - m.pub.glowFrac - 0.05);
    for (let t = 0; t < m.pub.timeLimitS; t += 0.5) m.tick(0.5);
    expect(m.late).toBe(true);
    expect(m.drop()).toBe('none');
  });
});
