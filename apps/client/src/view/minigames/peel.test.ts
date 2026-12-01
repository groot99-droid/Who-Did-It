// BUILDER-OWNED (docs/minigames/README.md): the `peel` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { PeelPublic } from '@wdi/shared/rules';
import { PeelModel } from './peel';

const bases: MinigameBases = balance.minigames;
const deal = (difficulty = 2, seed = 4) => generateMinigame('peel', difficulty, mulberry32(seed), bases);
const DT = 0.02;

/** Lets the oven work until `until` holds, or the board ends. */
function bake(m: PeelModel, until: () => boolean) {
  for (let i = 0; i < 5000 && !m.done && !until(); i++) m.tick(DT);
}

describe('the peel widget', () => {
  it('bakes the batch it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const puzzle = deal(d, seed);
        const m = new PeelModel(puzzle.public as PeelPublic);
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        // One loaf at a time, each at its own place: in, wait for the band, out.
        for (let slot = 0; slot < m.pub.loaves; slot++) {
          m.tick(0.4);
          m.select(slot);
          expect(m.act()).toBe('slid');
          bake(m, () => m.state(slot) === 'baked');
          expect(m.act()).toBe('baked');
        }
        expect(m.won, `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(m.answer())))).toBe(true);
      }
  });

  it('bakes several loaves at once', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const puzzle = deal(1, seed);
      const m = new PeelModel(puzzle.public as PeelPublic);
      for (let slot = 0; slot < m.pub.loaves; slot++) {
        m.tick(0.4);
        expect(m.slide(slot)).toBe('slid');
      }
      expect(m.bench).toBe(0);
      while (!m.done) {
        bake(m, () => m.inAt.some((_, slot) => m.state(slot) === 'baked'));
        const slot = m.inAt.findIndex((_, s) => m.state(s) === 'baked');
        if (slot >= 0 && m.pull(slot) === 'wait') m.tick(DT);
      }
      expect(m.won, `s${seed}`).toBe(true);
      expect(checkMinigame(puzzle, m.answer()), `s${seed}`).toBe(true);
      // Quicker than one at a time could be.
      expect(m.elapsed).toBeLessThan(m.pub.loaves * m.pub.bakeS * 0.8);
    }
  });

  it('works one place at a time: the control slides a loaf in where it is empty and pulls where it is not', () => {
    const m = new PeelModel(deal().public as PeelPublic);
    m.tick(0.5);
    expect(m.pull()).toBe('none');
    expect(m.act()).toBe('slid');
    expect(m.state(0)).toBe('pale');
    expect(m.bench).toBe(m.pub.loaves - 1);
    // The peel is busy for a moment.
    expect(m.act()).toBe('wait');
    expect(m.slide()).toBe('none');
    m.select(99);
    expect(m.selected).toBe(m.pub.loaves - 1);
    m.select(-3);
    expect(m.selected).toBe(0);
  });

  it('sends a pale loaf back to the bench, and it can go in again', () => {
    const puzzle = deal();
    const m = new PeelModel(puzzle.public as PeelPublic);
    m.tick(0.5);
    m.act(0);
    m.tick(1);
    expect(m.act(0)).toBe('pale');
    expect(m.bench).toBe(m.pub.loaves);
    expect(m.state(0)).toBe('empty');
    for (let n = 0; n < m.pub.loaves; n++) {
      m.tick(0.4);
      expect(m.act(0)).toBe('slid');
      bake(m, () => m.state(0) === 'baked');
      m.tick(0.1);
      expect(m.act(0)).toBe('baked');
    }
    expect(m.won).toBe(true);
    expect(checkMinigame(puzzle, m.answer())).toBe(true);
  });

  it('loses the batch to a loaf pulled dark', () => {
    const puzzle = deal();
    const m = new PeelModel(puzzle.public as PeelPublic);
    m.tick(0.5);
    m.act(0);
    bake(m, () => m.state(0) === 'dark');
    expect(m.act(0)).toBe('spoiled');
    expect(m.spoiled).toBe(true);
    expect(m.done).toBe(true);
    expect(m.act(1)).toBe('none');
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('loses the batch to a loaf left to burn, and stops at the time limit', () => {
    const puzzle = deal();
    const m = new PeelModel(puzzle.public as PeelPublic);
    m.tick(0.5);
    m.act(1);
    bake(m, () => false);
    expect(m.spoiled).toBe(true);
    expect(m.state(1)).toBe('burnt');
    expect(m.last).toBe('spoiled');
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
    const idle = new PeelModel(puzzle.public as PeelPublic);
    for (let t = 0; t < idle.pub.timeLimitS + 1; t += 0.5) idle.tick(0.5);
    expect(idle.late).toBe(true);
    expect(idle.act()).toBe('none');
  });
});
