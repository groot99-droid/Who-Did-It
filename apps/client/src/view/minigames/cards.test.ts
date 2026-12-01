// BUILDER-OWNED (docs/minigames/README.md): the `cards` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { generateMinigame, mulberry32, stationOutcome, type MinigameBases } from '@wdi/shared/rules';
import type { CardsPublic } from '@wdi/shared/rules';
import { CardsModel } from './cards';

const bases: MinigameBases = balance.minigames;

describe('the cards widget (placeholder)', () => {
  it('sends a record the rule reads to the end', () => {
    const puzzle = generateMinigame('cards', 1, mulberry32(4), bases);
    const model = new CardsModel(puzzle.public as CardsPublic);
    expect(model.sent).toBe(false);
    const { moves } = model.act();
    expect(stationOutcome('cards', puzzle.solution, moves)?.done).toBe(true);
  });
});
