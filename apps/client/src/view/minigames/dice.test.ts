// BUILDER-OWNED (docs/minigames/README.md): the `dice` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { generateMinigame, mulberry32, stationOutcome, type MinigameBases } from '@wdi/shared/rules';
import type { DicePublic } from '@wdi/shared/rules';
import { DiceModel } from './dice';

const bases: MinigameBases = balance.minigames;

describe('the dice widget (placeholder)', () => {
  it('sends a record the rule reads to the end', () => {
    const puzzle = generateMinigame('dice', 1, mulberry32(4), bases);
    const model = new DiceModel(puzzle.public as DicePublic);
    expect(model.sent).toBe(false);
    const { moves } = model.act();
    expect(stationOutcome('dice', puzzle.solution, moves)?.done).toBe(true);
  });
});
