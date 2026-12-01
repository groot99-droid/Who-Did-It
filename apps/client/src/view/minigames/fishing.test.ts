// BUILDER-OWNED (docs/minigames/README.md): the `fishing` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { FishingPublic } from '@wdi/shared/rules';
import { FishingModel } from './fishing';

const bases: MinigameBases = balance.minigames;

describe('the fishing widget (placeholder)', () => {
  it('answers the board it was given with a record the rule accepts', () => {
    const puzzle = generateMinigame('fishing', 1, mulberry32(4), bases);
    const model = new FishingModel(puzzle.public as FishingPublic);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    while (!model.done) model.act();
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
  });
});
