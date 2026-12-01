// BUILDER-OWNED (docs/minigames/README.md): the `darts` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { DartsPublic } from '@wdi/shared/rules';
import { DartsModel } from './darts';

const bases: MinigameBases = balance.minigames;

describe('the darts widget (placeholder)', () => {
  it('answers the board it was given with a record the rule accepts', () => {
    const puzzle = generateMinigame('darts', 1, mulberry32(4), bases);
    const model = new DartsModel(puzzle.public as DartsPublic);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    while (!model.done) model.act();
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
  });
});
