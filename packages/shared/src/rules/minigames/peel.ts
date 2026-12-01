// The peel at the bakery oven (GDD 3.35, A620): the `peel` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/peel.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// PLACEHOLDER (phase 1): a one-step board. The server draws a mark, the widget's one control answers with it, and
// `check` accepts that record only. The real game: slide each loaf in and pull it inside the baked band, before it burns.
import type { PeelBases } from './bases';
import { type KindBoard, type Rng, intList, pick } from './util';

/** What the seat's client receives: the board it draws. */
export interface PeelPublic {
  steps: number;
  /** The mark the one step asks for, 0 to `MARKS - 1`. */
  mark: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against. Nothing here is secret in the placeholder. */
export type PeelSolution = PeelPublic;
/** The record of play: the mark answered at each step, in order. */
export interface PeelAnswer {
  marks: number[];
}

const MARKS = 6;

export function generate(_difficulty: number, rng: Rng, b: PeelBases): KindBoard<PeelPublic, PeelSolution> {
  const pub: PeelPublic = { steps: 1, mark: pick(rng, MARKS), timeLimitS: b.timeLimitS };
  return { public: pub, solution: { ...pub } };
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: PeelSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const marks = intList((answer as { marks?: unknown }).marks, MARKS);
  return marks !== null && marks.length === s.steps && marks[0] === s.mark;
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: PeelSolution): PeelAnswer {
  return { marks: [s.mark] };
}
