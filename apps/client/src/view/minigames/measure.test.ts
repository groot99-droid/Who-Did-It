// BUILDER-OWNED (docs/minigames/README.md): the `measure` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { MeasurePublic } from '@wdi/shared/rules';
import { MeasureModel } from './measure';

const bases: MinigameBases = balance.minigames;

describe('the measure widget (placeholder)', () => {
  it('answers the board it was given with a record the rule accepts', () => {
    const puzzle = generateMinigame('measure', 1, mulberry32(4), bases);
    const model = new MeasureModel(puzzle.public as MeasurePublic);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    while (!model.done) model.act();
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
  });
});
