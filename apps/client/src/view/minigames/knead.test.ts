// BUILDER-OWNED (docs/minigames/README.md): the `knead` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { KneadPublic } from '@wdi/shared/rules';
import { KneadModel } from './knead';

const bases: MinigameBases = balance.minigames;
const b = balance.minigames.knead;
const deal = (difficulty = 2, seed = 4) => generateMinigame('knead', difficulty, mulberry32(seed), bases);
const DT = 0.01;

/** Holds the dough for `s` seconds and lets go. */
function push(m: KneadModel, s: number) {
  m.press();
  for (let t = 0; t < s - 1e-9; t += DT) m.tick(DT);
  return m.release();
}

/** A push of `share` of the ring. */
const pushShare = (m: KneadModel, share: number) => push(m, share * m.pub.ringS);
const inGreen = (m: KneadModel) => (m.zoneFrom + m.zoneTo) / 2;
const justOff = (m: KneadModel) => m.zoneFrom - m.pub.margin / 2;
const wrong = (m: KneadModel) => (m.foldWay + 1) % 4;

/** A good cycle: a push to the middle of the green, a breath, the fold the dough shows. */
function cycle(m: KneadModel) {
  const pushed = pushShare(m, inGreen(m));
  m.tick(0.2);
  return [pushed, m.fold(m.foldWay)];
}

describe('the knead widget', () => {
  it('plays the board it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const puzzle = deal(d, seed);
        const m = new KneadModel(puzzle.public as KneadPublic);
        expect(checkMinigame(puzzle, m.answer())).toBe(false);
        while (!m.done) {
          expect(cycle(m)).toEqual(['good', 'good']);
          m.tick(0.1);
        }
        expect(m.won).toBe(true);
        expect(m.phase).toBe('won');
        expect(m.smooth).toBe(m.pub.goal);
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(m.answer())))).toBe(true);
      }
  });

  it('is two beats, push then fold, and keeps to them', () => {
    const m = new KneadModel(deal().public as KneadPublic);
    expect(m.phase).toBe('push');
    // A fold with no push waiting does nothing.
    expect(m.fold(m.foldWay)).toBe('none');
    m.press();
    expect(m.phase).toBe('hold');
    expect(m.fold(m.foldWay)).toBe('none');
    for (let t = 0; t < inGreen(m) * m.pub.ringS; t += DT) m.tick(DT);
    expect(m.ready).toBe(true);
    expect(m.release()).toBe('good');
    expect(m.phase).toBe('fold');
    // No second push while the dough waits to be folded; the push is not lost.
    m.press();
    expect(m.phase).toBe('fold');
    expect(m.smooth).toBe(0);
    expect(m.fold(m.foldWay)).toBe('good');
    expect(m.smooth).toBe(m.pub.goodGain);
    expect(m.lastGain).toBe(m.pub.goodGain);
    expect(m.phase).toBe('push');
    expect(m.strokes).toHaveLength(1);
  });

  it('adds only a little for a push just off the green, and nothing is lost', () => {
    const m = new KneadModel(deal(3).public as KneadPublic);
    expect(pushShare(m, justOff(m))).toBe('poor');
    expect(m.ready).toBe(false);
    expect(m.fold(m.foldWay)).toBe('poor');
    expect(m.smooth).toBe(m.pub.poorGain);
    expect(m.tears).toBe(0);
    // Poor cycles alone get there, with no clock to stop them.
    for (let i = 0; i < 200 && !m.done; i++) {
      m.tick(5);
      expect(pushShare(m, justOff(m))).toBe('poor');
      m.fold(m.foldWay);
    }
    expect(m.won).toBe(true);
    expect(m.tears).toBe(0);
  });

  it('tears on a push let go too soon, one held too long and a fold the wrong way', () => {
    const puzzle = deal(2);
    const m = new KneadModel(puzzle.public as KneadPublic);
    expect(push(m, 0.05)).toBe('rushed');
    expect(m.tears).toBe(1);
    expect(m.phase).toBe('push');
    m.tick(0.1);
    // Held to the end of the ring, it lets go by itself and has gone tough.
    m.press();
    for (let t = 0; t < b.ringS + 0.3 && m.phase === 'hold'; t += DT) m.tick(DT);
    expect(m.last).toBe('tough');
    expect(m.tears).toBe(2);
    expect(m.phase).toBe('push');
    expect(m.done).toBe(false);
    // Two tears are borne: the dough is still kneadable.
    const borne = new KneadModel(puzzle.public as KneadPublic);
    push(borne, 0.05);
    push(borne, 0.05);
    while (!borne.done) cycle(borne);
    expect(checkMinigame(puzzle, borne.answer())).toBe(true);
    // A wrong fold is the third and spoils it; the hands do nothing after.
    pushShare(m, inGreen(m));
    expect(m.fold(wrong(m))).toBe('misfold');
    expect(m.tears).toBe(3);
    expect(m.spoiled).toBe(true);
    expect(m.phase).toBe('spoiled');
    m.press();
    expect(m.phase).toBe('spoiled');
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('adds nothing for a wrong fold, and the next cycle has its own green and fold', () => {
    const m = new KneadModel(deal(4, 9).public as KneadPublic);
    const first = [m.zoneFrom, m.foldWay];
    pushShare(m, inGreen(m));
    expect(m.fold(wrong(m))).toBe('misfold');
    expect(m.smooth).toBe(0);
    expect(m.state.n).toBe(1);
    expect([m.zoneFrom, m.foldWay]).not.toEqual(first);
  });

  it('has no clock: any wait is fine, and the ring only runs while the dough is held', () => {
    const m = new KneadModel(deal().public as KneadPublic);
    m.tick(500);
    expect(m.done).toBe(false);
    expect(m.phase).toBe('push');
    expect(m.ring).toBe(0);
    expect(cycle(m)).toEqual(['good', 'good']);
    expect(m.ring).toBe(0);
  });
});
