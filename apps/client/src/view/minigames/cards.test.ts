// BUILDER-OWNED (docs/minigames/README.md): the `cards` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { generateMinigame, mulberry32, stationOutcome, type MinigameBases } from '@wdi/shared/rules';
import type { CardsPublic, CardsReveal } from '@wdi/shared/rules';
import { CardsModel, DECK, cardName, cardX } from './cards';
import { ART_W } from './draw';
import type { MiniGameEnd } from './registry';

const bases: MinigameBases = balance.minigames;
const spec = balance.minigames.cards;

/** A table and a stand-in for the server: it reads a sent record as `Stations.ts` does and answers the model. */
function table(seed = 4, difficulty = 1) {
  const puzzle = generateMinigame('cards', difficulty, mulberry32(seed), bases);
  const model = new CardsModel(puzzle.public as CardsPublic);
  let read: number[] = [];
  const serve = (answer: { moves: number[] } | null): MiniGameEnd | null => {
    if (!answer) return null;
    const { moves } = answer;
    const grows = moves.length > read.length && read.every((m, i) => moves[i] === m);
    const step = grows ? stationOutcome('cards', puzzle.solution, moves) : null;
    if (!step) return null;
    read = moves;
    const end = { done: step.done, won: step.payoutMult > 0, reveal: step.reveal };
    model.told(end);
    return end;
  };
  return { puzzle, model, serve };
}

/** The first seed whose deal is (or is not) a natural. */
function seedWhere(natural: boolean): number {
  for (let seed = 1; seed < 500; seed++) {
    const { model, serve } = table(seed);
    serve(model.turn());
    if (model.last!.natural === natural) return seed;
  }
  throw new Error('no such deal');
}

describe('the cards widget', () => {
  it('lays the stake it was set to and shows two cards and one of the house only when the server says so', () => {
    const { model, serve } = table(seedWhere(false));
    expect(model.phase).toBe('stake');
    model.chooseStake(1);
    expect(model.stakeScrip).toBe(spec.stakes[1]);
    const sent = model.turn()!;
    expect(sent.moves).toEqual([1]);
    expect(model.phase).toBe('wait');
    expect(model.last).toBeNull();
    expect(model.turn()).toBeNull();
    expect(model.stand()).toBeNull();
    const before = model.last;
    expect(before).toBeNull();
    const end = serve(sent)!;
    expect(end.done).toBe(false);
    expect(model.phase).toBe('play');
    expect(model.last!.mine).toHaveLength(2);
    // Of the house, one card: the other is a back until the last word.
    expect(model.last!.house).toHaveLength(1);
    model.chooseStake(0);
    expect(model.stake).toBe(1);
  });

  it('counts the cards a word turned, so each slides in once', () => {
    const { model } = table();
    const deal = { mine: [1, 2], house: [3] } as CardsReveal;
    model.turn();
    expect(model.told({ done: false, won: false, reveal: deal })).toBe(2);
    model.turn();
    expect(model.told({ done: false, won: false, reveal: { ...deal, mine: [1, 2, 9] } })).toBe(1);
    model.stand();
    expect(model.told({ done: true, won: false, reveal: { ...deal, mine: [1, 2, 9], house: [3, 4] } })).toBe(
      0,
    );
    expect(model.answer().moves).toEqual([0, 1, 0]);
  });

  it('plays hands to their end: every record extends the last and the last word names the result', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 120; seed++) {
      const { model, serve } = table(seed, 1 + (seed % 5));
      model.chooseStake(seed % spec.stakes.length);
      let end = serve(model.turn())!;
      let sends = 1;
      while (!end.done) {
        // A hand that turns cards to 16 and stands; a natural can only be shown.
        const sent = model.natural || model.last!.total >= 16 + (seed % 3) ? model.stand() : model.turn();
        end = serve(sent)!;
        expect(end, `seed ${seed}`).not.toBeNull();
        sends++;
      }
      expect(sends).toBeLessThanOrEqual(2 + spec.maxHits);
      expect(model.phase).toBe('done');
      const r = model.end!.reveal as CardsReveal;
      expect(r.house.length).toBeGreaterThanOrEqual(2);
      seen.add(r.result!);
      // A finished table sends nothing more.
      expect(model.turn()).toBeNull();
      expect(model.stand()).toBeNull();
    }
    expect([...seen].sort()).toEqual(['big', 'loss', 'push', 'win']);
  });

  it('a natural can only be shown, never hit', () => {
    const { model, serve } = table(seedWhere(true));
    serve(model.turn());
    expect(model.natural).toBe(true);
    expect(model.turn()).toBeNull();
    const end = serve(model.stand())!;
    expect(end.done).toBe(true);
    expect(['big', 'push']).toContain((end.reveal as CardsReveal).result);
  });

  it('forgets a record that got no word back, and shows no card it was not told', () => {
    const { model, serve } = table(seedWhere(false));
    model.chooseStake(2);
    model.turn();
    model.unlock();
    expect(model.phase).toBe('stake');
    expect(model.last).toBeNull();
    model.chooseStake(0);
    serve(model.turn());
    expect(model.answer().moves).toEqual([0]);
    // Once the stake is laid a record is never forgotten: the controls wait for the server's word.
    const sent = model.stand()!;
    model.unlock();
    expect(model.phase).toBe('wait');
    expect(sent.moves).toEqual([0, 0]);
    // A last word with nothing in it (the table ran out of time) ends it; the house's card stays a back.
    model.told({ done: true, won: false });
    expect(model.phase).toBe('done');
    expect(model.last!.house).toHaveLength(1);
    expect(model.last!.result).toBeUndefined();
  });

  it("reads a late word against the stake it sent, so the next record still extends the server's", () => {
    const { model, puzzle } = table(seedWhere(false));
    model.chooseStake(1);
    const sent = model.turn()!;
    model.unlock();
    const step = stationOutcome('cards', puzzle.solution, sent.moves)!;
    model.told({ done: false, won: false, reveal: step.reveal });
    expect(model.phase).toBe('play');
    expect(model.stand()!.moves).toEqual([1, 0]);
  });

  it('names a card and lays a long hand inside the stage', () => {
    expect(cardName(0)).toBe('A♠');
    expect(cardName(9 + 13)).toBe('10♥');
    expect(cardName(12 + 39)).toBe('K♣');
    for (const n of [1, 2, 4, 2 + spec.maxHits]) {
      const xs = Array.from({ length: n }, (_, i) => cardX(i, n, 8, ART_W - 8));
      expect(xs[0]).toBe(8);
      expect(xs[n - 1]! + 22).toBeLessThanOrEqual(ART_W - 8);
      // Each card shows at least its rank beside the next.
      for (let i = 1; i < n; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(18);
    }
    expect(DECK.x + DECK.w).toBeLessThanOrEqual(ART_W);
  });
});
