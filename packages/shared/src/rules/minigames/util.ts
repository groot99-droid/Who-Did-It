// Helpers every station kind's rule module may use (GDD 3.35). SHARED FILE: builders read it and do not edit it.
import type { Rng } from '../prng';

export type { Rng };

/** A board as a rule module deals it: `public` goes to the seat's client, `solution` stays on the server. */
export interface KindBoard<P, S> {
  public: P;
  solution: S;
}

/**
 * One reading of a served game's record (the wager and luck kinds). `done` false: the record is valid so far and the
 * seat may go on; `reveal` is what it has turned up and is sent to the seat. `done` true: the game is over and
 * `payoutMult` times the stake is paid back (0 for a loss, 1 for a tie). A reveal never holds what is still hidden.
 */
export interface ServedStep {
  done: boolean;
  reveal: unknown;
  payoutMult: number;
}

/** What a served kind's record carries: the seat's choices in order. For a wager, `moves[0]` is the stake's index. */
export interface MovesAnswer {
  moves: number[];
}

/** Longest list an answer may carry, so a hostile payload costs nothing to judge. */
export const MAX_LIST = 400;

/** Every two levels of difficulty above 1 add one step, as for the six older kinds (GDD 3.16). */
export const extraSteps = (difficulty: number): number =>
  Math.floor((Math.max(1, Math.min(5, difficulty)) - 1) / 2);

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `v` as a list of finite numbers no longer than `MAX_LIST`, or null. */
export const numList = (v: unknown): number[] | null =>
  Array.isArray(v) && v.length <= MAX_LIST && v.every(isNum) ? (v as number[]) : null;

/** `v` as a list of whole numbers from 0 up to (not including) `below`, or null. */
export const intList = (v: unknown, below = Number.MAX_SAFE_INTEGER): number[] | null => {
  const list = numList(v);
  return list !== null && list.every((n) => Number.isInteger(n) && n >= 0 && n < below) ? list : null;
};

/** The `moves` of a served kind's answer, or null for a malformed one. */
export const movesOf = (answer: unknown): number[] | null =>
  typeof answer === 'object' && answer !== null ? intList((answer as { moves?: unknown }).moves) : null;

/** Whether `x` lies in the band that starts at `start` and is `frac` wide. */
export const inBand = (x: number, start: number, frac: number): boolean => x >= start && x <= start + frac;

/** A whole number from 0 up to (not including) `n`, drawn from `rng`. */
export const pick = (rng: Rng, n: number): number => Math.min(n - 1, Math.floor(rng() * n));

/** Whether `times` are seconds that never go backwards and never go below zero. */
export const ascending = (times: readonly number[]): boolean =>
  times.every((t, i) => t >= 0 && (i === 0 || t >= times[i - 1]!));
