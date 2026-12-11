// BUILDER-OWNED (docs/minigames/README.md): the `cards` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  cardPips,
  cardsAdvice,
  cardsTotal,
  check,
  generate,
  outcome,
  solve,
  type CardsPublic,
  type CardsReveal,
  type CardsSolution,
} from '../../src/rules/minigames/cards';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.cards;

// Cards by name: rank 0 is the ace, 9 the ten, 10 to 12 the court cards. The suit is the hundreds... of nothing: a
// second card of the same rank is the next suit.
const A = 0;
const K = 12;
const Q = 11 + 13;
const c = (pips: number, suit = 0): number => pips - 1 + 13 * suit;

/** A board with the deck written in by hand: the seat, the house's open card, the seat, the hidden card, the rest. */
function fixed(deck: number[], over: Partial<CardsSolution> = {}): CardsSolution {
  return { ...generate(1, mulberry32(1), b).solution, deck, ...over };
}
const end = (s: CardsSolution, moves: number[]) => {
  const step = outcome(s, moves)!;
  return { ...step, r: step.reveal as CardsReveal };
};

describe('the cards kind: the count', () => {
  it('counts court cards ten and an ace eleven or one', () => {
    expect([A, c(2), c(10), K, Q].map(cardPips)).toEqual([1, 2, 10, 10, 10]);
    expect(cardsTotal([A, K], 21)).toEqual({ total: 21, soft: true });
    expect(cardsTotal([A, c(6)], 21)).toEqual({ total: 17, soft: true });
    expect(cardsTotal([A, c(6), c(9)], 21)).toEqual({ total: 16, soft: false });
    expect(cardsTotal([A, A + 13, c(9)], 21)).toEqual({ total: 21, soft: true });
    expect(cardsTotal([K, Q, c(5)], 21)).toEqual({ total: 25, soft: false });
  });

  it('deals 52 different cards from one deck, the same from the same rng', () => {
    const { solution } = generate(1, mulberry32(11), b);
    expect(new Set(solution.deck).size).toBe(solution.deck.length);
    expect(solution.deck.every((card) => Number.isInteger(card) && card >= 0 && card < 52)).toBe(true);
    expect(solution.deck.length).toBeGreaterThanOrEqual(4 + b.maxHits + 12);
    expect(generate(1, mulberry32(11), b)).toEqual(generate(1, mulberry32(11), b));
    // Every card comes up first about as often as any other.
    const first = new Array<number>(52).fill(0);
    const rng = mulberry32(5);
    for (let i = 0; i < 52 * 400; i++) first[generate(1, rng, b).solution.deck[0]!]!++;
    expect(Math.min(...first)).toBeGreaterThan(300);
    expect(Math.max(...first)).toBeLessThan(500);
  });
});

describe('the cards kind: a play', () => {
  it('shows two cards and one of the house for the stake, never the hidden card', () => {
    const s = fixed([c(9), c(7), c(8), K, c(2), c(3)]);
    const { done, payoutMult, r } = end(s, [0]);
    expect(done).toBe(false);
    expect(payoutMult).toBe(0);
    expect(r).toMatchObject({ mine: [c(9), c(8)], total: 17, soft: false, natural: false, hits: 0 });
    expect(r.house).toEqual([c(7)]);
    expect(r.houseTotal).toBe(7);
    expect(r.hitsLeft).toBe(b.maxHits);
    expect(r.result).toBeUndefined();
    const pub = generate(1, mulberry32(3), b).public;
    expect(JSON.stringify(pub)).not.toContain('deck');
    expect(pub).toMatchObject({ target: 21, dealerStandsAt: 17, houseTiesBelow: 18 });
  });

  it('turns a card for a hit, and a bust loses the stake at once', () => {
    const s = fixed([K, c(7), c(6), c(9), c(5), Q]);
    expect(end(s, [0, 1]).r).toMatchObject({ total: 21, hits: 1 });
    const s2 = fixed([K, c(7), c(6), c(9), Q, c(2)]);
    const bust = end(s2, [0, 1]);
    expect(bust.done).toBe(true);
    expect(bust.payoutMult).toBe(0);
    expect(bust.r).toMatchObject({ total: 26, result: 'loss', bust: 'mine' });
    // The house turned its hidden card and drew nothing.
    expect(bust.r.house).toEqual([c(7), c(9)]);
    expect(outcome(s2, [0, 1, 0])).toBeNull();
  });

  it('draws for the house to 17 and no further, on a soft 17 too', () => {
    // The house: 7 and 5, then a 4 (16), then a 3 (19).
    const s = fixed([K, c(7), c(8), c(5), c(4), c(3), c(2)]);
    const stood = end(s, [0, 0]);
    expect(stood.r.house).toEqual([c(7), c(5), c(4), c(3)]);
    expect(stood.r).toMatchObject({ houseTotal: 19, result: 'loss' });
    // An ace and a six stand.
    const soft = end(fixed([K, A, c(8), c(6), c(4)]), [0, 0]);
    expect(soft.r.house).toEqual([A, c(6)]);
    expect(soft.r).toMatchObject({ houseTotal: 17, result: 'win' });
    expect(soft.payoutMult).toBe(b.payoutWin);
    // The house over 21 pays the seat whatever it holds.
    const over = end(fixed([c(2), K, c(3), c(6), Q]), [0, 0]);
    expect(over.r).toMatchObject({ houseTotal: 26, result: 'win', bust: 'house' });
  });

  it('pays a natural the big hand, pushes two naturals, and a natural is settled by a stand only', () => {
    const s = fixed([A, c(7), K, c(9), c(5)]);
    const dealt = end(s, [0]);
    expect(dealt.done).toBe(false);
    expect(dealt.r).toMatchObject({ natural: true, total: 21 });
    expect(outcome(s, [0, 1])).toBeNull();
    const paid = end(s, [0, 0]);
    expect(paid.r.result).toBe('big');
    expect(paid.payoutMult).toBe(b.payoutBig);
    // The house does not draw against a natural.
    expect(paid.r.house).toEqual([c(7), c(9)]);
    const both = end(fixed([A, A + 13, K, Q, c(5)]), [0, 0]);
    expect(both.r.result).toBe('push');
    expect(both.payoutMult).toBe(b.payoutPush);
    // 21 in three cards is not a natural, and the house's natural beats it.
    const late = end(fixed([c(5), A, c(6), K, Q]), [0, 1]);
    expect(late.r).toMatchObject({ total: 21, natural: false, result: 'loss' });
  });

  it('stands by itself on 21 and after the last hit allowed', () => {
    const s = fixed([c(5), c(9), c(6), c(8), Q, c(2)]);
    const made = end(s, [0, 1]);
    expect(made.done).toBe(true);
    expect(made.r).toMatchObject({ total: 21, result: 'win' });
    expect(outcome(s, [0, 1, 0])).toBeNull();
    // Five small cards: 2 2 and A A 2 2 3, then the house.
    const small = fixed([c(2), K, c(2, 1), c(7), A, A + 13, c(2, 2), c(2, 3), c(3), c(4)]);
    const hits = [0, 1, 1, 1, 1];
    expect(end(small, hits).done).toBe(false);
    const last = end(small, [...hits, 1]);
    expect(last.done).toBe(true);
    expect(last.r).toMatchObject({ hits: b.maxHits, hitsLeft: 0, total: 13 });
    expect(outcome(small, [...hits, 1, 1])).toBeNull();
  });

  it('gives the house the tie at 17 and pushes the ties above it; harder tables take more', () => {
    const tie17 = [K, c(10, 1), c(7), c(7, 1), c(2)];
    const tie18 = [K, c(10, 1), c(8), c(8, 1), c(2)];
    const tie19 = [K, c(10, 1), c(9), c(9, 1), c(2)];
    const tie20 = [K, c(10, 1), Q, c(10, 2), c(2)];
    expect(end(fixed(tie17), [0, 0]).r.result).toBe('loss');
    expect(end(fixed(tie18), [0, 0]).r.result).toBe('push');
    expect(end(fixed(tie18), [0, 0]).payoutMult).toBe(b.payoutPush);
    const below = (difficulty: number) => generate(difficulty, mulberry32(1), b).public.houseTiesBelow;
    expect([1, 2, 3, 4, 5].map(below)).toEqual([18, 18, 19, 19, 20]);
    expect(end(fixed(tie18, { houseTiesBelow: 19 }), [0, 0]).r.result).toBe('loss');
    expect(end(fixed(tie19, { houseTiesBelow: 20 }), [0, 0]).r.result).toBe('loss');
    expect(end(fixed(tie20, { houseTiesBelow: 20 }), [0, 0]).r.result).toBe('push');
  });

  it('refuses a record that is not a play of the board, and never throws', () => {
    const { solution } = generate(1, mulberry32(9), b);
    expect(outcome(solution, [])).toBeNull();
    expect(outcome(solution, [b.stakes.length])).toBeNull();
    expect(outcome(solution, [-1])).toBeNull();
    expect(outcome(solution, [0.5])).toBeNull();
    expect(outcome(solution, [0, 2])).toBeNull();
    expect(outcome(solution, [0, 0, 0])).toBeNull();
    expect(outcome(solution, [0, 0, 1])).toBeNull();
    expect(
      outcome(
        solution,
        Array.from({ length: 40 }, () => 1),
      ),
    ).toBeNull();
    for (const junk of [null, undefined, {}, { done: true }, { assist: true }, { moves: [] }, { moves: [0] }])
      expect(check(solution, junk)).toBe(false);
    expect(check(solution, { moves: ['0', 0] })).toBe(false);
    expect(check(solution, { moves: [0, 0] })).toBe(true);
    expect(check(fixed([1, 2]), { moves: [0, 0] })).toBe(false);
  });

  it('a longer record never changes a card a shorter one showed, and no hand pays above the cap', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const { solution } = generate(1 + (seed % 5), mulberry32(seed), b);
      const { moves } = solve(solution);
      let shown: number[] = [];
      for (let n = 1; n <= moves.length; n++) {
        const step = outcome(solution, moves.slice(0, n))!;
        const r = step.reveal as CardsReveal;
        expect(r.mine.slice(0, shown.length)).toEqual(shown);
        shown = r.mine;
        expect(r.house[0]).toBe(solution.deck[1]);
        if (!step.done) expect(r.house).toHaveLength(1);
        expect(step.payoutMult).toBeGreaterThanOrEqual(0);
        expect(step.payoutMult).toBeLessThanOrEqual(b.maxPayoutMult);
      }
      expect(check(solution, { moves })).toBe(true);
      expect(moves[0]).toBe(0);
    }
  });
});

// The count the header of `cards.ts` describes, made from the numbers alone (nothing here calls `outcome`): the deck
// as ten kinds of card (the ace, 2 to 9, and the sixteen that count ten), every deal and every draw weighted by the
// cards left.
const HOUSE_ENDS = new Map<string, Float64Array>();
function worked(pub: CardsPublic, mode: 'perfect' | 'book', tiesBelow = pub.houseTiesBelow): number {
  const { target, dealerStandsAt, maxHits, payoutWin, payoutBig, payoutPush } = pub;
  const left = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
  const pips = (kind: number): number => kind + 1;
  const count = (hard: number, aces: number): { total: number; soft: boolean } =>
    aces > 0 && hard + 10 <= target ? { total: hard + 10, soft: true } : { total: hard, soft: false };

  /** The house's ends from an open card: [bust, ...totals, natural at `target + 1`]. Kept by what is left of the deck. */
  const houseEnds = (open: number, cards: number): Float64Array => {
    const key = `${target}/${dealerStandsAt}/${left.join(',')}/${open}`;
    const known = HOUSE_ENDS.get(key);
    if (known) return known;
    const ends = new Float64Array(target + 2);
    HOUSE_ENDS.set(key, ends);
    const draw = (hard: number, aces: number, held: number, p: number, n: number): void => {
      const { total } = count(hard, aces);
      if (held === 2 && total === target) ends[target + 1]! += p;
      else if (total > target) ends[0]! += p;
      else if (total >= dealerStandsAt) ends[total]! += p;
      else
        for (let kind = 0; kind < 10; kind++) {
          const have = left[kind]!;
          if (have === 0) continue;
          left[kind] = have - 1;
          draw(hard + pips(kind), aces + (kind === 0 ? 1 : 0), held + 1, (p * have) / n, n - 1);
          left[kind] = have;
        }
    };
    draw(pips(open), open === 0 ? 1 : 0, 1, 1, cards);
    return ends;
  };
  const standing = (mine: number, ends: Float64Array): number => {
    let worth = ends[0]! * payoutWin;
    for (let theirs = dealerStandsAt; theirs <= target; theirs++)
      worth +=
        ends[theirs]! * (mine > theirs ? payoutWin : mine < theirs ? 0 : mine < tiesBelow ? 0 : payoutPush);
    return worth;
  };

  let worth = 0;
  for (let a = 0; a < 10; a++) {
    const pa = left[a]! / 52;
    left[a]!--;
    for (let c2 = 0; c2 < 10; c2++) {
      const pb = left[c2]! / 51;
      left[c2]!--;
      for (let open = 0; open < 10; open++) {
        const p = pa * pb * (left[open]! / 50);
        left[open]!--;
        const hard = pips(a) + pips(c2);
        const aces = (a === 0 ? 1 : 0) + (c2 === 0 ? 1 : 0);
        if (count(hard, aces).total === target) {
          const natural = houseEnds(open, 49)[target + 1]!;
          worth += p * (natural * payoutPush + (1 - natural) * payoutBig);
        } else {
          const seen = new Map<string, number>();
          const play = (hard2: number, aces2: number, hits: number, n: number): number => {
            const key = `${left.join(',')}|${hits}`;
            const known = seen.get(key);
            if (known !== undefined) return known;
            const { total, soft } = count(hard2, aces2);
            const stand = standing(total, houseEnds(open, n));
            let value = stand;
            const mayHit = total < target && hits < maxHits;
            const shows = open === 0 ? 11 : pips(open);
            if (mayHit && (mode === 'perfect' || cardsAdvice(total, soft, shows) === 1)) {
              let hit = 0;
              for (let kind = 0; kind < 10; kind++) {
                const have = left[kind]!;
                if (have === 0 || hard2 + pips(kind) > target) continue;
                left[kind] = have - 1;
                hit += (have / n) * play(hard2 + pips(kind), aces2 + (kind === 0 ? 1 : 0), hits + 1, n - 1);
                left[kind] = have;
              }
              value = mode === 'perfect' ? Math.max(stand, hit) : hit;
            }
            seen.set(key, value);
            return value;
          };
          worth += p * play(hard, aces, 0, 49);
        }
        left[open]!++;
      }
      left[c2]!++;
    }
    left[a]!++;
  }
  return worth;
}

/** Plays `games` hands from one seeded stream through `outcome`, by the book, and returns the mean return of a stake of 1. */
function simulate(difficulty: number, games: number, seed: number, choose = cardsAdvice) {
  const rng = mulberry32(seed);
  let paid = 0;
  const results: Record<string, number> = {};
  let tiesTaken = 0;
  let naturals = 0;
  for (let g = 0; g < games; g++) {
    const { solution } = generate(difficulty, rng, b);
    const moves = [0];
    let step = outcome(solution, moves)!;
    while (!step.done) {
      const r = step.reveal as CardsReveal;
      const shows = cardPips(r.house[0]!);
      moves.push(r.natural ? 0 : choose(r.total, r.soft, shows === 1 ? 11 : shows));
      step = outcome(solution, moves)!;
    }
    const r = step.reveal as CardsReveal;
    paid += step.payoutMult;
    results[r.result!] = (results[r.result!] ?? 0) + 1;
    if (r.natural) naturals++;
    if (r.result === 'loss' && r.total === r.houseTotal && !r.bust) tiesTaken++;
  }
  return { mean: paid / games, results, tiesTaken: tiesTaken / games, naturals: naturals / games };
}

describe('the cards kind: the house edge', () => {
  // The header of `cards.ts` states these.
  const stated = [
    { difficulty: 1, perfect: 0.9881, book: 0.9863 },
    { difficulty: 3, perfect: 0.9719, book: 0.9698 },
    { difficulty: 5, perfect: 0.9557, book: 0.9534 },
  ];

  it.each(stated)(
    'difficulty $difficulty: perfect play returns $perfect of the stake, the book $book',
    ({ difficulty, perfect, book }) => {
      const pub = generate(difficulty, mulberry32(1), b).public;
      const best = worked(pub, 'perfect');
      const byBook = worked(pub, 'book');
      expect(best).toBeCloseTo(perfect, 4);
      expect(byBook).toBeCloseTo(book, 4);
      expect(best).toBeLessThan(1);
      expect(byBook).toBeLessThanOrEqual(best);
    },
    60_000,
  );

  it('a table that pushed every tie would pay out more than it took: the tie at 17 is the edge', () => {
    const pub = generate(1, mulberry32(1), b).public;
    expect(worked(pub, 'perfect', pub.dealerStandsAt)).toBeCloseTo(1.004, 4);
    expect(worked(pub, 'book', pub.dealerStandsAt)).toBeCloseTo(1.0035, 4);
  }, 60_000);

  it('a seeded simulation of the book lands on the worked figure, under the stake', () => {
    for (const { difficulty, book } of stated) {
      const { mean, results, tiesTaken, naturals } = simulate(difficulty, 120_000, 1931 + difficulty);
      // 120 000 hands: one standard error of the mean is about 0.0033.
      expect(Math.abs(mean - book)).toBeLessThan(0.009);
      expect(mean).toBeLessThan(1);
      expect(results.loss!).toBeGreaterThan(results.win!);
      // The natural: 2 * 4 * 16 / (52 * 51) of hands.
      expect(naturals).toBeCloseTo(128 / 2652, 2);
      if (difficulty === 1) {
        expect(tiesTaken).toBeGreaterThan(0.012);
        expect(tiesTaken).toBeLessThan(0.022);
      }
    }
  }, 60_000);

  it('no plain way of playing beats the house', () => {
    const ways: Array<typeof cardsAdvice> = [
      () => 0, // never turn a card
      (total) => (total < 17 ? 1 : 0), // play as the house does
      (total) => (total < 12 ? 1 : 0), // never risk a bust
      (total, soft) => (total < (soft ? 19 : 15) ? 1 : 0),
    ];
    for (const way of ways) expect(simulate(1, 30_000, 7, way).mean).toBeLessThan(0.99);
  }, 60_000);
});
