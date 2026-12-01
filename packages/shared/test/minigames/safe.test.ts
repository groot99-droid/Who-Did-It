// BUILDER-OWNED (docs/minigames/README.md): the `safe` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  generate,
  safeDist,
  safeFeel,
  safeRead,
  solve,
  type SafeSolution,
} from '../../src/rules/minigames/safe';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.safe;
const deal = (difficulty = 3, seed = 3) => generate(difficulty, mulberry32(seed), b).solution;

/** A lock by hand: three wheels on forty marks, gates at 10, 30 and 5, one false gate on the first wheel. */
const lock = (): SafeSolution => ({
  wheels: 3,
  numbers: 40,
  gates: [10, 30, 5],
  falseGates: [[22], [], []],
  toleranceTicks: 1,
  feelTicks: 2,
  minTurnS: 0.3,
  maxAttempts: 60,
  timeLimitS: 60,
});
const at = (turns: number[], everyS = 1) => turns.map((turn, i) => ({ t: (i + 1) * everyS, turn }));

describe('the safe kind: the lock', () => {
  it('has one true gate a wheel and one false gate more for each level above 1', () => {
    for (let d = 1; d <= 5; d++) {
      const s = deal(d);
      expect(s.wheels).toBe(b.wheels);
      expect(s.gates).toHaveLength(b.wheels);
      expect(s.falseGates.map((f) => f.length)).toEqual(s.gates.map(() => d - 1));
    }
  });

  it('keeps every notch of a wheel apart, so no two are felt as one', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 40; seed++) {
        const s = deal(d, seed);
        s.gates.forEach((gate, w) => {
          const marks = [gate, ...s.falseGates[w]!];
          for (const m of marks) expect(Number.isInteger(m) && m >= 0 && m < s.numbers).toBe(true);
          for (let i = 0; i < marks.length; i++)
            for (let j = i + 1; j < marks.length; j++)
              expect(safeDist(marks[i]!, marks[j]!, s.numbers)).toBeGreaterThan(2 * s.feelTicks + 1);
        });
      }
  });

  it('never puts a wheel where the dial already stands: every gate has to be found', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 200; seed++) {
        const s = deal(d, seed);
        s.gates.forEach((gate, w) => {
          const stands = w === 0 ? 0 : s.gates[w - 1]!;
          expect(safeFeel(s, w, stands), `d${d} s${seed} w${w}`).not.toBe(2);
          expect(safeDist(gate, stands, s.numbers)).toBeGreaterThan(s.feelTicks + s.toleranceTicks);
        });
      }
  });

  it('draws only from its rng, and deals different locks', () => {
    expect(generate(3, mulberry32(9), b)).toEqual(generate(3, mulberry32(9), b));
    const seen = new Set(Array.from({ length: 30 }, (_, i) => deal(3, i + 1).gates.join(',')));
    expect(seen.size).toBeGreaterThan(25);
  });

  it('measures marks the short way round', () => {
    expect(safeDist(1, 39, 40)).toBe(2);
    expect(safeDist(39, 1, 40)).toBe(2);
    expect(safeDist(20, 0, 40)).toBe(20);
  });

  it('feels a true gate from afar and deep at its seat, a false gate only as a shallow notch', () => {
    const s = lock();
    expect([7, 8, 9, 10, 11, 12, 13].map((p) => safeFeel(s, 0, p))).toEqual([0, 1, 2, 2, 2, 1, 0]);
    expect([20, 21, 22, 23, 24].map((p) => safeFeel(s, 0, p))).toEqual([0, 1, 1, 1, 0]);
    // Only the wheel in hand is felt, and a set lock feels of nothing.
    expect(safeFeel(s, 1, 10)).toBe(0);
    expect(safeFeel(s, 1, 30)).toBe(2);
    expect(safeFeel(s, 3, 5)).toBe(0);
    // The gate at 0 is felt across the dial's seam.
    expect(safeFeel({ ...s, gates: [0, 30, 5] }, 0, 39)).toBe(2);
  });
});

describe('the safe kind: the replay', () => {
  it('opens to the gates dialled one way and the other', () => {
    const s = lock();
    expect(safeRead(s, at([10, -20, 15]))).toEqual({ outcome: 'open', set: 3, pos: 5 });
    // Anywhere within the tolerance sets a wheel, and a turn may go the long way round.
    expect(check(s, { stops: at([11, -22, 56]) })).toBe(true);
    // Counter-clockwise first is as good: only the stops count.
    expect(check(s, { stops: at([-30, 20, -25]) })).toBe(true);
    expect(check(s, solve(s))).toBe(true);
  });

  it('drops every wheel on a wrong stop, a false gate among them', () => {
    const s = lock();
    expect(safeRead(s, at([10, -20]))).toEqual({ outcome: 'shut', set: 2, pos: 30 });
    expect(safeRead(s, at([10, -20, 12]))).toEqual({ outcome: 'shut', set: 0, pos: 2 });
    expect(safeRead(s, at([22]))).toEqual({ outcome: 'shut', set: 0, pos: 22 });
    expect(safeRead(s, at([8]))).toMatchObject({ outcome: 'shut', set: 0 });
    // From the top again: the dial stands where it stood.
    expect(check(s, { stops: at([10, -20, 12, -32, 20, -25]) })).toBe(true);
  });

  it('refuses a movement no dial makes', () => {
    const s = lock();
    expect(check(s, { stops: at([10, -20, 15, -1]) })).toBe(false); // past the open door
    expect(check(s, { stops: at([4, 6, -20, 15]) })).toBe(false); // twice the same way is one movement
    expect(check(s, { stops: at([10, 0, -20, 15]) })).toBe(false);
    expect(check(s, { stops: at([10.5, -20.5, 15]) })).toBe(false);
    expect(check(s, { stops: at([10 + 40 * 9, -20, 15]) })).toBe(false);
    expect(check(s, { stops: at([10, -20, 15], 0.1) })).toBe(false); // faster than a hand
    expect(check(s, { stops: at([10, -20, 15], 21) })).toBe(false); // after the time
    expect(check(s, { stops: [...at([10, -20, 15])].reverse() })).toBe(false);
    const long = Array.from({ length: s.maxAttempts + 1 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    expect(safeRead(s, at(long, 0.5)).outcome).toBe('invalid');
  });

  it('refuses another lock, a bare done and a hostile payload', () => {
    const s = deal();
    expect(check(s, solve(deal(3, 4)))).toBe(false);
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { stops: [] },
      { stops: 'x' },
      { stops: [null] },
      { stops: [3] },
      { stops: [{ t: 'now', turn: 3 }] },
      { stops: [{ t: 1, turn: Infinity }] },
      { stops: [{ t: 1 }] },
      { stops: Array.from({ length: 5000 }, (_, i) => ({ t: i, turn: i % 2 ? 1 : -1 })) },
      { marks: [0] },
    ])
      expect(check(s, junk), JSON.stringify(junk)).toBe(false);
  });

  it('solves every difficulty and seed inside the time, turning back each time', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 40; seed++) {
        const s = deal(d, seed);
        const { stops } = solve(s);
        expect(stops).toHaveLength(s.wheels);
        expect(stops.every((x, i) => Math.sign(x.turn) === (i % 2 === 0 ? 1 : -1))).toBe(true);
        expect(stops.at(-1)!.t).toBeLessThanOrEqual(s.timeLimitS);
        expect(check(s, JSON.parse(JSON.stringify({ stops }))), `d${d} s${seed}`).toBe(true);
      }
  });
});
