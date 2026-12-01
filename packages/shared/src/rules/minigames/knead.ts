// Kneading at the trough (GDD 3.35, A620): the `knead` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/knead.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game: `folds` strokes, each a push and a fold. A push is a hold: the dough stretches to one side for as long as
// the heel of the hand stays on it, and has to be let go while the stretch stands inside that stroke's ready window
// (somewhere between `pushMinS` and `pushMaxS`). A push let go under `tearBelowS` tears the dough, and more than
// `maxTears` tears spoil it. After a good push the flap is folded back over the dough: the fold travels the way
// opposite to the stretch. A wrong fold, a push let go early or held slack costs the stroke and no more.
import type { KneadBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum, pick } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface KneadPublic {
  folds: number;
  /** The side the dough stretches to at each stroke: 0 up, 1 right, 2 down, 3 left. Never the same side twice in a row. */
  sides: number[];
  /** Where each stroke's ready window opens, in seconds of push. */
  readyS: number[];
  /** How long every ready window stays open, in seconds; it narrows with the difficulty. */
  readyLenS: number;
  tearBelowS: number;
  maxTears: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type KneadSolution = KneadPublic;
/** One push: when it was let go (seconds since the board opened), how long it lasted, and the way the flap was folded
 * after it (0 up, 1 right, 2 down, 3 left), or -1 when no fold followed. */
export interface KneadStroke {
  t: number;
  pushS: number;
  fold: number;
}
/** The record of play: every push in order. */
export interface KneadAnswer {
  strokes: KneadStroke[];
}

export type KneadOutcome = 'kneaded' | 'torn' | 'incomplete' | 'invalid';

/** Each level of difficulty above 1 takes this share off the ready window. */
const NARROW_PER_LEVEL = 0.15;
/** Slack for the three-decimal rounding of a record's times. */
const EPS = 0.005;
/** The pause the solved record leaves between two pushes: the fold. */
const SOLVE_FOLD_S = 0.3;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** The way a flap stretched to `side` folds back. */
export const foldBack = (side: number): number => (side + 2) % 4;

export function generate(difficulty: number, rng: Rng, b: KneadBases): KindBoard<KneadPublic, KneadSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const folds = b.folds + Math.floor((d - 1) / 2);
  const span = b.pushMaxS - b.pushMinS;
  const readyLenS = round3(span * (1 - NARROW_PER_LEVEL * (d - 1)));
  const sides: number[] = [];
  const readyS: number[] = [];
  for (let i = 0; i < folds; i++) {
    sides.push(i === 0 ? pick(rng, 4) : (sides[i - 1]! + 1 + pick(rng, 3)) % 4);
    readyS.push(round3(b.pushMinS + rng() * (span - readyLenS)));
  }
  const pub: KneadPublic = {
    folds,
    sides,
    readyS,
    readyLenS,
    tearBelowS: b.tearBelowS,
    maxTears: b.maxTears,
    timeLimitS: b.timeLimitS,
  };
  return { public: pub, solution: { ...pub, sides: [...sides], readyS: [...readyS] } };
}

function strokesOf(v: unknown): KneadStroke[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_LIST) return null;
  const out: KneadStroke[] = [];
  for (const raw of v as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { t, pushS, fold } = raw as { t?: unknown; pushS?: unknown; fold?: unknown };
    if (!isNum(t) || !isNum(pushS) || !isNum(fold)) return null;
    if (!Number.isInteger(fold) || fold < -1 || fold > 3) return null;
    out.push({ t, pushS, fold });
  }
  return out;
}

/**
 * Replays the pushes against the board (the client's `KneadModel`): pushes never overlap, none ends after the time
 * limit, and nothing follows the last fold. `kneaded` is the only right answer.
 */
export function kneadOutcome(s: KneadSolution, answer: unknown): KneadOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const strokes = strokesOf((answer as { strokes?: unknown }).strokes);
  if (strokes === null) return 'invalid';
  let folded = 0;
  let tears = 0;
  let lastT = 0;
  for (const k of strokes) {
    if (folded >= s.folds || tears > s.maxTears) return 'invalid';
    if (k.pushS <= 0 || k.t > s.timeLimitS + EPS || k.t - k.pushS < lastT - EPS) return 'invalid';
    lastT = k.t;
    if (k.pushS < s.tearBelowS) {
      tears += 1;
      continue;
    }
    const opens = s.readyS[folded]!;
    const ready = k.pushS >= opens - 1e-9 && k.pushS <= opens + s.readyLenS + 1e-9;
    if (ready && k.fold === foldBack(s.sides[folded]!)) folded += 1;
  }
  if (tears > s.maxTears) return 'torn';
  return folded >= s.folds ? 'kneaded' : 'incomplete';
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: KneadSolution, answer: unknown): boolean {
  return kneadOutcome(s, answer) === 'kneaded';
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: KneadSolution): KneadAnswer {
  const strokes: KneadStroke[] = [];
  let t = 0;
  for (let i = 0; i < s.folds; i++) {
    const pushS = round3(s.readyS[i]! + s.readyLenS / 2);
    t = round3(t + pushS + SOLVE_FOLD_S);
    strokes.push({ t, pushS, fold: foldBack(s.sides[i]!) });
  }
  return { strokes };
}
