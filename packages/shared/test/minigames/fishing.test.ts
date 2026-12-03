// BUILDER-OWNED (docs/minigames/README.md): the `fishing` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  fishingPower,
  fishingReplay,
  generate,
  solve,
  type FishingPublic,
} from '../../src/rules/minigames/fishing';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.fishing;
const board = (d = 2, seed = 3): FishingPublic => generate(d, mulberry32(seed), b).solution;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The presses that cast into the shoal and hook the fish on cast `cast`, starting at `from`. */
function hook(p: FishingPublic, from = 0.2, cast = 0): number[] {
  const up = r3(from + ((p.shoal + p.shoalFrac / 2) / 2) * p.castPeriodS);
  return [from, up, r3(up + p.bites[cast]! + p.strikeWindowS / 2)];
}

describe('the fishing kind', () => {
  it('lands the fish with the solved record on every difficulty, inside the time', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 60; seed++) {
        const p = board(d, seed);
        const { acts } = solve(p);
        expect(check(p, { acts }), `d${d} s${seed}`).toBe(true);
        expect(acts[acts.length - 1]!).toBeLessThanOrEqual(p.timeLimitS);
        expect(fishingReplay(p, acts).good).toBe(p.reelTaps);
      }
  });

  it('refuses a bare done, an empty record, a record out of order and one that is too long', () => {
    const p = board();
    for (const junk of [
      null,
      {},
      { done: true },
      { assist: true },
      { acts: [] },
      { acts: 'x' },
      { acts: [NaN] },
    ])
      expect(check(p, junk)).toBe(false);
    const { acts } = solve(p);
    expect(check(p, { acts: [...acts].reverse() })).toBe(false);
    expect(check(p, { acts: Array.from({ length: 401 }, (_, i) => i / 100) })).toBe(false);
    expect(check(p, { acts: acts.slice(0, -1) })).toBe(false);
  });

  it("refuses another board's record", () => {
    let refused = 0;
    for (let seed = 1; seed <= 20; seed++)
      if (!check(board(2, seed + 100), solve(board(2, seed)))) refused += 1;
    expect(refused).toBeGreaterThanOrEqual(19);
  });

  it('swings the power up and back once a period', () => {
    expect(fishingPower(0, 2)).toBe(0);
    expect(fishingPower(0.5, 2)).toBeCloseTo(0.5);
    expect(fishingPower(1, 2)).toBeCloseTo(1);
    expect(fishingPower(1.5, 2)).toBeCloseTo(0.5);
    expect(fishingPower(2.5, 2)).toBeCloseTo(0.5);
  });

  it('spends a cast that lands in dead water, and gives no bite there', () => {
    const p = board();
    // Let go at once: no power, short of any shoal.
    const s = fishingReplay(p, [0.2, 0.2], 20);
    expect(s.phase).toBe('wait');
    expect(s.inShoal).toBe(false);
    const pulled = fishingReplay(p, [0.2, 0.2, 5]);
    expect([pulled.phase, pulled.cast, pulled.last]).toEqual(['idle', 1, 'dead']);
  });

  it('spends the cast on a strike before the bite and on a bite left alone', () => {
    const p = board();
    const [down, up, strike] = hook(p) as [number, number, number];
    const early = fishingReplay(p, [down, up, r3(up + p.bites[0]! - 0.3)]);
    expect([early.phase, early.cast, early.last]).toEqual(['idle', 1, 'early']);
    const gone = fishingReplay(p, [down, up], strike + p.strikeWindowS);
    expect([gone.phase, gone.cast, gone.last]).toEqual(['idle', 1, 'missed']);
    // A press just after the fish has gone is the late strike, not the next swing; a later one swings.
    const late = r3(up + p.bites[0]! + p.strikeWindowS + 0.1);
    expect(fishingReplay(p, [down, up, late]).phase).toBe('idle');
    expect(fishingReplay(p, [down, up, late + 2]).phase).toBe('swing');
  });

  it('is lost when every cast is spent', () => {
    const p = board();
    const acts: number[] = [];
    for (let c = 0; c < p.casts; c++) acts.push(1 + c * 2, 1 + c * 2, 2 + c * 2);
    const s = fishingReplay(p, acts);
    expect(s.outcome).toBe('spent');
    expect(check(p, { acts })).toBe(false);
  });

  it('hooks on a second cast with that cast’s own bite', () => {
    const p = board();
    const s = fishingReplay(p, [0.2, 0.2, 1, ...hook(p, 2, 1)]);
    expect([s.phase, s.cast]).toEqual(['reel', 1]);
  });

  it('snaps a line reeled too hard and loses a fish on a slack line', () => {
    const p = board();
    const h = hook(p);
    const hard = [...h];
    for (let i = 1; i <= 6; i++) hard.push(r3(h[2]! + i * 0.01));
    expect(fishingReplay(p, hard).outcome).toBe('snapped');
    expect(check(p, { acts: hard })).toBe(false);
    // A fish that never runs leaves the line to go slack.
    expect(fishingReplay({ ...p, runs: [] }, h, h[2]! + 4).outcome).toBe('slipped');
    expect(fishingReplay({ ...p, runs: [] }, h, h[2]! + 0.5).outcome).toBe('play');
  });

  it('counts a turn only with the tension in the band, and a turn in the band never snaps', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = board(5, seed);
      expect(p.bandLo + p.bandFrac + p.tensionPerTap).toBeLessThan(p.snapAt);
      expect(p.runCap).toBeLessThan(p.snapAt);
    }
    const p = board();
    const h = hook(p);
    const first = fishingReplay(p, [...h, r3(h[2]! + 0.01)]);
    expect([first.good, first.last]).toEqual([1, 'turn']);
    // Two more at once: the second finds the tension over the band.
    const over = fishingReplay(p, [...h, r3(h[2]! + 0.01), r3(h[2]! + 0.02), r3(h[2]! + 0.03)]);
    expect(over.good).toBeLessThan(3);
  });

  it('is lost when the time runs out, and holds a record to it', () => {
    const p = board();
    expect(fishingReplay(p, [], p.timeLimitS + 0.1).outcome).toBe('late');
    const { acts } = solve(p);
    expect(check(p, { acts: acts.map((t) => t + p.timeLimitS) })).toBe(false);
  });

  it('gets harder: a narrower shoal, a shorter strike, nibbles, more turns, a stronger fish', () => {
    const easy = board(1);
    const hard = board(5);
    expect(hard.shoalFrac).toBeLessThan(easy.shoalFrac);
    expect(hard.strikeWindowS).toBeLessThan(easy.strikeWindowS);
    expect(hard.reelTaps).toBeGreaterThan(easy.reelTaps);
    expect(hard.runPerS).toBeGreaterThan(easy.runPerS);
    expect(easy.nibbles.flat()).toHaveLength(0);
    expect(easy.strikeWindowS).toBe(b.strikeWindowS);
    expect(easy.reelTaps).toBe(b.reelTaps);
    for (let seed = 1; seed <= 40; seed++) {
      const p = board(5, seed);
      expect(p.shoal + p.shoalFrac).toBeLessThanOrEqual(1);
      p.bites.forEach((bite, c) => {
        expect(bite).toBeGreaterThanOrEqual(b.biteMinS);
        expect(bite).toBeLessThanOrEqual(b.biteMaxS);
        for (const n of p.nibbles[c]!) expect(n).toBeLessThan(bite - 0.5);
      });
    }
  });
});
