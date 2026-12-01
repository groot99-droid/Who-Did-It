// Darts at the tavern board (GDD 3.35, A620): the `darts` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/darts.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// PLACEHOLDER (phase 1): a one-step board. The server draws a mark, the widget's one control answers with it, and
// `check` accepts that record only. The real game: throw `throws` darts at a swaying aim and reach `targetScore`.
import type { DartsBases } from './bases';
import { type KindBoard, type Rng, intList, pick } from './util';

/** What the seat's client receives: the board it draws. */
export interface DartsPublic {
  steps: number;
  /** The mark the one step asks for, 0 to `MARKS - 1`. */
  mark: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against. Nothing here is secret in the placeholder. */
export type DartsSolution = DartsPublic;
/** The record of play: the mark answered at each step, in order. */
export interface DartsAnswer {
  marks: number[];
}

const MARKS = 6;

export function generate(
  _difficulty: number,
  rng: Rng,
  b: DartsBases,
): KindBoard<DartsPublic, DartsSolution> {
  const pub: DartsPublic = { steps: 1, mark: pick(rng, MARKS), timeLimitS: b.timeLimitS };
  return { public: pub, solution: { ...pub } };
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: DartsSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const marks = intList((answer as { marks?: unknown }).marks, MARKS);
  return marks !== null && marks.length === s.steps && marks[0] === s.mark;
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: DartsSolution): DartsAnswer {
  return { marks: [s.mark] };
}
