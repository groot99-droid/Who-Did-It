// BUILDER-OWNED (docs/minigames/README.md): the `dice` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  diceHand,
  diceHouseOdds,
  diceScore,
  generate,
  outcome,
  solve,
  type DicePublic,
  type DiceReveal,
  type DiceSolution,
} from '../../src/rules/minigames/dice';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.dice;
const FULL = (1 << b.dice) - 1;
const HANDS = b.sides ** b.dice;

const handAt = (at: number): number[] =>
  Array.from({ length: b.dice }, (_, i) => 1 + (Math.floor(at / b.sides ** i) % b.sides));
const indexOf = (dice: readonly number[]): number => dice.reduce((a, d, i) => a + (d - 1) * b.sides ** i, 0);
const sc = (...dice: number[]): number => diceScore(dice, b.sides);

/** A board with the dice written in by hand. */
function fixed(mine: number[][], house: number[][], over: Partial<DiceSolution> = {}): DiceSolution {
  return { ...generate(1, mulberry32(1), b).solution, mine, house, ...over };
}

/**
 * The seat's best play, by the induction the rule's header describes: `value[k][hand]` is what a stake of 1 returns
 * from `hand` after k + 1 throws, `hold[k][hand]` the move that gets it. Nothing here is taken from `outcome`.
 */
function book(pub: DicePublic) {
  const rules = { dice: pub.dice, sides: pub.sides, houseTakesTies: pub.houseTakesTies };
  const stand = (at: number, taken: number): number => {
    const dice = handAt(at);
    const { beat, tie } = diceHouseOdds(diceScore(dice, pub.sides), taken + pub.houseExtra, rules);
    const big = diceHand(dice) === 'set' && (!pub.bigTopOnly || dice.every((d) => d === pub.sides));
    return (
      (big ? pub.payoutBig : pub.payoutWin) * (1 - beat - tie) +
      (pub.houseTakesTies ? 0 : pub.payoutPush * tie)
    );
  };
  const value: number[][] = [];
  const hold: number[][] = [];
  for (let k = pub.rerolls; k >= 0; k--) {
    value[k] = [];
    hold[k] = [];
    for (let at = 0; at < HANDS; at++) {
      let best = stand(at, k + 1);
      let move = FULL;
      if (k < pub.rerolls)
        for (let h = 0; h < FULL; h++) {
          const dice = handAt(at);
          const free = dice.map((_, i) => i).filter((i) => (h & (1 << i)) === 0);
          let sum = 0;
          const outs = pub.sides ** free.length;
          for (let x = 0; x < outs; x++) {
            const next = [...dice];
            free.forEach((i, j) => (next[i] = 1 + (Math.floor(x / pub.sides ** j) % pub.sides)));
            sum += value[k + 1]![indexOf(next)]!;
          }
          if (sum / outs > best + 1e-12) {
            best = sum / outs;
            move = h;
          }
        }
      value[k]![at] = best;
      hold[k]![at] = move;
    }
  }
  const worth = value[0]!.reduce((a, v) => a + v, 0) / HANDS;
  return { worth, hold, stand };
}

/** Plays `games` boards from one seeded stream through `outcome` and returns the mean return of a stake of 1. */
function simulate(
  difficulty: number,
  games: number,
  seed: number,
  choose: (r: DiceReveal) => number,
): { mean: number; results: Record<string, number> } {
  const rng = mulberry32(seed);
  let paid = 0;
  const results: Record<string, number> = {};
  for (let g = 0; g < games; g++) {
    const { solution } = generate(difficulty, rng, b);
    const moves = [0];
    let step = outcome(solution, moves)!;
    while (!step.done) {
      moves.push(choose(step.reveal as DiceReveal));
      step = outcome(solution, moves)!;
    }
    paid += step.payoutMult;
    const r = (step.reveal as DiceReveal).result!;
    results[r] = (results[r] ?? 0) + 1;
  }
  return { mean: paid / games, results };
}

describe('the dice kind: the hands', () => {
  it('names the four kinds of hand', () => {
    expect(diceHand([4, 4, 4])).toBe('set');
    expect(diceHand([3, 1, 2])).toBe('run');
    expect(diceHand([5, 2, 5])).toBe('pair');
    expect(diceHand([6, 4, 1])).toBe('pips');
  });

  it('ranks a set over a run over a pair over loose pips, and the higher faces within a kind', () => {
    expect(sc(1, 1, 1)).toBeGreaterThan(sc(4, 5, 6));
    expect(sc(1, 2, 3)).toBeGreaterThan(sc(6, 6, 5));
    expect(sc(1, 1, 2)).toBeGreaterThan(sc(6, 5, 3));
    expect(sc(6, 6, 6)).toBeGreaterThan(sc(5, 5, 5));
    expect(sc(4, 5, 6)).toBeGreaterThan(sc(3, 4, 5));
    // A pair is read by the pair, then by the odd die.
    expect(sc(3, 3, 1)).toBeGreaterThan(sc(2, 2, 6));
    expect(sc(3, 3, 5)).toBeGreaterThan(sc(3, 3, 4));
    expect(sc(6, 4, 2)).toBeGreaterThan(sc(6, 4, 1));
  });

  it('reads a hand the same however the dice lie', () => {
    expect(sc(2, 5, 5)).toBe(sc(5, 2, 5));
    expect(sc(1, 3, 2)).toBe(sc(3, 2, 1));
    expect(sc(6, 3, 1)).toBe(sc(1, 6, 3));
  });
});

describe('the dice kind: a play', () => {
  it('shows the first throw for the stake and nothing of the house', () => {
    const { solution, public: pub } = generate(1, mulberry32(3), b);
    const step = outcome(solution, [0])!;
    expect(step).toMatchObject({ done: false, payoutMult: 0 });
    const r = step.reveal as DiceReveal;
    expect(r.mine).toEqual(solution.mine[0]);
    expect(r).toMatchObject({ throws: 1, left: b.rerolls });
    expect(r.house).toBeUndefined();
    expect(r.result).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain('mine');
    expect(pub).toMatchObject({ houseExtra: 1, houseTakesTies: false, bigTopOnly: false });
  });

  it('keeps the dice held and throws the others again', () => {
    const s = fixed(
      [
        [2, 2, 5],
        [6, 1, 3],
        [4, 4, 4],
      ],
      [
        [1, 1, 2],
        [1, 1, 2],
        [1, 1, 2],
        [1, 1, 2],
      ],
    );
    // Hold the pair (dice 0 and 1), throw die 2; then hold nothing.
    expect((outcome(s, [0, 0b011])!.reveal as DiceReveal).mine).toEqual([2, 2, 3]);
    const end = outcome(s, [0, 0b011, 0])!;
    expect(end.done).toBe(true);
    expect((end.reveal as DiceReveal).mine).toEqual([4, 4, 4]);
    expect(end.reveal).toMatchObject({ hand: 'set', throws: 3, left: 0, result: 'big' });
    expect(end.payoutMult).toBe(b.payoutBig);
  });

  it('gives the house one throw more than the seat took, and no more', () => {
    const house = [
      [1, 2, 4],
      [6, 6, 6],
      [6, 6, 6],
      [6, 6, 6],
    ];
    const mine = [
      [6, 6, 5],
      [1, 1, 1],
      [1, 1, 1],
    ];
    // Stood at once: the house has two throws and takes its second.
    const fast = outcome(fixed(mine, house), [0, FULL])!.reveal as DiceReveal;
    expect(fast.house).toHaveLength(2);
    expect(fast.house![0]).toEqual([1, 2, 4]);
    // Whatever it kept, a die it threw again came up as drawn.
    fast.house![1]!.forEach((d, i) => expect([house[0]![i], 6]).toContain(d));
    expect(fast.house![1]).toContain(6);
    // A house that cannot be handed a set runs out of throws at the seat's count plus one.
    const dull = [
      [1, 2, 4],
      [1, 2, 4],
      [1, 2, 4],
      [1, 2, 4],
    ];
    expect((outcome(fixed(mine, dull), [0, FULL])!.reveal as DiceReveal).house!.length).toBeLessThanOrEqual(
      2,
    );
    expect((outcome(fixed(mine, dull), [0, 0, 0])!.reveal as DiceReveal).house!.length).toBeLessThanOrEqual(
      4,
    );
    expect(outcome(fixed(mine, dull), [0, FULL])!.payoutMult).toBe(b.payoutWin);
  });

  it('stops the house as soon as it has the hand beaten', () => {
    const s = fixed(
      [
        [1, 2, 4],
        [1, 1, 1],
        [1, 1, 1],
      ],
      [
        [6, 6, 6],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
      ],
    );
    const end = outcome(s, [0, FULL])!;
    expect((end.reveal as DiceReveal).house).toEqual([[6, 6, 6]]);
    expect(end.payoutMult).toBe(0);
  });

  it('pushes a tie at difficulty 1 and gives it to the house from difficulty 3', () => {
    const dice = [
      [5, 5, 5],
      [5, 5, 5],
      [5, 5, 5],
    ];
    const house = [...dice, [5, 5, 5]];
    const push = outcome(fixed(dice, house), [0, FULL])!;
    expect(push.reveal).toMatchObject({ result: 'push' });
    expect(push.payoutMult).toBe(b.payoutPush);
    const taken = outcome(fixed(dice, house, { houseTakesTies: true }), [0, FULL])!;
    expect(taken.reveal).toMatchObject({ result: 'loss' });
    expect(taken.payoutMult).toBe(0);
    expect(generate(3, mulberry32(1), b).public.houseTakesTies).toBe(true);
    expect(generate(4, mulberry32(1), b).public.bigTopOnly).toBe(false);
    expect(generate(5, mulberry32(1), b).public).toMatchObject({ houseTakesTies: true, bigTopOnly: true });
  });

  it('pays the big hand only for the top set at difficulty 5', () => {
    const low = [
      [2, 2, 2],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const top = [
      [6, 6, 6],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const dull = [
      [1, 2, 4],
      [1, 2, 4],
      [1, 2, 4],
      [1, 2, 4],
    ];
    expect(outcome(fixed(low, dull, { bigTopOnly: true }), [0, FULL])!.payoutMult).toBe(b.payoutWin);
    expect(outcome(fixed(top, dull, { bigTopOnly: true }), [0, FULL])!.payoutMult).toBe(b.payoutBig);
    expect(outcome(fixed(low, dull), [0, FULL])!.payoutMult).toBe(b.payoutBig);
  });

  it('refuses a record that is not a play of the board, and never throws', () => {
    const { solution } = generate(1, mulberry32(9), b);
    expect(outcome(solution, [])).toBeNull();
    expect(outcome(solution, [b.stakes.length])).toBeNull();
    expect(outcome(solution, [-1])).toBeNull();
    expect(outcome(solution, [0.5])).toBeNull();
    expect(outcome(solution, [0, FULL + 1])).toBeNull();
    expect(outcome(solution, [0, 1.5])).toBeNull();
    // Nothing follows a stand, and there is no throw after the last.
    expect(outcome(solution, [0, FULL, 0])).toBeNull();
    expect(outcome(solution, [0, 0, 0, 0])).toBeNull();
    for (const junk of [null, undefined, {}, { done: true }, { assist: true }, { moves: [] }, { moves: [0] }])
      expect(check(solution, junk)).toBe(false);
    expect(check(solution, { moves: ['0', FULL] })).toBe(false);
    expect(check(solution, { moves: [0, FULL] })).toBe(true);
    expect(check(solution, { moves: [0, 0, 0] })).toBe(true);
  });

  it('reads the same record the same way, and a longer record never changes what a shorter one showed', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { solution } = generate(1 + (seed % 5), mulberry32(seed), b);
      const moves = [seed % b.stakes.length, seed % FULL, (seed * 3) % FULL];
      const first = outcome(solution, moves.slice(0, 2))!.reveal as DiceReveal;
      const end = outcome(solution, moves)!;
      expect(outcome(solution, moves)).toEqual(end);
      const held = moves[2]!;
      (end.reveal as DiceReveal).mine.forEach((d, i) => {
        if ((held & (1 << i)) !== 0) expect(d).toBe(first.mine[i]);
      });
      // A loss costs the stake and no more; no hand pays above the cap.
      expect(end.payoutMult).toBeGreaterThanOrEqual(0);
      expect(end.payoutMult).toBeLessThanOrEqual(b.maxPayoutMult);
    }
  });

  it('solves every board to its end at the smallest stake', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { solution } = generate(1, mulberry32(seed), b);
      const answer = solve(solution);
      expect(answer.moves[0]).toBe(0);
      expect(check(solution, answer)).toBe(true);
    }
  });
});

// The sums and the simulations take seconds on a busy machine.
describe('the dice kind: the house', { timeout: 60_000 }, () => {
  const rules = { dice: b.dice, sides: b.sides, houseTakesTies: false };

  it('beats a hand on one throw exactly as often as the hands above it come up', () => {
    // 6 sets and 24 runs in 216 beat any pair; nothing beats three sixes.
    const pairOfOnes = diceHouseOdds(sc(1, 1, 2), 1, rules);
    expect(pairOfOnes.beat).toBeCloseTo((216 - 96 - 1 * 3) / 216, 10);
    expect(pairOfOnes.tie).toBeCloseTo(3 / 216, 10);
    expect(diceHouseOdds(sc(6, 6, 6), 3, rules)).toMatchObject({ beat: 0 });
    expect(diceHouseOdds(sc(6, 6, 6), 1, rules).tie).toBeCloseTo(1 / 216, 10);
  });

  it('does better with every throw it is given', () => {
    for (const target of [sc(6, 5, 3), sc(4, 4, 2), sc(2, 3, 4), sc(3, 3, 3)]) {
      const odds = [1, 2, 3, 4].map((n) => diceHouseOdds(target, n, rules).beat);
      for (let i = 1; i < odds.length; i++) expect(odds[i]!).toBeGreaterThan(odds[i - 1]!);
    }
  });

  it('plays the book the odds are worked from: the rule and the maths agree', () => {
    // Every first throw of the house against one hand, every die it may throw after it drawn the same way.
    const mine = [
      [4, 4, 2],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const target = sc(4, 4, 2);
    const rng = mulberry32(77);
    let beat = 0;
    let tie = 0;
    const games = 20000;
    for (let g = 0; g < games; g++) {
      const house = generate(1, rng, b).solution.house;
      const r = outcome(fixed(mine, house), [0, FULL])!.reveal as DiceReveal;
      const theirs = diceScore(r.house!.at(-1)!, b.sides);
      if (theirs > target) beat++;
      else if (theirs === target) tie++;
    }
    const odds = diceHouseOdds(target, 2, rules);
    expect(beat / games).toBeCloseTo(odds.beat, 1);
    expect(Math.abs(beat / games - odds.beat)).toBeLessThan(0.012);
    expect(Math.abs(tie / games - odds.tie)).toBeLessThan(0.006);
  });
});

// The sums and the simulations take seconds on a busy machine.
describe('the dice kind: the house edge', { timeout: 60_000 }, () => {
  // The header of `dice.ts` states these; here they are worked out again from `diceHouseOdds` alone.
  const stated = [
    { difficulty: 1, worth: 0.9479 },
    { difficulty: 2, worth: 0.9479 },
    { difficulty: 3, worth: 0.9038 },
    { difficulty: 4, worth: 0.9038 },
    { difficulty: 5, worth: 0.8219 },
  ];

  it.each(stated)(
    'difficulty $difficulty: perfect play returns $worth of the stake',
    ({ difficulty, worth }) => {
      const pub = generate(difficulty, mulberry32(1), b).public;
      expect(book(pub).worth).toBeCloseTo(worth, 4);
      expect(book(pub).worth).toBeLessThan(1);
    },
  );

  it('a seeded simulation of perfect play lands on the worked figure, under the stake', () => {
    for (const difficulty of [1, 3, 5]) {
      const pub = generate(difficulty, mulberry32(1), b).public;
      const { worth, hold } = book(pub);
      const { mean, results } = simulate(
        difficulty,
        30000,
        1931 + difficulty,
        (r) => hold[r.throws - 1]![indexOf(r.mine)]!,
      );
      // 30 000 games: one standard error of the mean is about 0.006.
      expect(Math.abs(mean - worth)).toBeLessThan(0.02);
      expect(mean).toBeLessThan(1);
      expect(results.loss!).toBeGreaterThan(results.win!);
      if (difficulty === 1) expect(results.push!).toBeGreaterThan(0);
      else expect(results.push).toBeUndefined();
    }
  });

  it('no plain way of playing does better than the book, and none beats the house', () => {
    const { worth } = book(generate(1, mulberry32(1), b).public);
    const ways: Array<(r: DiceReveal) => number> = [
      () => FULL, // stand on every first throw
      () => 0, // throw everything, every time
      (r) => (r.hand === 'pips' ? 1 << r.mine.indexOf(Math.max(...r.mine)) : FULL), // `solve`
    ];
    for (const way of ways) {
      const { mean } = simulate(1, 20000, 5, way);
      expect(mean).toBeLessThan(worth + 0.01);
      expect(mean).toBeLessThan(1);
    }
  });

  it('standing early is a real choice: the book stands on some first throws and throws on others', () => {
    const { hold } = book(generate(1, mulberry32(1), b).public);
    const stands = hold[0]!.filter((h) => h === FULL).length;
    expect(stands).toBeGreaterThan(10);
    expect(stands).toBeLessThan(HANDS - 10);
    // And it keeps some dice more often than it throws all three.
    const partial = hold[0]!.filter((h) => h !== FULL && h !== 0).length;
    expect(partial).toBeGreaterThan(0);
  });
});
