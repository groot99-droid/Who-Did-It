// BUILDER-OWNED (docs/minigames/README.md): the `measure` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  MEASURE_OP as OP,
  check,
  generate,
  measureLevel,
  measureMove,
  measureNet,
  measureReplay,
  measureStart,
  solve,
  type MeasurePublic,
} from '../../src/rules/minigames/measure';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.measure;
const board = (d = 2, seed = 3): MeasurePublic => generate(d, mulberry32(seed), b).solution;
/** The seconds a pour of `drams` takes. */
const pourS = (p: MeasurePublic, drams: number) => drams / p.capacity / p.ratePerS;

describe('the measure kind', () => {
  it('mixes the remedy with the solved record on every difficulty, inside the time', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 60; seed++) {
        const p = board(d, seed);
        const { log } = solve(p);
        expect(check(p, { log }), `d${d} s${seed}`).toBe(true);
        expect(log[log.length - 1]![0]).toBeLessThanOrEqual(p.timeLimitS);
      }
  });

  it('refuses a bare done, an empty record, a malformed one and one that is too long', () => {
    const p = board();
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { log: [] },
      { log: 'x' },
      { log: [[]] },
      { log: [[1]] },
      { log: [['a', 0, 0]] },
      { log: [[0.1, 9]] },
      { log: [[0.1, OP.jar, -1]] },
      { log: [[0.1, OP.jar, 0.5]] },
      { log: [[0.1, OP.weight, 0, 3]] },
      { log: [[0.1, OP.tip]] },
      { log: [null] },
    ])
      expect(check(p, junk), JSON.stringify(junk)).toBe(false);
    expect(check(p, { log: Array.from({ length: 401 }, (_, i) => [i / 100, OP.weight, 0, 1]) })).toBe(false);
    const { log } = solve(p);
    expect(check(p, { log: log.slice(0, -1) })).toBe(false);
    expect(check(p, { log: [...log].reverse() })).toBe(false);
    expect(check(p, { log: log.map(([t, ...rest]) => [t! + p.timeLimitS, ...rest]) })).toBe(false);
  });

  it("refuses another board's record", () => {
    for (let seed = 1; seed <= 20; seed++)
      expect(check(board(2, seed + 100), solve(board(2, seed)))).toBe(false);
  });

  it('deals a recipe the weights can stand for, from vessels that are on the shelf', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 40; seed++) {
        const p = board(d, seed);
        expect(p.capacity).toBe(18);
        expect(p.doses).toHaveLength(b.doses + Math.floor((d - 1) / 2));
        expect(p.jars.length).toBeGreaterThan(p.doses.length);
        expect(new Set(p.jars).size).toBe(p.jars.length);
        expect(new Set(p.doses.map((x) => x.jar)).size).toBe(p.doses.length);
        for (const dose of p.doses) {
          expect(dose.jar).toBeLessThan(p.jars.length);
          expect(dose.drams).toBeGreaterThanOrEqual(3);
          expect(dose.drams).toBeLessThanOrEqual(p.capacity);
        }
        // 4, 9 and 14 are the measures 1, 2, 5 and 10 make only with a weight beside the powder.
        const counter = p.doses.filter((x) => [4, 9, 14].includes(x.drams)).length;
        expect(counter).toBe(Math.floor((d - 1) / 2));
      }
    expect(board(1).toleranceFrac).toBe(b.toleranceFrac);
    expect(board(5).toleranceFrac).toBeLessThan(b.toleranceFrac);
  });

  it('reads the beam from the weights on both pans', () => {
    const p = board();
    const s = measureStart(p);
    expect(measureNet(p, s.places)).toBe(0);
    measureMove(p, s, 1, OP.weight, 2, 1);
    measureMove(p, s, 1, OP.weight, 0, 2);
    expect(measureNet(p, s.places)).toBe(4);
    expect(measureLevel(p, s)).toBe(false);
    expect(measureLevel(p, s, 4 / p.capacity)).toBe(true);
    expect(measureLevel(p, s, 4 / p.capacity + p.toleranceFrac + 0.01)).toBe(false);
  });

  it('pours only from a vessel, tips only a level pan, and keeps a vessel while its powder is on the pan', () => {
    const p = board();
    const s = measureStart(p);
    expect(measureMove(p, s, 0.1, OP.pour)).toBe(false);
    expect(measureMove(p, s, 0.2, OP.jar, 0)).toBe(true);
    expect(measureMove(p, s, 0.3, OP.stop)).toBe(false);
    expect(measureMove(p, s, 0.4, OP.pour)).toBe(true);
    expect(measureMove(p, s, 0.5, OP.weight, 0, 1)).toBe(false);
    expect(measureMove(p, s, 0.6, OP.stop)).toBe(true);
    expect(s.poured).toBeCloseTo(0.2 * p.ratePerS);
    expect(measureMove(p, s, 0.7, OP.jar, 1)).toBe(false);
    expect(measureMove(p, s, 0.8, OP.tip)).toBe(false);
    expect(measureMove(p, s, 0.9, OP.empty)).toBe(true);
    expect(s.poured).toBe(0);
    expect(measureMove(p, s, 1, OP.empty)).toBe(false);
    expect(measureMove(p, s, 1.1, OP.jar, 1)).toBe(true);
    expect(measureMove(p, s, p.timeLimitS + 1, OP.jar, 0)).toBe(false);
    expect(s.outcome).toBe('late');
  });

  it('spoils the remedy on the wrong vessel or the wrong measure, and never fills the pan past its brim', () => {
    const p = board();
    const dose = p.doses[0]!;
    const wrongJar = (dose.jar + 1) % p.jars.length;
    const solved = solve(p).log;
    const first = solved.findIndex((m) => m[1] === OP.tip);
    // The same moves from the wrong vessel.
    const swapped = solved.slice(0, first + 1).map((m) => (m[1] === OP.jar ? [m[0]!, OP.jar, wrongJar] : m));
    expect(measureReplay(p, swapped)?.outcome).toBe('spoiled');
    expect(check(p, { log: swapped })).toBe(false);
    // A level pan of a measure the card does not ask.
    const other = [3, 5, 10].find((w) => Math.abs(w - dose.drams) >= 2)!;
    const idx = p.weights.indexOf(other === 3 ? 1 : other);
    const log = [
      [0.1, OP.jar, dose.jar],
      [0.2, OP.weight, idx, 1],
    ];
    if (other === 3) log.push([0.3, OP.weight, p.weights.indexOf(2), 1]);
    log.push([1, OP.pour], [1 + pourS(p, other), OP.stop], [5, OP.tip]);
    expect(measureReplay(p, log)?.outcome).toBe('spoiled');
    const s = measureStart(p);
    measureMove(p, s, 0.1, OP.jar, 0);
    measureMove(p, s, 0.2, OP.pour);
    measureMove(p, s, 30, OP.stop);
    expect(s.poured).toBe(1);
  });

  it('lets an over-pour be emptied and poured again', () => {
    const p = board();
    const solved = solve(p).log;
    const stop = solved.findIndex((m) => m[1] === OP.stop);
    const t0 = solved[stop]![0]!;
    const again = pourS(p, p.doses[0]!.drams);
    const log = [
      ...solved.slice(0, stop),
      [t0 + 0.6, OP.stop],
      [t0 + 0.7, OP.empty],
      [t0 + 0.8, OP.pour],
      [t0 + 0.8 + again, OP.stop],
      ...solved.slice(stop + 1).map(([t, ...rest]) => [t! + 1 + again, ...rest]),
    ];
    expect(check(p, { log })).toBe(true);
  });
});
