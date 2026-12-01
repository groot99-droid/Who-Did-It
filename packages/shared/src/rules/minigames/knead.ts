// Kneading at the trough (GDD 3.35, A620): the `knead` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/knead.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// PLACEHOLDER (phase 1): a one-step board. The server draws a mark, the widget's one control answers with it, and
// `check` accepts that record only. The real game: push and fold `folds` times; the dough tears when a push is rushed.
import type { KneadBases } from './bases';
import { type KindBoard, type Rng, intList, pick } from './util';

/** What the seat's client receives: the board it draws. */
export interface KneadPublic {
  steps: number;
  /** The mark the one step asks for, 0 to `MARKS - 1`. */
  mark: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against. Nothing here is secret in the placeholder. */
export type KneadSolution = KneadPublic;
/** The record of play: the mark answered at each step, in order. */
export interface KneadAnswer {
  marks: number[];
}

const MARKS = 6;

export function generate(
  _difficulty: number,
  rng: Rng,
  b: KneadBases,
): KindBoard<KneadPublic, KneadSolution> {
  const pub: KneadPublic = { steps: 1, mark: pick(rng, MARKS), timeLimitS: b.timeLimitS };
  return { public: pub, solution: { ...pub } };
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: KneadSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const marks = intList((answer as { marks?: unknown }).marks, MARKS);
  return marks !== null && marks.length === s.steps && marks[0] === s.mark;
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: KneadSolution): KneadAnswer {
  return { marks: [s.mark] };
}
