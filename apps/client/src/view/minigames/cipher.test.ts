// BUILDER-OWNED (docs/minigames/README.md): the `cipher` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { CipherPublic } from '@wdi/shared/rules';
import { CipherModel } from './cipher';

const bases: MinigameBases = balance.minigames;

describe('the cipher widget (placeholder)', () => {
  it('answers the board it was given with a record the rule accepts', () => {
    const puzzle = generateMinigame('cipher', 1, mulberry32(4), bases);
    const model = new CipherModel(puzzle.public as CipherPublic);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    while (!model.done) model.act();
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
  });
});
