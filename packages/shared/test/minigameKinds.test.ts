// The contract every station kind keeps (GDD 3.35, A620; docs/minigames/README.md). SHARED FILE: a kind's builder
// does not edit it. It reads each kind only through the registry, so it holds whatever a builder makes of the board.
import { describe, expect, it } from 'vitest';
import {
  STATION_KINDS,
  STATION_MODE,
  checkMinigame,
  generateMinigame,
  isServedKind,
  mulberry32,
  solveStation,
  stationOutcome,
  wellBand,
  wellPrice,
  type MinigameBases,
} from '../src/index';
import { TEST_STATION_BASES } from './stationBases';

const BASES: MinigameBases = {
  crates: { steps: 3, bandFrac: 0.2 },
  pour: { steps: 2, ratePerS: 0.35, bandFrac: 0.12 },
  slide: { steps: 4 },
  stoke: { stokePerTap: 0.15, ratePerS: 0.08, bandFrac: 0.18, holdS: 3 },
  tap: { steps: 3, periodS: 1.4, bandFrac: 0.18 },
  ...TEST_STATION_BASES,
};

describe.each(STATION_KINDS)('the %s kind keeps the station contract', (kind) => {
  const gen = (difficulty = 1, seed = 7) => generateMinigame(kind, difficulty, mulberry32(seed), BASES);

  it('deals the same board from the same rng', () => {
    expect(gen(2, 5)).toEqual(gen(2, 5));
    expect(gen().kind).toBe(kind);
  });

  it('accepts the solved record on every difficulty and seed, through checkMinigame', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 12; seed++) {
        const p = gen(d, seed);
        expect(checkMinigame(p, solveStation(kind, p.solution)), `${kind} d${d} s${seed}`).toBe(true);
      }
  });

  it('never accepts a bare done, an empty record or a hostile payload', () => {
    const p = gen();
    for (const junk of [
      null,
      undefined,
      true,
      'done',
      7,
      {},
      { done: true },
      { assist: true },
      [],
      { moves: 'x' },
    ])
      expect(checkMinigame(p, junk), JSON.stringify(junk)).toBe(false);
    expect(checkMinigame(p, { moves: Array.from({ length: 5000 }, () => 0) })).toBe(false);
    expect(checkMinigame(p, { marks: Array.from({ length: 5000 }, () => 0) })).toBe(false);
  });

  it('throws when its numbers are missing, as the lock-pick does', () => {
    const { [kind]: _gone, ...rest } = BASES;
    expect(() => generateMinigame(kind, 1, mulberry32(1), rest as MinigameBases)).toThrow();
  });

  it('survives a JSON round trip of what goes on the wire', () => {
    const p = gen();
    expect(JSON.parse(JSON.stringify(p.public))).toEqual(p.public);
    const answer = solveStation(kind, p.solution);
    expect(checkMinigame(p, JSON.parse(JSON.stringify(answer)))).toBe(true);
  });
});

describe('the served kinds (wagers and the well)', () => {
  const served = STATION_KINDS.filter((k) => isServedKind(k));

  it('are the dice, the cards and the well', () => {
    expect(served).toEqual(['dice', 'cards', 'well']);
    expect(STATION_MODE.well).toBe('luck');
  });

  it.each(served)(
    '%s: the solved record ends the game, and its payout is a multiple no hand can raise',
    (kind) => {
      for (let seed = 1; seed <= 40; seed++) {
        const p = generateMinigame(kind, 1, mulberry32(seed), BASES);
        const { moves } = solveStation(kind, p.solution) as { moves: number[] };
        const end = stationOutcome(kind, p.solution, moves);
        expect(end?.done).toBe(true);
        expect(end!.payoutMult).toBeGreaterThanOrEqual(0);
        // Pure: the same record reads the same.
        expect(stationOutcome(kind, p.solution, moves)).toEqual(end);
        // Every shorter record is either refused or not yet over, and pays nothing.
        for (let n = 0; n < moves.length; n++) {
          const step = stationOutcome(kind, p.solution, moves.slice(0, n));
          if (step) expect(step.done || step.payoutMult === 0).toBe(true);
        }
        expect(stationOutcome(kind, p.solution, [99, 99, 99, 99])).toBeNull();
      }
    },
  );

  it.each(served)('%s: nothing of the hidden draw is in what the client is sent', (kind) => {
    const a = generateMinigame(kind, 1, mulberry32(1), BASES);
    for (let seed = 2; seed <= 30; seed++)
      expect(generateMinigame(kind, 1, mulberry32(seed), BASES).public).toEqual(a.public);
  });

  it('a skill kind has no outcome to read', () => {
    const p = generateMinigame('darts', 1, mulberry32(1), BASES);
    expect(stationOutcome('darts', p.solution, [0])).toBeNull();
  });
});

describe("the well (the owner's table, A200)", () => {
  const b = TEST_STATION_BASES.well;

  it('costs 1 Scrip, then ten times the last price', () => {
    expect([0, 1, 2, 3].map((plays) => wellPrice(b, plays))).toEqual([1, 10, 100, 1000]);
    expect(wellPrice(b, 40)).toBe(0xffffffff);
  });

  it("reads the five bands in the owner's shares: 10, 20, 20, 25, 25 in a hundred", () => {
    const count: Record<string, number> = {};
    for (let i = 0; i < 100; i++) {
      const band = wellBand(b.bands, (i + 0.5) / 100);
      count[band] = (count[band] ?? 0) + 1;
    }
    expect(count).toEqual({ luck: 10, coinBack: 20, rareItem: 20, nothing: 25, loitering: 25 });
    expect(Object.values(b.bands).reduce((a, x) => a + x, 0)).toBeCloseTo(1);
  });

  it('gives the coin back on its band and on no other', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const p = generateMinigame('well', 1, mulberry32(seed), BASES);
      const end = stationOutcome('well', p.solution, [0])!;
      const band = (end.reveal as { band: string }).band;
      seen.add(band);
      expect(end.payoutMult).toBe(band === 'coinBack' ? 1 : 0);
    }
    expect(seen.size).toBe(5);
  });

  it('sets the price from the plays the caller counts', () => {
    const p = generateMinigame('well', 1, mulberry32(1), BASES, { plays: 2 });
    expect((p.public as { price: number }).price).toBe(100);
  });
});
