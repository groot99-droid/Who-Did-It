// BUILDER-OWNED (docs/minigames/README.md): the `fishing` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import { check, generate, solve } from '../../src/rules/minigames/fishing';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.fishing;

describe('the fishing kind (placeholder)', () => {
  it('accepts the right record for its own board and nothing else', () => {
    const board = generate(1, mulberry32(3), b);
    expect(check(board.solution, solve(board.solution))).toBe(true);
    expect(check(board.solution, {})).toBe(false);
    expect(check(board.solution, { marks: [] })).toBe(false);
  });
});
