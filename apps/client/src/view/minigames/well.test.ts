// BUILDER-OWNED (docs/minigames/README.md): the `well` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { generateMinigame, mulberry32, stationOutcome, type MinigameBases } from '@wdi/shared/rules';
import type { WellPublic } from '@wdi/shared/rules';
import { WellModel } from './well';

const bases: MinigameBases = balance.minigames;

describe('the well widget (placeholder)', () => {
  it('sends a record the rule reads to the end', () => {
    const puzzle = generateMinigame('well', 1, mulberry32(4), bases);
    const model = new WellModel(puzzle.public as WellPublic);
    expect(model.sent).toBe(false);
    const { moves } = model.act();
    expect(stationOutcome('well', puzzle.solution, moves)?.done).toBe(true);
  });
});
