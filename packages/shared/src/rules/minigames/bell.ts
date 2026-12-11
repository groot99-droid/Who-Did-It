// Ringing the chapel bell (GDD 3.35, A620, reworked after the owner's play): the `bell` kind's rule, pure. BUILDER-OWNED:
// this file and its test (`packages/shared/test/minigames/bell.test.ts`) belong to the kind's builder;
// `docs/minigames/README.md` is the contract. The four exports below keep their names and signatures; the types are
// the builder's to reshape.
//
// The game. The bell swings from one end of its arc to the other and back, and at each end it hangs for a moment:
// the `tops` are those moments, drawn by the server, a little uneven so the swing is watched and not counted. A pull
// is one press of the rope. A pull while the bell is at an end (within half of `bandS` of a top that has not been
// rung) sounds a stroke of the hour: Perfect if it is within half of `perfectS` of the top, Good otherwise. A pull at
// any other moment is Early (the bell had not reached the end), Late (it had left it) or Again (that end was rung
// already): it sounds nothing and is a weak pull. Weak pulls may happen `maxWeak` times; one more spoils the ring. The
// record is the time of every pull, in order; `bellRead` replays it.
import type { BellBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum } from './util';

/** What the seat's client receives: the board it draws. The tops are a rhythm to watch, not a secret. */
export interface BellPublic {
  /** The strokes the hour asks for. */
  strokes: number;
  /** The moments the bell hangs at an end of its arc, seconds since the board opened, ascending. */
  tops: number[];
  /** The width of the moment around a top in which a pull rings a stroke, seconds. */
  bandS: number;
  /** The width of the middle of that moment in which the stroke is Perfect, seconds. */
  perfectS: number;
  /** Weak pulls the ring forgives. */
  maxWeak: number;
  /** The time one swing takes, before the board's unevenness. */
  periodS: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type BellSolution = BellPublic;
/** The record of play: the time of every pull (seconds since the board opened), in order, right and weak alike. */
export interface BellAnswer {
  pulls: number[];
}

/** What a pull came to. Perfect and Good ring a stroke; Early, Late and Again are weak and ring nothing. */
export type BellVerdict = 'perfect' | 'good' | 'early' | 'late' | 'again';
export type BellOutcome = 'rung' | 'spoiled' | 'short' | 'invalid';
export interface BellReading {
  outcome: BellOutcome;
  /** Strokes sounded, Perfect and Good alike. */
  strokes: number;
  /** Of those, the Perfect ones. */
  perfect: number;
  /** Weak pulls so far. */
  weak: number;
  /** The verdict of every pull read, in order. */
  verdicts: BellVerdict[];
}

const ms = (t: number): number => Math.round(t * 1000) / 1000;

export function generate(difficulty: number, rng: Rng, b: BellBases): KindBoard<BellPublic, BellSolution> {
  const level = Math.max(1, Math.min(5, difficulty));
  const spread = b.spreadPerLevel * (level - 1);
  const tops: number[] = [];
  // The first moment comes after a whole swing at least, so the ringer sees the bell travel before the first pull.
  let t = b.periodS * (1 + 0.25 * rng());
  while (t < b.timeLimitS && tops.length < MAX_LIST) {
    tops.push(ms(t));
    t += b.periodS * (1 + spread * (2 * rng() - 1));
  }
  const bandS = ms((b.bandFrac * b.periodS) / (1 + b.narrowPerLevel * (level - 1)));
  const pub: BellPublic = {
    strokes: b.pulls + (level - 1),
    tops,
    bandS,
    perfectS: ms(bandS * b.perfectFrac),
    maxWeak: b.maxWeak,
    periodS: b.periodS,
    timeLimitS: b.timeLimitS,
  };
  return { public: pub, solution: { ...pub, tops: [...tops] } };
}

/** The index of the top nearest `t`, or -1 for a board with none. */
export function bellTopNear(tops: readonly number[], t: number): number {
  let best = -1;
  for (let i = 0; i < tops.length; i++) {
    if (best < 0 || Math.abs(tops[i]! - t) < Math.abs(tops[best]! - t)) best = i;
    else if (tops[i]! > t) break;
  }
  return best;
}

/**
 * What a pull at `t` comes to, given the last top already rung (`rungTop`, -1 for none): the rule's own reading, which
 * the widget repeats. `top` is the index it was judged against.
 */
export function bellJudge(
  s: Pick<BellPublic, 'tops' | 'bandS' | 'perfectS'>,
  rungTop: number,
  t: number,
): { verdict: BellVerdict; top: number } {
  const top = bellTopNear(s.tops, t);
  if (top < 0) return { verdict: 'late', top };
  const off = t - s.tops[top]!;
  if (Math.abs(off) > s.bandS / 2) return { verdict: off < 0 ? 'early' : 'late', top };
  if (top <= rungTop) return { verdict: 'again', top };
  return { verdict: Math.abs(off) <= s.perfectS / 2 ? 'perfect' : 'good', top };
}

/**
 * Replays the pulls against the swing (the client's `BellModel` repeats it). `rung`: the hour's strokes sounded with no
 * more than `maxWeak` weak pulls. `spoiled`: one weak pull too many. `short`: the record ends before the hour is out.
 * `invalid`: a malformed record, pulls out of order or after the time, or anything after the ring is over.
 */
export function bellRead(s: BellSolution, pulls: unknown): BellReading {
  const bad: BellReading = { outcome: 'invalid', strokes: 0, perfect: 0, weak: 0, verdicts: [] };
  if (!Array.isArray(pulls) || pulls.length === 0 || pulls.length > MAX_LIST) return bad;
  let strokes = 0;
  let perfect = 0;
  let weak = 0;
  let last = -Infinity;
  let rungTop = -1;
  let outcome: BellOutcome = 'short';
  const verdicts: BellVerdict[] = [];
  for (const t of pulls as unknown[]) {
    if (!isNum(t) || t < 0 || t <= last || t > s.timeLimitS || outcome !== 'short') return bad;
    last = t;
    const j = bellJudge(s, rungTop, t);
    verdicts.push(j.verdict);
    if (j.verdict === 'perfect' || j.verdict === 'good') {
      rungTop = j.top;
      strokes += 1;
      if (j.verdict === 'perfect') perfect += 1;
    } else weak += 1;
    if (weak > s.maxWeak) outcome = 'spoiled';
    else if (strokes >= s.strokes) outcome = 'rung';
  }
  return { outcome, strokes, perfect, weak, verdicts };
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: BellSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  return bellRead(s, (answer as { pulls?: unknown }).pulls).outcome === 'rung';
}

/** A right record for the board: a pull at each of the first tops. */
export function solve(s: BellSolution): BellAnswer {
  return { pulls: s.tops.slice(0, s.strokes) };
}
