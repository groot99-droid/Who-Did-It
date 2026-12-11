// Kneading at the trough (GDD 3.35, A620, reworked after the owner's play): the `knead` kind's rule, pure.
// BUILDER-OWNED: this file and its test (`packages/shared/test/minigames/knead.test.ts`) belong to the kind's builder;
// `docs/minigames/README.md` is the contract. The exports keep their names; the types are the builder's to reshape.
//
// The goal is one number: the dough's smoothness, 0 to `goal` (100). Each cycle is two beats. PUSH: hold while a ring
// fills over `ringS` seconds and let go inside the green zone that cycle shows. FOLD: swipe or press the arrow the
// dough shows. A push in the green and the right fold add the full `goodGain`; a push just off the green (inside the
// margin either side) adds only `poorGain`. A push let go far too soon (rushed), held far too long (overworked) or a
// wrong fold tears the dough, and the `spoilAt`th tear spoils it. There is no clock: the pace is the player's. The
// difficulty narrows the green zone and shrinks each cycle's gain, so more cycles are needed and each is harder.
//
// The cycles are not listed in the board: the board carries a `seed`, and cycle `n` (the nth push, whatever came of
// the ones before) takes its zone and its fold from `seed` and `n`. So the board is as long as the play needs.
import type { KneadBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface KneadPublic {
  seed: number;
  /** The smoothness that wins the board. */
  goal: number;
  /** How long the ring takes to fill, in seconds. */
  ringS: number;
  /** The green zone's length as a share of the ring; it narrows with the difficulty. */
  zoneLen: number;
  /** How far outside the green a push still holds (poor, no tear), as a share of the ring. */
  margin: number;
  /** The least and the most of the ring a zone may start after and end before. */
  zoneMin: number;
  zoneMax: number;
  /** Smoothness added by a push in the green, and by one in the margin. */
  goodGain: number;
  poorGain: number;
  /** The nth tear that spoils the dough. */
  spoilAt: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type KneadSolution = KneadPublic;
/** One cycle: when the push was let go (seconds since the board opened), how long it lasted, and the way the dough was
 * folded after it (0 up, 1 right, 2 down, 3 left), or -1 when a rushed push tore it before any fold. */
export interface KneadStroke {
  t: number;
  pushS: number;
  fold: number;
}
/** The record of play: every cycle in order. */
export interface KneadAnswer {
  strokes: KneadStroke[];
}

export type KneadOutcome = 'kneaded' | 'torn' | 'incomplete' | 'invalid';
/** How a push came to be judged: in the green, just off it, or a tear for being too soon or too long. */
export type KneadGrade = 'good' | 'poor' | 'rushed' | 'tough';

/** Slack for the three-decimal rounding of a record's times. */
const EPS = 0.005;
/** The pause the solved record leaves between two cycles: the fold. */
const SOLVE_FOLD_S = 0.4;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** The way a flap stretched to `side` folds back (0 up, 1 right, 2 down, 3 left). */
export const foldBack = (side: number): number => (side + 2) % 4;

/** A number in [0, 1) from the seed, the cycle and a salt: the board's own dice, the same on both sides. */
function unit(seed: number, n: number, salt: number): number {
  let x = (seed ^ Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967296;
}

/** Where cycle `n`'s green zone starts, as a share of the ring. */
export function kneadZone(p: KneadPublic, n: number): number {
  return round3(p.zoneMin + unit(p.seed, n, 1) * (p.zoneMax - p.zoneMin - p.zoneLen));
}

/** The way cycle `n` is folded (0 up, 1 right, 2 down, 3 left). */
export function kneadFold(p: KneadPublic, n: number): number {
  return Math.min(3, Math.floor(unit(p.seed, n, 2) * 4));
}

/** How a push of `pushS` seconds is judged against cycle `n`'s zone. */
export function kneadGrade(p: KneadPublic, n: number, pushS: number): KneadGrade {
  const f = pushS / p.ringS;
  const start = kneadZone(p, n);
  const eps = 1e-9;
  if (f < start - p.margin - eps) return 'rushed';
  if (f > start + p.zoneLen + p.margin + eps) return 'tough';
  return f >= start - eps && f <= start + p.zoneLen + eps ? 'good' : 'poor';
}

/** Where a play stands: the replay's whole memory. */
export interface KneadState {
  /** Cycles begun so far: the index of the next. */
  n: number;
  smooth: number;
  tears: number;
}

export const kneadStart = (): KneadState => ({ n: 0, smooth: 0, tears: 0 });
export const kneadWon = (p: KneadPublic, s: KneadState): boolean => s.smooth >= p.goal;
export const kneadSpoiled = (p: KneadPublic, s: KneadState): boolean => s.tears >= p.spoilAt;

/** What a push alone is worth if its fold is right. */
export const kneadGain = (p: KneadPublic, g: KneadGrade): number =>
  g === 'good' ? p.goodGain : g === 'poor' ? p.poorGain : 0;

/**
 * One cycle of the replay: the push (`pushS`) and the fold after it (`fold`, -1 if a tear came first). Moves `s` on and
 * says how the push was judged and whether the fold was right. The widget plays each cycle through this too.
 */
export function kneadApply(
  p: KneadPublic,
  s: KneadState,
  pushS: number,
  fold: number,
): { grade: KneadGrade; foldOk: boolean } {
  const grade = kneadGrade(p, s.n, pushS);
  const foldOk = grade !== 'rushed' && grade !== 'tough' && fold === kneadFold(p, s.n);
  if (grade === 'rushed' || grade === 'tough' || !foldOk) s.tears += 1;
  else s.smooth = Math.min(p.goal, s.smooth + kneadGain(p, grade));
  s.n += 1;
  return { grade, foldOk };
}

/** The cycles every difficulty deals a board for, as a count of perfect ones. */
export const kneadCycles = (p: KneadPublic): number => Math.ceil(p.goal / p.goodGain);

export function generate(difficulty: number, rng: Rng, b: KneadBases): KindBoard<KneadPublic, KneadSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const zoneLen = b.zoneLens[d - 1]!;
  const goodGain = Math.max(1, b.goodGain - b.gainLossPerLevel * (d - 1));
  const pub: KneadPublic = {
    seed: Math.floor(rng() * 2147483647),
    goal: 100,
    ringS: b.ringS,
    zoneLen,
    margin: round3(zoneLen * b.marginShare),
    zoneMin: b.zoneMin,
    zoneMax: b.zoneMax,
    goodGain,
    poorGain: Math.max(1, Math.round(goodGain * b.poorShare)),
    spoilAt: b.spoilAt,
  };
  return { public: pub, solution: { ...pub } };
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
 * Replays the cycles against the board (the client's `KneadModel` does the same): a push is no longer than the ring and
 * does not begin before the last was let go, and nothing follows the cycle that wins or the one that spoils. `kneaded`
 * is the only right answer.
 */
export function kneadOutcome(s: KneadSolution, answer: unknown): KneadOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const strokes = strokesOf((answer as { strokes?: unknown }).strokes);
  if (strokes === null) return 'invalid';
  const st = kneadStart();
  let lastT = 0;
  for (const k of strokes) {
    if (kneadWon(s, st) || kneadSpoiled(s, st)) return 'invalid';
    if (k.pushS <= 0 || k.pushS > s.ringS + EPS || k.t < 0 || k.t - k.pushS < lastT - EPS) return 'invalid';
    lastT = k.t;
    const grade = kneadGrade(s, st.n, k.pushS);
    // A push that tore the dough has no fold; one that did not has to be followed by one.
    const tore = grade === 'rushed' || grade === 'tough';
    if (!tore && k.fold < 0) return 'invalid';
    kneadApply(s, st, k.pushS, tore ? -1 : k.fold);
  }
  if (kneadSpoiled(s, st)) return 'torn';
  return kneadWon(s, st) ? 'kneaded' : 'incomplete';
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: KneadSolution, answer: unknown): boolean {
  return kneadOutcome(s, answer) === 'kneaded';
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: KneadSolution): KneadAnswer {
  const strokes: KneadStroke[] = [];
  const st = kneadStart();
  let t = 0;
  while (!kneadWon(s, st)) {
    const n = st.n;
    const pushS = round3((kneadZone(s, n) + s.zoneLen / 2) * s.ringS);
    t = round3(t + pushS + SOLVE_FOLD_S);
    const fold = kneadFold(s, n);
    strokes.push({ t, pushS, fold });
    kneadApply(s, st, pushS, fold);
  }
  return { strokes };
}
