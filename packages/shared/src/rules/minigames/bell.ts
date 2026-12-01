// Ringing the chapel bell (GDD 3.35, A620): the `bell` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/bell.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game. The bell is up and swinging, and its rope rises to the ringer's hands once a swing: the `tops` are
// those moments, drawn by the server, a little uneven so the rope is watched and not counted. A pull is a grab of
// the rope and a draw on it. A grab on the swing (within half of `bandS` of a top that has not been rung) sounds a
// stroke of the hour; drawn less than `weakBelow` of the rope's length it is a weak clang, which still counts but
// may happen `maxWeak` times only. A grab off the swing checks the bell: no stroke, and a weak clang all the same.
// One weak clang more than `maxWeak` spoils the ring. The record is every pull, in order; `bellRead` replays it.
import type { BellBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, extraSteps, isNum } from './util';

/** What the seat's client receives: the board it draws. The tops are a rhythm to keep, not a secret. */
export interface BellPublic {
  /** The strokes the hour asks for. */
  strokes: number;
  /** The moments the rope is at the top of its rise, seconds since the board opened, ascending. */
  tops: number[];
  /** The width of the moment around a top in which a grab is on the swing, seconds. */
  bandS: number;
  /** A pull drawn less than this share of the rope is a weak clang. */
  weakBelow: number;
  /** Weak clangs the ring forgives. */
  maxWeak: number;
  /** A held pull (a key, the button) draws the whole rope in this many seconds. */
  pullS: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type BellSolution = BellPublic;
/** One pull: when the rope was grabbed (seconds since the board opened) and how much of it was drawn, 0 to 1. */
export interface BellPull {
  t: number;
  len: number;
}
/** The record of play: every pull, in order, clean and weak alike. */
export interface BellAnswer {
  pulls: BellPull[];
}

export type BellOutcome = 'rung' | 'spoiled' | 'short' | 'invalid';
export interface BellReading {
  outcome: BellOutcome;
  /** Strokes sounded, weak ones among them. */
  strokes: number;
  weak: number;
}

/** Each level of difficulty above 1 makes the swing this much less even (a share of the period, either way). */
const SPREAD_PER_LEVEL = 0.06;
/** Each level above 1 takes this share off the moment a grab may land in. */
const NARROW_PER_LEVEL = 0.1;
/** A held pull draws the whole rope in this share of the period. */
const PULL_FRAC = 0.25;

const ms = (t: number): number => Math.round(t * 1000) / 1000;

export function generate(difficulty: number, rng: Rng, b: BellBases): KindBoard<BellPublic, BellSolution> {
  const level = Math.max(1, Math.min(5, difficulty));
  const spread = SPREAD_PER_LEVEL * (level - 1);
  const tops: number[] = [];
  // The first rise comes after most of a swing, so the ringer sees the rope travel before the first grab.
  let t = b.periodS * (0.75 + 0.5 * rng());
  while (t < b.timeLimitS && tops.length < MAX_LIST) {
    tops.push(ms(t));
    t += b.periodS * (1 + spread * (2 * rng() - 1));
  }
  const pub: BellPublic = {
    strokes: b.pulls + extraSteps(level),
    tops,
    bandS: ms(b.bandFrac * b.periodS * (1 - NARROW_PER_LEVEL * (level - 1))),
    weakBelow: b.weakBelow,
    maxWeak: b.maxWeak,
    pullS: ms(b.periodS * PULL_FRAC),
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
 * Replays the pulls against the swing (the client's `BellModel` repeats it). `rung`: the hour's strokes sounded with
 * no more than `maxWeak` weak clangs. `spoiled`: one weak clang too many. `short`: the record ends before the hour
 * is out. `invalid`: a malformed record, pulls out of order or after the time, or anything after the ring is over.
 */
export function bellRead(s: BellSolution, pulls: unknown): BellReading {
  const bad: BellReading = { outcome: 'invalid', strokes: 0, weak: 0 };
  if (!Array.isArray(pulls) || pulls.length === 0 || pulls.length > MAX_LIST) return bad;
  let strokes = 0;
  let weak = 0;
  let last = -Infinity;
  let rungTop = -1;
  let outcome: BellOutcome = 'short';
  for (const p of pulls as Array<Record<string, unknown> | null>) {
    if (typeof p !== 'object' || p === null) return bad;
    const { t, len } = p;
    if (!isNum(t) || !isNum(len) || len < 0 || len > 1) return bad;
    if (t < 0 || t <= last || t > s.timeLimitS || outcome !== 'short') return bad;
    last = t;
    const top = bellTopNear(s.tops, t);
    const on = top > rungTop && Math.abs(s.tops[top]! - t) <= s.bandS / 2;
    if (on) {
      rungTop = top;
      strokes += 1;
    }
    if (!on || len < s.weakBelow) weak += 1;
    if (weak > s.maxWeak) outcome = 'spoiled';
    else if (strokes >= s.strokes) outcome = 'rung';
  }
  return { outcome, strokes, weak };
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: BellSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  return bellRead(s, (answer as { pulls?: unknown }).pulls).outcome === 'rung';
}

/** A right record for the board: a whole pull at each of the first tops. */
export function solve(s: BellSolution): BellAnswer {
  return { pulls: s.tops.slice(0, s.strokes).map((t) => ({ t, len: 1 })) };
}
