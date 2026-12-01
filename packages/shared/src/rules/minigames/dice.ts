// Tavern dice (GDD 3.35, A620): the `dice` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/dice.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The five exports below keep their names and signatures; the types are the builder's to reshape.
//
// A WAGER kind. The server draws every die when the board opens and keeps them (`solution`); the client is sent only
// `public`. The record is the seat's choices: `moves[0]` is the index of the stake it lays (the server takes the
// stake from the purse when that move arrives, before anything is shown), the rest are the game's own moves.
// `outcome` reads a record and says what it has turned up so far and, once the game is over, what multiple of the
// stake comes back. It must be a pure function of (solution, moves): the server calls it again with each longer
// record, and only ever accepts a record that extends the last one.
//
// PLACEHOLDER (phase 1): one throw each, the higher total wins, a tie is a push. Moves: [stake, 0]. The real game
// uses `rerolls` (hold dice and throw again) and `payoutBig`.
import type { DiceBases } from './bases';
import { type KindBoard, type MovesAnswer, type Rng, type ServedStep, movesOf, pick } from './util';

/** What the seat's client receives: nothing of the throw. */
export interface DicePublic {
  stakes: number[];
  dice: number;
  sides: number;
  rerolls: number;
  boardS: number;
}
/** What the server keeps: every die of the game, drawn when the board opened. */
export interface DiceSolution {
  stakes: number[];
  mine: number[];
  house: number[];
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
export type DiceAnswer = MovesAnswer;
/** What a finished record shows the seat. */
export interface DiceReveal {
  mine: number[];
  house: number[];
  result: 'win' | 'push' | 'loss';
}

const sum = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0);

export function generate(_difficulty: number, rng: Rng, b: DiceBases): KindBoard<DicePublic, DiceSolution> {
  const roll = () => Array.from({ length: b.dice }, () => 1 + pick(rng, b.sides));
  const pub: DicePublic = {
    stakes: [...b.stakes],
    dice: b.dice,
    sides: b.sides,
    rerolls: b.rerolls,
    boardS: b.boardS,
  };
  const solution: DiceSolution = {
    stakes: [...b.stakes],
    mine: roll(),
    house: roll(),
    payoutWin: b.payoutWin,
    payoutBig: b.payoutBig,
    payoutPush: b.payoutPush,
  };
  return { public: pub, solution };
}

/** Reads a record of moves; null for one that is not a play of this board. */
export function outcome(s: DiceSolution, moves: readonly number[]): ServedStep | null {
  if (moves.length === 0 || moves.length > 2) return null;
  if (!Number.isInteger(moves[0]) || moves[0]! < 0 || moves[0]! >= s.stakes.length) return null;
  if (moves.length === 1) return { done: false, reveal: {}, payoutMult: 0 };
  if (moves[1] !== 0) return null;
  const mine = sum(s.mine);
  const house = sum(s.house);
  const result = mine > house ? 'win' : mine === house ? 'push' : 'loss';
  const reveal: DiceReveal = { mine: [...s.mine], house: [...s.house], result };
  return {
    done: true,
    reveal,
    payoutMult: result === 'win' ? s.payoutWin : result === 'push' ? s.payoutPush : 0,
  };
}

/** Whether the answer is a finished play of this board (won or lost: the purse is `outcome`'s business). */
export function check(s: DiceSolution, answer: unknown): boolean {
  const moves = movesOf(answer);
  return moves !== null && outcome(s, moves)?.done === true;
}

/** A finished record for the board at the smallest stake: the contract test, the dev hook and the bots play it. */
export function solve(_s: DiceSolution): DiceAnswer {
  return { moves: [0, 0] };
}
