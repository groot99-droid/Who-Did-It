// BUILDER-OWNED (docs/minigames/README.md): the `safe` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { SafePublic } from '@wdi/shared/rules';
import { SafeModel } from './safe';

const bases: MinigameBases = balance.minigames;
const b = balance.minigames.safe;
const deal = (difficulty = 3, seed = 4) => generateMinigame('safe', difficulty, mulberry32(seed), bases);

/** A lock by hand: gates at 10, 30 and 5, one false gate on the first wheel. */
const lock = (): SafePublic => ({
  wheels: 3,
  numbers: 40,
  gates: [10, 30, 5],
  falseGates: [[22], [], []],
  toleranceTicks: b.toleranceTicks,
  feelTicks: b.feelTicks,
  minTurnS: b.minTurnS,
  maxAttempts: b.maxAttempts,
  timeLimitS: b.timeLimitS,
});

/** Turns `way` until the dial stands on `mark`, a mark every twentieth of a second; the results of the marks. */
function turnTo(m: SafeModel, way: 1 | -1, mark: number) {
  const seen = [];
  do {
    m.tick(0.05);
    seen.push(m.turn(way));
  } while (m.pos !== mark && !m.done && seen.length < 500);
  return seen;
}

/** Plays a lock as a careful hand does: sweep until the gate sits deep under the lever, then turn back. */
function crack(m: SafeModel): void {
  let way: 1 | -1 = 1;
  while (!m.done) {
    let guard = 0;
    // A dial that has not moved has nothing to turn back from.
    while ((m.feel !== 2 || m.turned === 0) && !m.done && guard++ < 200) {
      m.tick(0.05);
      m.turn(way);
    }
    way = way === 1 ? -1 : 1;
    m.tick(0.4);
    m.turn(way);
  }
}

describe('the safe widget', () => {
  it('feels the wheel in hand only: shallow at a false gate, deep on the true one', () => {
    const m = new SafeModel(lock());
    const felt: number[] = [];
    for (let i = 0; i < 25; i++) {
      m.tick(0.05);
      m.turn(1);
      felt.push(m.feel);
    }
    // Marks 1 to 25: the true gate at 10 (felt from 8 to 12), the false one at 22 (21 to 23).
    expect(felt.slice(6, 13)).toEqual([0, 1, 2, 2, 2, 1, 0]);
    expect(felt.slice(19, 24)).toEqual([0, 1, 1, 1, 0]);
    expect(m.stops).toHaveLength(0);
  });

  it('sets a wheel when the dial turns back on its gate, and opens on the last', () => {
    const puzzle = { kind: 'safe' as const, public: lock(), solution: lock() };
    const m = new SafeModel(lock());
    expect(turnTo(m, 1, 10).at(-1)).toBe('turn');
    expect(m.way).toBe(1);
    m.tick(0.5);
    expect(m.turn(-1)).toBe('set');
    expect(m.set).toBe(1);
    // The mark that turned back is already the next movement.
    expect(m.pos).toBe(9);
    expect(m.turned).toBe(-1);
    turnTo(m, -1, 30);
    m.tick(0.5);
    expect(m.turn(1)).toBe('set');
    turnTo(m, 1, 5);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
    m.tick(0.5);
    expect(m.turn(-1)).toBe('open');
    expect(m.state).toBe('open');
    expect(m.pos).toBe(5);
    expect(m.feel).toBe(0);
    expect(m.turn(1)).toBe('done');
    expect(m.answer().stops.map((s) => s.turn)).toEqual([10, -20, 15]);
    expect(checkMinigame(puzzle, m.answer())).toBe(true);
  });

  it('drops every wheel on a stop anywhere else, a false gate among them', () => {
    const m = new SafeModel(lock());
    turnTo(m, 1, 10);
    m.tick(0.5);
    m.turn(-1);
    turnTo(m, -1, 34);
    m.tick(0.5);
    expect(m.turn(1)).toBe('drop');
    expect(m.set).toBe(0);
    turnTo(m, 1, 22);
    expect(m.feel).toBe(1);
    m.tick(0.5);
    expect(m.turn(-1)).toBe('drop');
    expect(m.stops).toHaveLength(3);
  });

  it('binds when it is turned back sooner than a hand can, and records nothing', () => {
    const m = new SafeModel(lock());
    m.tick(0.1);
    m.turn(1);
    expect(m.turn(-1)).toBe('bind');
    expect(m.pos).toBe(1);
    expect(m.stops).toHaveLength(0);
    m.tick(b.minTurnS);
    expect(m.turn(-1)).toBe('drop');
    expect(m.stops).toEqual([{ t: ms(0.1 + b.minTurnS), turn: 1 }]);
  });

  it('shuts when the time or the stops run out', () => {
    const late = new SafeModel(lock());
    late.tick(1);
    late.turn(1);
    late.tick(b.timeLimitS);
    expect(late.state).toBe('shut');
    expect(late.turn(1)).toBe('done');
    const spent = new SafeModel({ ...lock(), maxAttempts: 4 });
    let way: 1 | -1 = 1;
    for (let i = 0; i < 5; i++) {
      spent.tick(0.5);
      spent.turn(way);
      way = way === 1 ? -1 : 1;
    }
    expect(spent.stops).toHaveLength(4);
    expect(spent.state).toBe('shut');
  });

  it('cracks every dealt lock by feel alone, and the rule accepts the record', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 25; seed++) {
        const puzzle = deal(d, seed);
        const m = new SafeModel(puzzle.public as SafePublic);
        crack(m);
        expect(m.state, `d${d} s${seed}`).toBe('open');
        expect(checkMinigame(puzzle, m.answer()), `d${d} s${seed}`).toBe(true);
      }
  });

  it('agrees with the rule on any play: a hand that stops at random never tells a different story', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const puzzle = deal(1 + (seed % 5), seed);
      const m = new SafeModel(puzzle.public as SafePublic);
      const rng = mulberry32(seed * 11);
      let way: 1 | -1 = 1;
      while (!m.done) {
        const marks = 1 + Math.floor(rng() * 30);
        for (let i = 0; i < marks; i++) {
          m.tick(0.02 + rng() * 0.05);
          m.turn(way);
          // Half the time a deep seat is taken as it is felt.
          if (m.feel === 2 && rng() < 0.5) break;
        }
        way = way === 1 ? -1 : 1;
        m.tick(rng() < 0.9 ? 0.4 : 0.1);
        m.turn(way);
      }
      expect(checkMinigame(puzzle, m.answer()), `seed ${seed}`).toBe(m.state === 'open');
    }
  });
});

const ms = (t: number): number => Math.round(t * 1000) / 1000;
