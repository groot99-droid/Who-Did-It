// BUILDER-OWNED (docs/minigames/README.md): the `well` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import {
  WELL_BANDS,
  generateMinigame,
  mulberry32,
  stationOutcome,
  type MinigameBases,
} from '@wdi/shared/rules';
import type { WellPublic } from '@wdi/shared/rules';
import { STATION_COPY } from '../../ui/copy/stations';
import { FALL_S, NO_WORD_S, SETTLE_S, WellModel } from './well';

const bases: MinigameBases = balance.minigames;
const spec = balance.minigames.well;
const deal = (seed = 4) => generateMinigame('well', 1, mulberry32(seed), bases);

/** Ticks the model in small steps for `s` seconds; the record it sent on the way, if any. */
function run(m: WellModel, s: number) {
  let sent: { moves: number[] } | null = null;
  for (let t = 0; t < s - 1e-9; t += 0.02) sent = m.tick(0.02) ?? sent;
  return sent;
}

describe('the well widget', () => {
  it("draws the owner's five bands as wide as the server's shares, in the server's order", () => {
    const m = new WellModel(deal().public as WellPublic);
    expect(m.arcs.map((a) => a.band)).toEqual([...WELL_BANDS]);
    expect(m.arcs.map((a) => Math.round((a.to - a.from) * 100))).toEqual([10, 20, 20, 25, 25]);
    expect(m.arcs.map((a) => a.chance)).toEqual(WELL_BANDS.map((b) => spec.bands[b]));
    expect(m.arcs[0]!.from).toBe(0);
    expect(m.arcs[4]!.to).toBeCloseTo(1);
    for (let i = 1; i < 5; i++) expect(m.arcs[i]!.from).toBeCloseTo(m.arcs[i - 1]!.to);
    // Every band has the line its seat reads.
    for (const b of WELL_BANDS) expect(STATION_COPY[`well.${b}`]).toBeTruthy();
  });

  it('sends nothing until the coin is dropped, then the one record the rule reads to the end', () => {
    const puzzle = deal();
    const m = new WellModel(puzzle.public as WellPublic);
    expect(m.sent).toBe(false);
    expect(run(m, 5)).toBeNull();
    expect(m.phase).toBe('hand');
    expect(m.drop()).toBeNull();
    expect(m.phase).toBe('fall');
    // A second drop is no drop.
    expect(m.drop()).toBeNull();
    // The record goes out at the drop, with the first tick after it, once (A621: the dialog holds for the needle).
    const sent = m.tick(0.02);
    expect(sent).toEqual({ moves: [0] });
    expect(m.sent).toBe(true);
    expect(run(m, FALL_S + 0.05)).toBeNull();
    expect(m.phase).toBe('spin');
    expect(m.fall).toBe(1);
    expect(run(m, spec.spinS)).toBeNull();
    expect(stationOutcome('well', puzzle.solution, sent!.moves)?.done).toBe(true);
  });

  it('knows no band while the needle swings, and settles on the band the server names', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const puzzle = deal(seed);
      const m = new WellModel(puzzle.public as WellPublic);
      m.drop();
      const sent = run(m, spec.spinS);
      expect(m.band).toBeNull();
      expect(m.phase).toBe('spin');
      expect(m.needle).toBeGreaterThanOrEqual(0);
      expect(m.needle).toBeLessThanOrEqual(1);
      const end = stationOutcome('well', puzzle.solution, sent!.moves)!;
      m.reveal({ done: true, won: end.payoutMult > 0, reveal: end.reveal });
      expect(m.phase).toBe('settle');
      run(m, SETTLE_S + 0.05);
      expect(m.phase).toBe('rest');
      const band = (end.reveal as { band: string }).band;
      expect(m.band).toBe(band);
      const arc = m.arcs.find((a) => a.band === band)!;
      expect(m.needle).toBeGreaterThan(arc.from);
      expect(m.needle).toBeLessThan(arc.to);
      expect(m.canDrop).toBe(false);
    }
  });

  it('swings the same whatever was rolled: the needle before the word is a function of time only', () => {
    const trace = (seed: number) => {
      const m = new WellModel(deal(seed).public as WellPublic);
      m.drop();
      const out: number[] = [];
      for (let i = 0; i < 100; i++) {
        m.tick(0.02);
        out.push(m.needle);
      }
      return out;
    };
    expect(trace(1)).toEqual(trace(2));
    expect(trace(1)).toEqual(trace(17));
  });

  it('reduced motion: no fall and no swing; the record goes at once and the needle fades in on its band', () => {
    const puzzle = deal();
    const m = new WellModel(puzzle.public as WellPublic, true);
    const sent = m.drop();
    expect(sent).toEqual({ moves: [0] });
    expect(m.fall).toBe(1);
    expect(m.needleAlpha).toBe(0);
    run(m, 1);
    expect(m.needleAlpha).toBe(0);
    const end = stationOutcome('well', puzzle.solution, sent!.moves)!;
    m.reveal({ done: true, won: false, reveal: end.reveal });
    expect(m.phase).toBe('rest');
    const at = m.needle;
    expect(at).toBe(m.restOf(m.band));
    m.tick(0.1);
    expect(m.needleAlpha).toBeGreaterThan(0);
    expect(m.needleAlpha).toBeLessThan(1);
    run(m, 1);
    expect(m.needleAlpha).toBe(1);
    expect(m.needle).toBe(at);
  });

  it('takes the coin back in hand when no word comes, and reads a word with no band as no band', () => {
    const m = new WellModel(deal().public as WellPublic);
    m.drop();
    run(m, spec.spinS);
    expect(m.sent).toBe(true);
    run(m, NO_WORD_S + 0.1);
    expect(m.phase).toBe('hand');
    expect(m.sent).toBe(false);
    expect(m.canDrop).toBe(true);
    m.drop();
    run(m, 1);
    m.reveal({ done: false, won: false });
    expect(m.phase).toBe('spin');
    m.reveal({ done: true, won: false, reveal: { band: 'jackpot' } });
    expect(m.band).toBeNull();
    // The word came a second into the spin: the needle swings the spin out before it comes down.
    run(m, spec.spinS + 0.05);
    expect(m.needle).toBe(0);
    expect(m.canDrop).toBe(false);
  });

  it('keeps an early word to itself until the spin is up, and tells the dialog how long to hold', () => {
    const puzzle = deal();
    const m = new WellModel(puzzle.public as WellPublic);
    m.drop();
    const sent = m.tick(0.02)!;
    expect(m.restInS).toBe(0);
    const end = stationOutcome('well', puzzle.solution, sent.moves)!;
    m.reveal({ done: true, won: end.payoutMult > 0, reveal: end.reveal });
    // Still falling, then swinging: the hold is what is left of the spin.
    expect(m.phase).toBe('fall');
    expect(m.restInS).toBeCloseTo(spec.spinS - 0.02, 5);
    run(m, 1);
    expect(m.phase).toBe('spin');
    expect(m.restInS).toBeCloseTo(spec.spinS - 1.02, 5);
    run(m, spec.spinS - SETTLE_S - 1.02 + 0.05);
    expect(m.phase).toBe('settle');
    run(m, SETTLE_S);
    expect(m.phase).toBe('rest');
    expect(m.restInS).toBe(0);
    expect(m.needle).toBe(m.restOf(m.band));
  });
});
