// Rake and set at the brick oven (GDD 3.35, A620): the `rake` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/rake.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game, in two parts. RAKE: the bed is `coals` heaps of uneven height. The rake's head rides at a height; moving
// it from one heap to the next drags everything of the first heap that stands above the head onto the second. The bed
// is flat when every heap lies within `flatTolerance` of the level (the mean: raking loses nothing). SET: a glow then
// breathes along the flat bed, `glowFrac` wide; each of `timbers` billets is dropped at a place and takes when its
// middle lands on the glow. A billet dropped off the glow is spent, and there are `spares` to spare.
import type { RakeBases } from './bases';
import { type KindBoard, type Rng, extraSteps, inBand, isNum, pick } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface RakePublic {
  /** The height of each heap, 0 (the hearth floor) to 1. */
  heaps: number[];
  /** The level the bed is raked to: the mean of the heaps. */
  level: number;
  /** How far from the level a heap may lie; it narrows with the difficulty. */
  flatTolerance: number;
  timbers: number;
  /** Billets that may miss the glow. */
  spares: number;
  glowFrac: number;
  /** The glow travels the bed and back once in this many seconds; shorter on a harder board. */
  glowPeriodS: number;
  /** Where in its travel the glow stands when the board opens, 0 to 1. */
  glowPhase: number;
  /** The least time between two drops. */
  dropGapS: number;
  /** The longest record of rake strokes the server reads. */
  maxStrokes: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type RakeSolution = RakePublic;
/** The rake's head, at height `h`, drawn from heap `from` onto the heap beside it, `to`. */
export interface RakeStroke {
  t: number;
  from: number;
  to: number;
  h: number;
}
/** A billet let go with its middle at `x`, 0 to 1 along the bed. */
export interface RakeDrop {
  t: number;
  x: number;
}
/** The record of play: every stroke that moved coal, then every drop. Times are seconds since the board opened. */
export interface RakeAnswer {
  strokes: RakeStroke[];
  drops: RakeDrop[];
}

export type RakeOutcome = 'set' | 'spent' | 'incomplete' | 'invalid';

const TOLERANCE_PER_LEVEL = 0.1;
const GLOW_PERIOD_S = 7;
const GLOW_FASTER_PER_LEVEL = 0.9;
const SPARES = 2;
const DROP_GAP_S = 0.4;
const MAX_STROKES = 200;
const EPS = 0.005;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** Where the glow's band starts at `t` seconds, 0 to `1 - glowFrac` along the bed. */
export function glowStartAt(
  s: Pick<RakePublic, 'glowFrac' | 'glowPeriodS' | 'glowPhase'>,
  t: number,
): number {
  return (1 - s.glowFrac) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t / s.glowPeriodS + s.glowPhase)));
}

/** Whether every heap lies within the tolerance of the level. */
export function bedFlat(heaps: readonly number[], level: number, tolerance: number): boolean {
  return heaps.every((h) => Math.abs(h - level) <= tolerance + 1e-9);
}

/** One stroke on `heaps`, in place: what stands above the head on `from` lands on `to`. Returns what moved. */
export function rakeStroke(heaps: number[], from: number, to: number, h: number): number {
  const moved = Math.max(0, heaps[from]! - h);
  heaps[from] = heaps[from]! - moved;
  heaps[to] = heaps[to]! + moved;
  return moved;
}

export function generate(difficulty: number, rng: Rng, b: RakeBases): KindBoard<RakePublic, RakeSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const n = b.coals + extraSteps(d);
  const heaps = Array.from({ length: n }, () => round3(0.2 + rng() * 0.6));
  // One heap is always a peak and another a hollow, so no bed is dealt flat.
  const peak = pick(rng, n);
  const hollow = (peak + 1 + pick(rng, n - 1)) % n;
  heaps[peak] = round3(0.85 + rng() * 0.15);
  heaps[hollow] = round3(0.05 + rng() * 0.1);
  const pub: RakePublic = {
    heaps,
    level: heaps.reduce((a, x) => a + x, 0) / n,
    flatTolerance: round3(b.flatTolerance * (1 - TOLERANCE_PER_LEVEL * (d - 1))),
    timbers: b.timbers,
    spares: SPARES,
    glowFrac: b.glowFrac,
    glowPeriodS: round3(GLOW_PERIOD_S - GLOW_FASTER_PER_LEVEL * (d - 1)),
    glowPhase: round3(rng()),
    dropGapS: DROP_GAP_S,
    maxStrokes: MAX_STROKES,
    timeLimitS: b.timeLimitS,
  };
  return { public: pub, solution: { ...pub, heaps: [...heaps] } };
}

function listOf<T>(v: unknown, max: number, read: (o: Record<string, unknown>) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (const raw of v as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const item = read(raw as Record<string, unknown>);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

/**
 * Replays the record against the board (the client's `RakeModel`): the strokes must leave the bed flat, every drop
 * comes after the last stroke and `dropGapS` after the drop before it, and nothing follows the last billet. `set` is
 * the only right answer.
 */
export function rakeOutcome(s: RakeSolution, answer: unknown): RakeOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const a = answer as { strokes?: unknown; drops?: unknown };
  const n = s.heaps.length;
  const strokes = listOf<RakeStroke>(a.strokes, s.maxStrokes, ({ t, from, to, h }) =>
    isNum(t) && isNum(from) && isNum(to) && isNum(h) ? { t, from, to, h } : null,
  );
  const drops = listOf<RakeDrop>(a.drops, s.timbers + s.spares, ({ t, x }) =>
    isNum(t) && isNum(x) ? { t, x } : null,
  );
  if (strokes === null || drops === null || strokes.length === 0) return 'invalid';
  const heaps = [...s.heaps];
  let lastT = 0;
  for (const k of strokes) {
    if (!Number.isInteger(k.from) || !Number.isInteger(k.to)) return 'invalid';
    if (k.from < 0 || k.from >= n || k.to < 0 || k.to >= n || Math.abs(k.from - k.to) !== 1) return 'invalid';
    if (k.h < 0 || k.h > 1 || k.t < lastT - 1e-9 || k.t > s.timeLimitS + EPS) return 'invalid';
    lastT = k.t;
    rakeStroke(heaps, k.from, k.to, k.h);
  }
  if (!bedFlat(heaps, s.level, s.flatTolerance)) return drops.length === 0 ? 'incomplete' : 'invalid';
  let set = 0;
  let missed = 0;
  let gapFrom = -Infinity;
  for (const p of drops) {
    if (set >= s.timbers || missed > s.spares) return 'invalid';
    if (p.x < 0 || p.x > 1 || p.t < lastT - 1e-9 || p.t > s.timeLimitS + EPS) return 'invalid';
    if (p.t - gapFrom < s.dropGapS - EPS) return 'invalid';
    lastT = p.t;
    gapFrom = p.t;
    if (inBand(p.x, glowStartAt(s, p.t), s.glowFrac)) set += 1;
    else missed += 1;
  }
  if (missed > s.spares) return 'spent';
  return set >= s.timbers ? 'set' : 'incomplete';
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: RakeSolution, answer: unknown): boolean {
  return rakeOutcome(s, answer) === 'set';
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: RakeSolution): RakeAnswer {
  const heaps = [...s.heaps];
  const n = heaps.length;
  const strokes: RakeStroke[] = [];
  let t = 0;
  // Sweeps at the level, one way and back, leave the bed flat: the first carries every peak to the far end, the
  // second fills what the first left hollow.
  for (let sweep = 0; sweep < 8 && !bedFlat(heaps, s.level, s.flatTolerance / 2); sweep++) {
    const right = sweep % 2 === 0;
    for (let i = 0; i < n - 1; i++) {
      const from = right ? i : n - 1 - i;
      const to = right ? from + 1 : from - 1;
      if (rakeStroke(heaps, from, to, s.level) <= 0) continue;
      t = round3(t + 0.2);
      strokes.push({ t, from, to, h: s.level });
    }
  }
  // A bed the tolerance already holds still needs one stroke for a record: one above every heap, which moves nothing.
  if (strokes.length === 0) strokes.push({ t: 0.2, from: 0, to: 1, h: 1 });
  const drops: RakeDrop[] = [];
  for (let i = 0; i < s.timbers; i++) {
    t = round3(t + s.dropGapS + 0.2);
    drops.push({ t, x: round3(glowStartAt(s, t) + s.glowFrac / 2) });
  }
  return { strokes, drops };
}
