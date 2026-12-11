// BUILDER-OWNED (docs/minigames/README.md): the `rake` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import {
  checkMinigame,
  generateMinigame,
  levelPlan,
  mulberry32,
  type MinigameBases,
} from '@wdi/shared/rules';
import type { RakePublic } from '@wdi/shared/rules';
import { RakeModel } from './rake';

const bases: MinigameBases = balance.minigames;
const deal = (difficulty = 2, seed = 4) => generateMinigame('rake', difficulty, mulberry32(seed), bases);

/** Levels the bed as a hand that has worked the numbers out would: the plan, one stroke at a time. */
function rakeFlat(m: RakeModel) {
  for (const k of levelPlan(m.heaps, m.pub.level, m.pub.depth)!) {
    if (m.phase !== 'level') break;
    m.select(k.from);
    m.setLeave(k.leave);
    expect(m.push(k.to > k.from ? 1 : -1)).toBe('ok');
  }
}

/** Slides the billet onto each glow in turn and lets it go. */
function setBillets(m: RakeModel) {
  for (const x of m.pub.spots) {
    m.carry(x);
    expect(m.lit).toBeGreaterThanOrEqual(0);
    expect(m.drop()).toBe('set');
  }
}

describe('the rake widget', () => {
  it('plays the board it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const puzzle = deal(d, seed);
        const m = new RakeModel(puzzle.public as RakePublic);
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        expect(m.phase).toBe('level');
        rakeFlat(m);
        expect(m.phase).toBe('set');
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        setBillets(m);
        expect(m.won).toBe(true);
        expect(m.done).toBe(true);
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(m.answer())))).toBe(true);
      }
  });

  it('drags only what stands above the head, loses no coal and records only strokes that moved some', () => {
    const m = new RakeModel(deal(3).public as RakePublic);
    const total = () => m.heaps.reduce((a, x) => a + x, 0);
    const before = total();
    m.select(0);
    m.setLeave(m.pub.depth);
    expect(m.moves).toBe(0);
    expect(m.push(1)).toBe('nothing');
    expect(m.push(-1)).toBe('edge');
    expect(m.strokes).toHaveLength(0);
    m.setLeave(0);
    const moved = m.moves;
    expect(m.push(1)).toBe('ok');
    expect(m.strokes).toEqual([{ from: 0, to: 1, leave: 0 }]);
    expect(m.heaps[0]).toBe(0);
    expect(m.col).toBe(1);
    expect(moved).toBe(m.pub.heaps[0]);
    expect(total()).toBe(before);
    expect(m.strokesLeft).toBe(m.pub.strokes - 1);
  });

  it('starts at the tallest column, and a billet cannot be set on an uneven bed', () => {
    const m = new RakeModel(deal(3).public as RakePublic);
    const tall = m.heaps.indexOf(Math.max(...m.heaps));
    expect(m.col).toBe(tall);
    m.turn();
    m.turn();
    expect(m.drop()).toBe('idle');
    m.carry(0.9);
    expect(m.x).toBe(0.5);
  });

  it('gives the strokes back on a restart and ends the board when they run out', () => {
    const m = new RakeModel(deal(5).public as RakePublic);
    const k = levelPlan(m.heaps, m.pub.level, m.pub.depth)![0]!;
    m.select(k.from);
    m.setLeave(k.leave);
    expect(m.push(k.to > k.from ? 1 : -1)).toBe('ok');
    expect(m.strokes.length).toBe(1);
    m.restart();
    expect(m.strokes).toHaveLength(0);
    expect(m.heaps).toEqual((deal(5).public as RakePublic).heaps);
    // Wander back and forth until the strokes are gone.
    for (let i = 0; i < 80 && !m.done; i++) {
      m.setLeave(0);
      if (m.push() !== 'ok') {
        m.turn();
        if (m.push() !== 'ok') m.select((m.col + 1) % m.heaps.length);
      }
    }
    expect(m.outOfStrokes).toBe(true);
    expect(m.lost).toBe(true);
    expect(m.push()).toBe('idle');
  });

  it('spends a billet let go off the glow, bears the spares, and loses the board past them', () => {
    const puzzle = deal(1);
    const m = new RakeModel(puzzle.public as RakePublic);
    rakeFlat(m);
    const off = [0.01, 0.99].find((v) => !m.pub.spots.some((s) => Math.abs(s - v) <= m.pub.spotHalf))!;
    m.carry(off);
    expect(m.lit).toBe(-1);
    expect(m.drop()).toBe('miss');
    expect(m.sparesLeft).toBe(m.pub.spares - 1);
    setBillets(m);
    expect(m.won).toBe(true);
    expect(checkMinigame(puzzle, m.answer())).toBe(true);
    const lost = new RakeModel(puzzle.public as RakePublic);
    rakeFlat(lost);
    for (let i = 0; i <= lost.pub.spares; i++) {
      lost.carry(off);
      lost.drop();
    }
    expect(lost.outOfBillets).toBe(true);
    expect(lost.lost).toBe(true);
    expect(checkMinigame(puzzle, lost.answer())).toBe(false);
  });

  it('jumps between the glows that still lack a billet', () => {
    const m = new RakeModel(deal(3).public as RakePublic);
    rakeFlat(m);
    m.carry(0);
    m.jump(1);
    expect(m.x).toBe(m.pub.spots[0]);
    m.drop();
    m.jump(1);
    expect(m.x).toBe(m.pub.spots[1]);
    m.jump(-1);
    expect(m.x).toBe(m.pub.spots[m.pub.spots.length - 1]);
  });
});
