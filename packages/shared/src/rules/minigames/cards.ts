// Tavern cards (GDD 3.35, A620): the `cards` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/cards.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The five exports below keep their names and signatures; the types are the builder's to reshape.
//
// A WAGER kind, as the dice: the server draws the cards when the board opens and keeps them, `moves[0]` is the index
// of the stake the seat lays, the rest are the game's own moves, and `outcome` is a pure reading of (solution, moves)
// that the server calls again with each longer record.
//
// PLACEHOLDER (phase 1): one card each, the higher wins, a tie is a push. Moves: [stake, 0]. The real game is
// twenty-one against the house (`target`, `dealerStandsAt`, `maxHits`, a natural pays `payoutBig`): a hit is one
// move, a stand another, and each reading reveals only the cards the record has turned.
import type { CardsBases } from './bases';
import { type KindBoard, type MovesAnswer, type Rng, type ServedStep, movesOf, pick } from './util';

/** What the seat's client receives: nothing of the deck. */
export interface CardsPublic {
  stakes: number[];
  target: number;
  maxHits: number;
  boardS: number;
}
/** What the server keeps: the cards in the order they will be turned, 1 (ace) to 13 (king). */
export interface CardsSolution {
  stakes: number[];
  mine: number[];
  house: number[];
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
export type CardsAnswer = MovesAnswer;
/** What a finished record shows the seat. */
export interface CardsReveal {
  mine: number[];
  house: number[];
  result: 'win' | 'push' | 'loss';
}

export function generate(
  _difficulty: number,
  rng: Rng,
  b: CardsBases,
): KindBoard<CardsPublic, CardsSolution> {
  const pub: CardsPublic = { stakes: [...b.stakes], target: b.target, maxHits: b.maxHits, boardS: b.boardS };
  const solution: CardsSolution = {
    stakes: [...b.stakes],
    mine: [1 + pick(rng, 13)],
    house: [1 + pick(rng, 13)],
    payoutWin: b.payoutWin,
    payoutBig: b.payoutBig,
    payoutPush: b.payoutPush,
  };
  return { public: pub, solution };
}

/** Reads a record of moves; null for one that is not a play of this board. */
export function outcome(s: CardsSolution, moves: readonly number[]): ServedStep | null {
  if (moves.length === 0 || moves.length > 2) return null;
  if (!Number.isInteger(moves[0]) || moves[0]! < 0 || moves[0]! >= s.stakes.length) return null;
  if (moves.length === 1) return { done: false, reveal: {}, payoutMult: 0 };
  if (moves[1] !== 0) return null;
  const mine = s.mine[0]!;
  const house = s.house[0]!;
  const result = mine > house ? 'win' : mine === house ? 'push' : 'loss';
  const reveal: CardsReveal = { mine: [...s.mine], house: [...s.house], result };
  return {
    done: true,
    reveal,
    payoutMult: result === 'win' ? s.payoutWin : result === 'push' ? s.payoutPush : 0,
  };
}

/** Whether the answer is a finished play of this board (won or lost: the purse is `outcome`'s business). */
export function check(s: CardsSolution, answer: unknown): boolean {
  const moves = movesOf(answer);
  return moves !== null && outcome(s, moves)?.done === true;
}

/** A finished record for the board at the smallest stake: the contract test, the dev hook and the bots play it. */
export function solve(_s: CardsSolution): CardsAnswer {
  return { moves: [0, 0] };
}
