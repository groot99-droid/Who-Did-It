// BUILDER-OWNED (docs/minigames/README.md): the `knead` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { KneadPublic } from '@wdi/shared/rules';
import { KneadModel, foldBack } from './knead';

const bases: MinigameBases = balance.minigames;
const b = balance.minigames.knead;
const deal = (difficulty = 2, seed = 4) => generateMinigame('knead', difficulty, mulberry32(seed), bases);
const DT = 0.02;

/** Holds a push for `s` seconds and lets go. */
function push(m: KneadModel, s: number) {
  m.press();
  for (let t = 0; t < s - 1e-9; t += DT) m.tick(DT);
  return m.release();
}

/** A good stroke: a push to the middle of the window, a breath, the fold back. */
function stroke(m: KneadModel) {
  const pushed = push(m, (m.opens + m.closes) / 2);
  m.tick(0.2);
  return [pushed, m.fold(foldBack(m.side))];
}

describe('the knead widget', () => {
  it('plays the board it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const puzzle = deal(d, seed);
        const m = new KneadModel(puzzle.public as KneadPublic);
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        while (!m.done) {
          expect(stroke(m)).toEqual(['ready', 'folded']);
          m.tick(0.1);
        }
        expect(m.kneaded).toBe(true);
        expect(m.strokes).toHaveLength(m.pub.folds);
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(m.answer())))).toBe(true);
      }
  });

  it('tears on a rushed push, and a dough torn past what it bears is a record the rule refuses', () => {
    const puzzle = deal();
    const m = new KneadModel(puzzle.public as KneadPublic);
    for (let i = 0; i < b.maxTears; i++) {
      expect(push(m, b.tearBelowS - 0.1)).toBe('tear');
      m.tick(0.1);
    }
    expect(m.tears).toBe(b.maxTears);
    expect(m.done).toBe(false);
    // Still kneadable: the tears are borne.
    const borne = new KneadModel(puzzle.public as KneadPublic);
    for (let i = 0; i < b.maxTears; i++) push(borne, 0.1);
    while (!borne.done) stroke(borne);
    expect(checkMinigame(puzzle, borne.answer())).toBe(true);
    // One more and it is spoiled; the hands do nothing after.
    expect(push(m, 0.1)).toBe('tear');
    expect(m.torn).toBe(true);
    expect(m.done).toBe(true);
    m.press();
    expect(m.pushing).toBe(false);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('gives nothing for a short push, a slack one or a fold the wrong way, and lets the stroke start again', () => {
    const puzzle = deal(3);
    const m = new KneadModel(puzzle.public as KneadPublic);
    expect(push(m, b.tearBelowS + 0.04)).toBe('short');
    expect(m.awaitingFold).toBe(false);
    expect(m.fold(foldBack(m.side))).toBe('none');
    m.tick(0.1);
    expect(push(m, m.closes + 0.2)).toBe('slack');
    m.tick(0.1);
    expect(push(m, (m.opens + m.closes) / 2)).toBe('ready');
    expect(m.held).toBeGreaterThan(0);
    expect(m.fold(m.side)).toBe('misfold');
    expect(m.folded).toBe(0);
    expect(m.tears).toBe(0);
    // A flap left unfolded springs back when the hand comes down again.
    m.tick(0.1);
    expect(push(m, (m.opens + m.closes) / 2)).toBe('ready');
    m.tick(0.1);
    m.press();
    expect(m.awaitingFold).toBe(false);
    for (let t = 0; t < (m.opens + m.closes) / 2; t += DT) m.tick(DT);
    expect(m.ready).toBe(true);
    expect(m.release()).toBe('ready');
    expect(m.fold(foldBack(m.side))).toBe('folded');
    expect(m.folded).toBe(1);
    while (!m.done) stroke(m);
    expect(checkMinigame(puzzle, m.answer())).toBe(true);
  });

  it('lets a push held far too long go slack by itself, and stops at the time limit', () => {
    const puzzle = deal();
    const m = new KneadModel(puzzle.public as KneadPublic);
    m.press();
    for (let t = 0; t < 4 && m.pushing; t += DT) m.tick(DT);
    expect(m.pushing).toBe(false);
    expect(m.last).toBe('slack');
    m.press();
    for (let t = 0; t < b.timeLimitS + 1; t += 0.05) m.tick(0.05);
    expect(m.late).toBe(true);
    expect(m.done).toBe(true);
    expect(m.pushing).toBe(false);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });
});
