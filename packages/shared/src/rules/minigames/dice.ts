// Tavern dice (GDD 3.35, A620): the `dice` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/dice.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The five exports below keep their names and signatures; the types are the builder's to reshape.
//
// A WAGER kind. The server draws every die when the board opens and keeps them (`solution`); the client is sent only
// `public`. The record is the seat's choices: `moves[0]` is the index of the stake it lays (the server takes the
// stake from the purse when that move arrives, before anything is shown), the rest are the game's own moves.
// `outcome` reads a record and says what it has turned up so far and, once the game is over, what multiple of the
// stake comes back. It is a pure function of (solution, moves): the server calls it again with each longer record,
// and only ever accepts a record that extends the last one.
//
// THE GAME. The seat lays a stake and throws `dice` dice. Before each of its `rerolls` further throws it chooses
// which dice to hold and throws the rest again, or stands on what lies. Then the house throws to beat that hand, and
// **the house gets `houseExtra` throw more than the seat took**: standing early leaves the house few throws, throwing
// again for a better hand hands it more. That is the decision of every round.
//
//   Moves: [stake, hold, hold, ...]. A hold is a bit mask of the dice kept (bit i is die i); the mask with every bit
//   set is a stand. The game ends on a stand or with the last throw. At most 1 + `rerolls` moves.
//
//   Hands, best first (three dice): a SET (all alike), a RUN (three in a row), a PAIR (by the pair, then the odd
//   die), PIPS (the total). Within a kind the higher faces win.
//
//   The house plays one fixed book, open to anyone who cares to work it out: on each throw it keeps the dice that
//   give it the best chance of beating the seat's hand with the throws it has left (`diceHouseOdds`), and it stops as
//   soon as it has beaten it. Its dice are drawn when the board opens, like the seat's, so no hold changes a die.
//
//   Pay: a win returns `payoutWin` times the stake, a win with a set `payoutBig`, a tie `payoutPush`, a loss nothing.
//   A seat never loses more than it laid.
//
// THE HOUSE EDGE, with the maths. The game is small enough to work out whole: 6^3 = 216 hands, 8 holds, at most
// three throws. For a hand h stood on after k throws, `diceHouseOdds(h, k + houseExtra)` is the exact chance the
// house beats it (b) and ties it (t), so standing is worth  pay(h) * (1 - b - t) + payoutPush * t  (pay is 2, or 3
// for a set). The value of a hand with throws left is the larger of standing and the best hold's average over the
// 6^(dice thrown) equally likely results; the value of the game is the average over the 216 first throws. Played
// perfectly, with the numbers of `balance.json` (3 dice of 6 sides, 2 further throws, pay 2, 3 and 1), a stake of 1
// returns (the test works these out again by the same induction and holds a seeded simulation to them):
//
//   difficulty 1-2  ties are pushed             0.9479   house edge 5.21%
//                   (a plain win 24.41% at 2, a win with a set 14.13% at 3, a tie 3.59% at 1:
//                    0.4882 + 0.4239 + 0.0359 = 0.9479; the book chases the set, which the house can hardly beat)
//   difficulty 3-4  the house takes ties        0.9038   house edge 9.62%
//   difficulty 5    and only the top set (all   0.8219   house edge 17.81%
//                   sixes) pays `payoutBig`
//
// For scale, at difficulty 1: standing on every first throw returns 0.604, and throwing all three dice every time
// 0.277. The edge is the house's extra throw: with none, the seat, who sets the pace, would be ahead.
import type { DiceBases } from './bases';
import {
  type KindBoard,
  type MovesAnswer,
  type Rng,
  type ServedStep,
  extraSteps,
  movesOf,
  pick,
} from './util';

/** The four kinds of hand, best first. */
export type DiceHand = 'set' | 'run' | 'pair' | 'pips';
export type DiceResult = 'big' | 'win' | 'push' | 'loss';

/** What the seat's client receives: the table's rules, nothing of the throw. */
export interface DicePublic {
  stakes: number[];
  dice: number;
  sides: number;
  rerolls: number;
  boardS: number;
  /** The house takes this many throws more than the seat took. */
  houseExtra: number;
  /** A tie is the house's (difficulty 3 and up); otherwise the stake comes back. */
  houseTakesTies: boolean;
  /** Only the set of the highest face pays `payoutBig` (difficulty 5); otherwise any set does. */
  bigTopOnly: boolean;
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
/** What the server keeps: every die of the game, drawn when the board opened. `mine[t][i]` is die i on throw t. */
export interface DiceSolution {
  stakes: number[];
  sides: number;
  rerolls: number;
  mine: number[][];
  house: number[][];
  houseExtra: number;
  houseTakesTies: boolean;
  bigTopOnly: boolean;
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
export type DiceAnswer = MovesAnswer;
/** What a record shows the seat: its own dice as they lie, and, once the game is over, the house's throws. */
export interface DiceReveal {
  mine: number[];
  hand: DiceHand;
  /** Throws the seat has taken, and how many it may still take. */
  throws: number;
  left: number;
  /** The house's dice after each of its throws. Only in the last reveal. */
  house?: number[][];
  houseHand?: DiceHand;
  result?: DiceResult;
}

/** The most hands the rule will tabulate (5 dice of 6 sides); `generate` refuses a bigger table. */
const MAX_HANDS = 7776;
const EPS = 1e-9;

/** What kind of hand the dice make. */
export function diceHand(dice: readonly number[]): DiceHand {
  const sorted = [...dice].sort((a, b) => a - b);
  if (sorted.every((d) => d === sorted[0])) return 'set';
  if (sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1)) return 'run';
  if (sorted.some((d, i) => i > 0 && d === sorted[i - 1])) return 'pair';
  return 'pips';
}

const KIND_RANK: Record<DiceHand, number> = { set: 3, run: 2, pair: 1, pips: 0 };

/**
 * A hand as one number: the higher hand has the higher score, equal hands the same. The kind first; then the groups
 * of alike dice, the biggest group first and the higher face first among equals (so a pair is read by the pair, then
 * the odd die); a run and loose pips by their total.
 */
export function diceScore(dice: readonly number[], sides: number): number {
  const kind = diceHand(dice);
  const n = dice.length;
  let within = 0;
  if (kind === 'run' || kind === 'pips') within = dice.reduce((a, d) => a + d, 0);
  else {
    const count = new Map<number, number>();
    for (const d of dice) count.set(d, (count.get(d) ?? 0) + 1);
    const groups = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const base = (n + 1) * (sides + 1);
    for (let i = 0; i < n; i++) {
      const g = groups[i];
      within = within * base + (g ? g[1] * (sides + 1) + g[0] : 0);
    }
  }
  return KIND_RANK[kind] * base4(n, sides) + within;
}
/** A number above every `within` of `diceScore`. */
const base4 = (n: number, sides: number): number => ((n + 1) * (sides + 1)) ** n;

/** Every hand of `n` dice as an index: die i is digit i in base `sides`. */
const indexOf = (dice: readonly number[], sides: number): number =>
  dice.reduce((a, d, i) => a + (d - 1) * sides ** i, 0);
const handAt = (index: number, n: number, sides: number): number[] =>
  Array.from({ length: n }, (_, i) => 1 + (Math.floor(index / sides ** i) % sides));

/** The hand indexes a hold can lead to: the held dice stay, the others take every face. */
function results(index: number, hold: number, n: number, sides: number): number[] {
  const dice = handAt(index, n, sides);
  const free = dice.map((_, i) => i).filter((i) => (hold & (1 << i)) === 0);
  const out: number[] = [];
  for (let k = 0; k < sides ** free.length; k++) {
    let x = k;
    let at = index;
    for (const i of free) {
      at += (x % sides) * sides ** i - (dice[i]! - 1) * sides ** i;
      x = Math.floor(x / sides);
    }
    out.push(at);
  }
  return out;
}

/** The house's book against one hand: for each hand of its own and each count of throws left, hold, beat and tie. */
interface Book {
  hold: Int16Array[];
  beat: Float64Array[];
  tie: Float64Array[];
}
const SCORES = new Map<string, number[]>();
const BOOKS = new Map<string, Book>();

function scoresOf(n: number, sides: number): number[] {
  const key = `${n}/${sides}`;
  let table = SCORES.get(key);
  if (!table) {
    table = Array.from({ length: sides ** n }, (_, i) => diceScore(handAt(i, n, sides), sides));
    SCORES.set(key, table);
  }
  return table;
}

/**
 * The house's best play against a hand of score `target`, by backward induction: with no throw left a hand is what
 * it is; with throws left the house keeps the hold with the best chance to beat the target (a tie counts for a win
 * where the house takes ties and for half one where the stake is pushed), the fuller hold among equals. Tabulated
 * once per target and kept: the table is a pure function of its key.
 */
function bookOf(n: number, sides: number, target: number, takesTies: boolean, maxLeft: number): Book {
  const key = `${n}/${sides}/${target}/${takesTies ? 1 : 0}`;
  let book = BOOKS.get(key);
  if (!book) {
    book = { hold: [], beat: [], tie: [] };
    BOOKS.set(key, book);
  }
  const scores = scoresOf(n, sides);
  const size = scores.length;
  const full = (1 << n) - 1;
  const tieWorth = takesTies ? 1 : 0.5;
  for (let left = book.hold.length; left <= maxLeft; left++) {
    const hold = new Int16Array(size).fill(full);
    const beat = new Float64Array(size);
    const tie = new Float64Array(size);
    for (let at = 0; at < size; at++) {
      const score = scores[at]!;
      if (score > target) beat[at] = 1;
      else if (score === target) tie[at] = 1;
      if (left === 0 || score > target) continue;
      let best = tie[at]! * tieWorth;
      const fromBeat = book.beat[left - 1]!;
      const fromTie = book.tie[left - 1]!;
      // The fuller holds first, so of two equal plays the house keeps more dice.
      for (let h = full - 1; h >= 0; h--) {
        const outs = results(at, h, n, sides);
        let b = 0;
        let t = 0;
        for (const o of outs) {
          b += fromBeat[o]!;
          t += fromTie[o]!;
        }
        b /= outs.length;
        t /= outs.length;
        if (b + t * tieWorth > best + EPS) {
          best = b + t * tieWorth;
          hold[at] = h;
          beat[at] = b;
          tie[at] = t;
        }
      }
    }
    book.hold.push(hold);
    book.beat.push(beat);
    book.tie.push(tie);
  }
  return book;
}

/**
 * The exact chance that the house, with `throws` throws, beats or ties a hand of score `target` (`diceScore`). The
 * maths of the house edge rests on it; the test replays it against the rule.
 */
export function diceHouseOdds(
  target: number,
  throws: number,
  rules: { dice: number; sides: number; houseTakesTies: boolean },
): { beat: number; tie: number } {
  if (throws < 1) return { beat: 0, tie: 0 };
  const book = bookOf(rules.dice, rules.sides, target, rules.houseTakesTies, throws - 1);
  const beat = book.beat[throws - 1]!;
  const tie = book.tie[throws - 1]!;
  let b = 0;
  let t = 0;
  for (let at = 0; at < beat.length; at++) {
    b += beat[at]!;
    t += tie[at]!;
  }
  return { beat: b / beat.length, tie: t / beat.length };
}

export function generate(difficulty: number, rng: Rng, b: DiceBases): KindBoard<DicePublic, DiceSolution> {
  if (!(b.dice >= 1) || !(b.sides >= 2) || b.sides ** b.dice > MAX_HANDS)
    throw new Error('dice: the table is too big to tabulate');
  const hard = extraSteps(difficulty);
  const rules = {
    houseExtra: b.houseExtra,
    houseTakesTies: hard >= 1,
    bigTopOnly: hard >= 2,
    payoutWin: b.payoutWin,
    payoutBig: b.payoutBig,
    payoutPush: b.payoutPush,
  };
  const roll = () => Array.from({ length: b.dice }, () => 1 + pick(rng, b.sides));
  const pub: DicePublic = {
    stakes: [...b.stakes],
    dice: b.dice,
    sides: b.sides,
    rerolls: b.rerolls,
    boardS: b.boardS,
    ...rules,
  };
  const solution: DiceSolution = {
    stakes: [...b.stakes],
    sides: b.sides,
    rerolls: b.rerolls,
    mine: Array.from({ length: 1 + b.rerolls }, roll),
    house: Array.from({ length: 1 + b.rerolls + rules.houseExtra }, roll),
    ...rules,
  };
  return { public: pub, solution };
}

/** The house's throws against a hand of score `target`: its dice after each throw, by its book. */
function housePlay(s: DiceSolution, target: number, throws: number): number[][] {
  const n = s.house[0]!.length;
  const full = (1 << n) - 1;
  const allowed = Math.min(throws, s.house.length);
  const book = bookOf(n, s.sides, target, s.houseTakesTies, Math.max(0, allowed - 1));
  const scores = scoresOf(n, s.sides);
  const lies = [...s.house[0]!];
  const shown = [[...lies]];
  for (let t = 1; t < allowed; t++) {
    const at = indexOf(lies, s.sides);
    if (scores[at]! > target) break;
    const hold = book.hold[allowed - t]![at]!;
    if (hold === full) break;
    for (let i = 0; i < n; i++) if ((hold & (1 << i)) === 0) lies[i] = s.house[t]![i]!;
    shown.push([...lies]);
  }
  return shown;
}

/** Reads a record of moves; null for one that is not a play of this board. */
export function outcome(s: DiceSolution, moves: readonly number[]): ServedStep | null {
  if (moves.length === 0 || moves.length > 1 + s.rerolls) return null;
  if (!moves.every((m) => Number.isInteger(m) && m >= 0)) return null;
  if (moves[0]! >= s.stakes.length) return null;
  const n = s.mine[0]!.length;
  const full = (1 << n) - 1;
  const lies = [...s.mine[0]!];
  let throws = 1;
  let stood = false;
  for (let k = 1; k < moves.length; k++) {
    const hold = moves[k]!;
    // Nothing follows a stand, and a hold names only dice that are on the table.
    if (stood || hold > full) return null;
    if (hold === full) stood = true;
    else {
      for (let i = 0; i < n; i++) if ((hold & (1 << i)) === 0) lies[i] = s.mine[throws]![i]!;
      throws++;
    }
  }
  const left = 1 + s.rerolls - throws;
  const hand = diceHand(lies);
  const reveal: DiceReveal = { mine: lies, hand, throws, left: stood ? 0 : left };
  if (!stood && left > 0) return { done: false, reveal, payoutMult: 0 };

  const target = diceScore(lies, s.sides);
  const house = housePlay(s, target, throws + s.houseExtra);
  const last = house[house.length - 1]!;
  const theirs = diceScore(last, s.sides);
  const big = hand === 'set' && (!s.bigTopOnly || lies.every((d) => d === s.sides));
  const result: DiceResult =
    theirs > target ? 'loss' : theirs === target ? (s.houseTakesTies ? 'loss' : 'push') : big ? 'big' : 'win';
  const payoutMult =
    result === 'big' ? s.payoutBig : result === 'win' ? s.payoutWin : result === 'push' ? s.payoutPush : 0;
  return { done: true, reveal: { ...reveal, house, houseHand: diceHand(last), result }, payoutMult };
}

/** Whether the answer is a finished play of this board (won or lost: the purse is `outcome`'s business). */
export function check(s: DiceSolution, answer: unknown): boolean {
  const moves = movesOf(answer);
  return moves !== null && outcome(s, moves)?.done === true;
}

/**
 * A finished record for the board at the smallest stake: the contract test, the dev hook and the bots play it. A
 * plain hand's play: stand on a set, a run or a pair; with loose pips keep the highest die and throw the others.
 */
export function solve(s: DiceSolution): DiceAnswer {
  const n = s.mine[0]!.length;
  const full = (1 << n) - 1;
  const moves = [0];
  for (;;) {
    const step = outcome(s, moves);
    if (!step || step.done) return { moves };
    const { mine, hand } = step.reveal as DiceReveal;
    moves.push(hand === 'pips' ? 1 << mine.indexOf(Math.max(...mine)) : full);
  }
}
