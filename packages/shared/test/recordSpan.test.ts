// R13.1 (A630, GDD 3.35 "Anti-cheat"): the seconds a record claims, which the server holds to the clock.
import { describe, expect, it } from 'vitest';
import {
  STATION_KINDS,
  generateMinigame,
  isServedKind,
  mulberry32,
  recordSpanS,
  solveStation,
  type MinigameBases,
  type MinigamePuzzle,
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

const TIMELESS = new Set(['crates', 'slide', 'rake']);

describe('recordSpanS', () => {
  it.each(STATION_KINDS)('reads the %s record the solver writes, within its time limit', (kind) => {
    for (let seed = 1; seed <= 8; seed++) {
      const p = generateMinigame(kind, 3, mulberry32(seed), BASES);
      const span = recordSpanS(p, solveStation(kind, p.solution));
      if (isServedKind(kind) || TIMELESS.has(kind)) {
        expect(span, `${kind} s${seed}`).toBeNull();
        continue;
      }
      expect(span, `${kind} s${seed}`).toBeGreaterThan(0);
      const limit = (p.solution as { timeLimitS?: number }).timeLimitS;
      if (limit !== undefined) expect(span!).toBeLessThanOrEqual(limit + 1);
    }
  });

  it('reads the older kinds: the tap and stoke taps, the pour holds one after another, the pick trace', () => {
    const tap: MinigamePuzzle = generateMinigame('tap', 1, mulberry32(3), BASES);
    expect(recordSpanS(tap, { taps: [0.4, 1.9, 3.25] })).toBe(3.25);
    const pour = generateMinigame('pour', 1, mulberry32(3), BASES);
    expect(recordSpanS(pour, { holdsS: [1.5, 2] })).toBe(3.5);
    const stoke = generateMinigame('stoke', 1, mulberry32(3), BASES);
    // The fire has to be held for `holdS` after the first tap at the least.
    expect(recordSpanS(stoke, { taps: [0.5, 0.9] })).toBe(3.5);
    expect(recordSpanS(stoke, { taps: [0.5, 9] })).toBe(9);
    const pick = {
      ...BASES,
      lockpick: {
        pinsByTier: [3, 4, 5],
        bandFrac: 0.1,
        lowerTierBandMult: 0.5,
        snapAt: 0.9,
        minAttemptS: 0.3,
        maxAttempts: 30,
      },
    };
    const lock = generateMinigame('lockpick', 1, mulberry32(3), pick);
    expect(recordSpanS(lock, { trace: [{ t: 1 }, { t: 2.5 }] })).toBe(2.5);
    expect(
      recordSpanS(generateMinigame('crates', 1, mulberry32(3), BASES), { placed: 3, stop: 0.5 }),
    ).toBeNull();
  });

  it('reads a malformed record as zero, never throws', () => {
    for (const kind of STATION_KINDS.filter((k) => !isServedKind(k) && !TIMELESS.has(k))) {
      const p = generateMinigame(kind, 1, mulberry32(1), BASES);
      for (const junk of [null, 7, 'x', {}, { log: 'x', acts: [null], strokes: [1], stops: [{}] }])
        expect(recordSpanS(p, junk), kind).toBe(0);
    }
  });
});
