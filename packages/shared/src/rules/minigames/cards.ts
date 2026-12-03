// Tavern cards (GDD 3.35, A620): the `cards` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/cards.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The five exports below keep their names and signatures; the types are the builder's to reshape.
//
// A WAGER kind, as the dice: the server shuffles the deck when the board opens and keeps it, `moves[0]` is the index
// of the stake the seat lays, the rest are the game's own moves, and `outcome` is a pure reading of (solution, moves)
// that the server calls again with each longer record.
//
// THE GAME: twenty-one against the house, from one fresh deck of 52 (`decks`) a hand. The stake buys two cards face
// up and the sight of one of the house's two. The seat then turns another card (a hit) as often as it dares, up to
// `maxHits`, or stands. Court cards count 10, an ace 11 or 1, whichever suits the hand. Over `target` is a bust and
// the stake is gone at once. When the seat stands the house turns its hidden card and draws until it has
// `dealerStandsAt` or more (it stands on every 17, a soft one too).
//
//   Moves: [stake, 1 or 0, ...]: 1 turns a card, 0 stands. The hand stands by itself on `target` and after the last
//   hit allowed. The stake alone never ends the game: a natural is settled by the stand that follows it, and a hit on
//   a natural is not a play.
//
//   Pay: beating the house, or the house going bust, returns `payoutWin` times the stake. A natural (`target` on the
//   first two cards) returns `payoutBig`, unless the house has one too: then the stake is pushed. A house natural
//   beats every other hand. An equal total pushes the stake (`payoutPush`), except that **the house takes a tie
//   below `houseTiesBelow`**: at difficulty 1 that is the tie at 17, the lowest hand it stands on. A loss returns
//   nothing, so a seat never loses more than it laid.
//
// THE HOUSE EDGE, with the maths. A hand is small enough to count whole: every first deal (the seat's two cards and
// the house's open one, each with its chance from the 52), then every card that can follow from what is left of the
// deck, each weighted by its count over the cards remaining; the house's draw is counted the same way from the same
// depleted deck. Standing on m is worth  2 * P(house busts or ends under m) + 1 * P(house ends on m, pushed);  a
// hand's worth is the larger of that and the average over the cards a hit can turn. The test (`cards.test.ts`) does
// this count for the balance numbers (one deck, 21, house stands at 17, 5 hits, pay 2, 3 and 1) and holds a seeded
// simulation of the rule to it. A stake of 1 returns:
//
//                                       perfect play   the book below
//   every tie pushed (not offered)         1.0040          1.0035      the seat ahead: the natural pays 3
//   difficulty 1-2  ties at 17 lost        0.9881          0.9863      house edge 1.19% (1.37% against the book)
//   difficulty 3-4  ties at 17, 18 lost    0.9719          0.9698      house edge 2.81%
//   difficulty 5    ties at 17 to 19 lost  0.9557          0.9534      house edge 4.43%
//
// The natural comes up in 2 * 4 * 16 / (52 * 51) = 4.83% of hands and its third stake is worth 2.3% to the seat,
// which is why a table that pushed every tie would pay out more than it took. A tie at 17 comes up in 1.6% of
// hands; taking those is the whole of the house's edge at difficulty 1, and each harder table takes one total more.
//
// The book (`cardsAdvice`, what `solve` plays): stand on a hard 17 or more; hit 11 or less; on 13 to 16 stand if
// the house shows 2 to 6 and hit otherwise; on 12 stand only against 4 to 6. With an ace counted 11: stand on 19 or
// more, on 18 unless the house shows 9, 10 or an ace, and hit anything less.
import type { CardsBases } from './bases';
import {
  type KindBoard,
  type MovesAnswer,
  type Rng,
  type ServedStep,
  extraSteps,
  movesOf,
  pick,
} from './util';

export type CardsResult = 'big' | 'win' | 'push' | 'loss';

/** What the seat's client receives: the table's rules, nothing of the deck. */
export interface CardsPublic {
  stakes: number[];
  target: number;
  maxHits: number;
  boardS: number;
  dealerStandsAt: number;
  /** The house takes an equal total below this; from it up the stake is pushed. */
  houseTiesBelow: number;
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
/**
 * What the server keeps: the top of the shuffled deck in the order it is dealt (the seat, the house's open card, the
 * seat, the house's hidden card, then every card turned). A card is 0 to 51: `card % 13` is its rank (0 the ace, 12
 * the king) and `Math.floor(card / 13) % 4` its suit.
 */
export interface CardsSolution {
  stakes: number[];
  deck: number[];
  target: number;
  dealerStandsAt: number;
  maxHits: number;
  houseTiesBelow: number;
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
}
export type CardsAnswer = MovesAnswer;
/** What a record shows the seat: its hand, and of the house only the cards that have been turned. */
export interface CardsReveal {
  mine: number[];
  total: number;
  /** An ace in the hand is counted 11. */
  soft: boolean;
  /** `target` on the first two cards. */
  natural: boolean;
  hits: number;
  hitsLeft: number;
  /** The house's open card; in the last reveal its whole hand. */
  house: number[];
  houseTotal: number;
  result?: CardsResult;
  /** Who went over, when someone did. */
  bust?: 'mine' | 'house';
}

/** What a card counts: an ace 1 (the hand's total adds the ten), a court card 10. */
export const cardPips = (card: number): number => Math.min(10, (card % 13) + 1);

/** A hand's total: every ace 1, and one of them 11 where that does not go over. */
export function cardsTotal(cards: readonly number[], target: number): { total: number; soft: boolean } {
  let hard = 0;
  let ace = false;
  for (const c of cards) {
    hard += cardPips(c);
    ace ||= cardPips(c) === 1;
  }
  const soft = ace && hard + 10 <= target;
  return { total: soft ? hard + 10 : hard, soft };
}

/**
 * The book for the balance numbers: 1 to turn a card, 0 to stand, from the hand's total, whether an ace in it counts
 * 11, and what the house's open card counts (an ace 11).
 */
export function cardsAdvice(total: number, soft: boolean, houseShows: number): 0 | 1 {
  if (soft) return total >= 19 || (total === 18 && houseShows <= 8) ? 0 : 1;
  if (total >= 17) return 0;
  if (total <= 11) return 1;
  if (total === 12) return houseShows >= 4 && houseShows <= 6 ? 0 : 1;
  return houseShows <= 6 ? 0 : 1;
}

export function generate(difficulty: number, rng: Rng, b: CardsBases): KindBoard<CardsPublic, CardsSolution> {
  const rules = {
    target: b.target,
    maxHits: b.maxHits,
    dealerStandsAt: b.dealerStandsAt,
    houseTiesBelow: b.dealerStandsAt + 1 + extraSteps(difficulty),
    payoutWin: b.payoutWin,
    payoutBig: b.payoutBig,
    payoutPush: b.payoutPush,
  };
  // The shuffle, from the top: as many cards as a hand can ever turn (the house draws at most to `dealerStandsAt`
  // one pip at a time).
  const all = Array.from({ length: 52 * Math.max(1, Math.floor(b.decks)) }, (_, i) => i % 52);
  const need = Math.min(all.length, 4 + b.maxHits + b.dealerStandsAt);
  for (let i = 0; i < need; i++) {
    const j = i + pick(rng, all.length - i);
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  const pub: CardsPublic = { stakes: [...b.stakes], boardS: b.boardS, ...rules };
  const solution: CardsSolution = { stakes: [...b.stakes], deck: all.slice(0, need), ...rules };
  return { public: pub, solution };
}

/** Reads a record of moves; null for one that is not a play of this board. */
export function outcome(s: CardsSolution, moves: readonly number[]): ServedStep | null {
  if (moves.length === 0 || moves.length > 2 + s.maxHits) return null;
  if (!Number.isInteger(moves[0]) || moves[0]! < 0 || moves[0]! >= s.stakes.length) return null;
  if (s.deck.length < 4) return null;
  const mine = [s.deck[0]!, s.deck[2]!];
  const house = [s.deck[1]!, s.deck[3]!];
  let next = 4;
  const natural = cardsTotal(mine, s.target).total === s.target;
  let hits = 0;
  let over = false;
  for (let k = 1; k < moves.length; k++) {
    const move = moves[k];
    // Nothing follows the end of the hand, and a natural is not hit.
    if (over || (move !== 0 && move !== 1) || (move === 1 && natural)) return null;
    if (move === 0) over = true;
    else {
      if (next >= s.deck.length) return null;
      mine.push(s.deck[next++]!);
      hits++;
      over = cardsTotal(mine, s.target).total >= s.target || hits >= s.maxHits;
    }
  }
  const { total, soft } = cardsTotal(mine, s.target);
  const reveal: CardsReveal = {
    mine,
    total,
    soft,
    natural,
    hits,
    hitsLeft: over ? 0 : s.maxHits - hits,
    house: [house[0]!],
    houseTotal: cardsTotal([house[0]!], s.target).total,
  };
  if (!over) return { done: false, reveal, payoutMult: 0 };

  let result: CardsResult;
  let bust: CardsReveal['bust'];
  const houseNatural = cardsTotal(house, s.target).total === s.target;
  if (total > s.target) {
    result = 'loss';
    bust = 'mine';
  } else if (natural) result = houseNatural ? 'push' : 'big';
  else if (houseNatural) result = 'loss';
  else {
    while (cardsTotal(house, s.target).total < s.dealerStandsAt && next < s.deck.length)
      house.push(s.deck[next++]!);
    const theirs = cardsTotal(house, s.target).total;
    if (theirs > s.target) {
      result = 'win';
      bust = 'house';
    } else if (total !== theirs) result = total > theirs ? 'win' : 'loss';
    else result = total < s.houseTiesBelow ? 'loss' : 'push';
  }
  const payoutMult =
    result === 'big' ? s.payoutBig : result === 'win' ? s.payoutWin : result === 'push' ? s.payoutPush : 0;
  return {
    done: true,
    reveal: {
      ...reveal,
      house,
      houseTotal: cardsTotal(house, s.target).total,
      result,
      ...(bust && { bust }),
    },
    payoutMult,
  };
}

/** Whether the answer is a finished play of this board (won or lost: the purse is `outcome`'s business). */
export function check(s: CardsSolution, answer: unknown): boolean {
  const moves = movesOf(answer);
  return moves !== null && outcome(s, moves)?.done === true;
}

/** A finished record for the board at the smallest stake, played by the book: the contract test, the dev hook and the bots play it. */
export function solve(s: CardsSolution): CardsAnswer {
  const moves = [0];
  for (;;) {
    const step = outcome(s, moves);
    if (!step || step.done) return { moves };
    const r = step.reveal as CardsReveal;
    const shows = cardPips(r.house[0]!);
    moves.push(r.natural ? 0 : cardsAdvice(r.total, r.soft, shows === 1 ? 11 : shows));
  }
}
