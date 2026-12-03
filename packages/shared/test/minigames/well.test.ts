// BUILDER-OWNED (docs/minigames/README.md): the `well` kind's own rule tests. The shared contract every kind keeps,
// and the owner's table (the price, the five shares), are in `packages/shared/test/minigameKinds.test.ts`, which the
// builder does not edit. The rule is the owner's and complete; these hold what the widget leans on.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import { WELL_BANDS, check, generate, outcome, solve } from '../../src/rules/minigames/well';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.well;

describe('the well kind', () => {
  it('accepts the right record for its own board and nothing else', () => {
    const board = generate(1, mulberry32(3), b);
    expect(check(board.solution, solve(board.solution))).toBe(true);
    expect(check(board.solution, {})).toBe(false);
    expect(check(board.solution, { moves: [] })).toBe(false);
    expect(check(board.solution, { moves: [1] })).toBe(false);
    expect(check(board.solution, { moves: [0, 0] })).toBe(false);
  });

  it('sends the meter its five bands in order with their shares and the spin, and never the roll', () => {
    const board = generate(1, mulberry32(3), b);
    expect(board.public.bands.map((x) => x.band)).toEqual([...WELL_BANDS]);
    expect(board.public.bands.map((x) => x.chance)).toEqual(WELL_BANDS.map((name) => b.bands[name]));
    expect(board.public.spinS).toBe(b.spinS);
    expect(Object.keys(board.public).sort()).toEqual(['bands', 'price', 'spinS']);
    expect(JSON.stringify(board.public)).not.toContain('findDraw');
  });

  it('names the band only once the coin has dropped', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { solution } = generate(1, mulberry32(seed), b);
      expect(outcome(solution, [])).toBeNull();
      expect(outcome(solution, [0])).toEqual({
        done: true,
        reveal: { band: solution.band },
        payoutMult: solution.band === 'coinBack' ? 1 : 0,
      });
    }
  });
});
