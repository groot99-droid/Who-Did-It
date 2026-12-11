// Rake and set at the brick oven (GDD 3.35, A620; reworked after the owner's play): the `rake` kind's rule, pure.
// BUILDER-OWNED: this file and its test (`packages/shared/test/minigames/rake.test.ts`) belong to the kind's builder;
// `docs/minigames/README.md` is the contract. The exports `generate`, `check` and `solve` keep their names and
// signatures; the types are the builder's to reshape.
//
// The game, in two phases and with no clock. LEVEL: the bed is a row of coal columns of uneven height, and a line is
// marked across it. The rake is set at a height (`leave`: how many coals stay) and drawn from one column onto the next:
// every coal above its head goes along. The bed is level when every column stands within `tolerance` coals of the line.
// Coal is only moved, never lost, so the line is the mean of the bed. A budget of `strokes` strokes is all the raking
// there is. SET: `timbers` spots then glow along the level bed, each `spotHalf` either side of its centre; a billet is
// let go at a place along the bed and takes if it lands on a spot not yet taken. A billet let go off the glow is spent,
// and `spares` of them may be.
//
// The answer is the record of play: every stroke (from, to, leave) and then every billet let go (where). Nothing is
// secret: it is a bed and a few spots.
import type { RakeBases } from './bases';
import { type KindBoard, type Rng, extraSteps, isNum, pick } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface RakePublic {
  /** Coals in each column, left to right. */
  heaps: number[];
  /** The marked line, in coals: the mean of the bed. */
  level: number;
  /** The hearth wall: no column holds more coals than this. */
  depth: number;
  /** How many coals a column may stand off the line and still count as even; it narrows with the difficulty. */
  tolerance: number;
  /** The strokes of the rake the bed allows. */
  strokes: number;
  /** Billets to set, one for each spot. */
  timbers: number;
  /** The middle of each spot, 0 to 1 along the bed, left to right. */
  spots: number[];
  /** How far either side of its middle a billet may lie and still take; it narrows with the difficulty. */
  spotHalf: number;
  /** Billets that may be let go off the glow. */
  spares: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type RakeSolution = RakePublic;
/** One stroke: the rake's head set to leave `leave` coals, drawn from column `from` onto its neighbour `to`. */
export interface RakeStroke {
  from: number;
  to: number;
  leave: number;
}
/** The record of play: every stroke, in order, then where each billet was let go (0 to 1 along the bed). */
export interface RakeAnswer {
  strokes: RakeStroke[];
  sets: number[];
}

export type RakeOutcome = 'set' | 'spent' | 'over' | 'incomplete' | 'invalid';

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** Whether column `i` lies within the tolerance of the line. */
export function columnEven(heaps: readonly number[], i: number, level: number, tolerance: number): boolean {
  return Math.abs(heaps[i]! - level) <= tolerance;
}

/** How many columns lie within the tolerance of the line. */
export function evenColumns(heaps: readonly number[], level: number, tolerance: number): number {
  let n = 0;
  for (let i = 0; i < heaps.length; i++) if (columnEven(heaps, i, level, tolerance)) n += 1;
  return n;
}

/** Whether every column lies within the tolerance of the line. */
export function bedFlat(heaps: readonly number[], level: number, tolerance: number): boolean {
  return evenColumns(heaps, level, tolerance) === heaps.length;
}

/** How many coals a stroke from `from` with the head at `leave` would drag: everything above the head. */
export function strokeMoves(heaps: readonly number[], from: number, leave: number): number {
  return Math.max(0, (heaps[from] ?? 0) - leave);
}

/**
 * Whether the stroke can be made on `heaps`: neighbouring columns on the bed, a head height from the floor to the
 * wall, at least one coal to drag, and room for it on the far side. A stroke that cannot be made is not recorded.
 */
export function strokeAllowed(
  heaps: readonly number[],
  depth: number,
  from: number,
  to: number,
  leave: number,
): boolean {
  const n = heaps.length;
  if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(leave)) return false;
  if (from < 0 || from >= n || to < 0 || to >= n || Math.abs(from - to) !== 1) return false;
  if (leave < 0 || leave > depth) return false;
  const moved = strokeMoves(heaps, from, leave);
  return moved > 0 && heaps[to]! + moved <= depth;
}

/** One stroke on `heaps`, in place: what stands above the head on `from` lands on `to`. Returns what moved. */
export function rakeStroke(heaps: number[], from: number, to: number, leave: number): number {
  const moved = strokeMoves(heaps, from, leave);
  heaps[from] = heaps[from]! - moved;
  heaps[to] = heaps[to]! + moved;
  return moved;
}

/** The spot a billet let go at `x` lies on, among those not in `taken`, or -1. */
export function spotAt(
  s: Pick<RakePublic, 'spots' | 'spotHalf'>,
  x: number,
  taken: readonly boolean[],
): number {
  for (let i = 0; i < s.spots.length; i++)
    if (!taken[i] && Math.abs(x - s.spots[i]!) <= s.spotHalf + 1e-9) return i;
  return -1;
}

/**
 * A way to level `heaps` exactly (every column on the line) in the fewest strokes the rake can make: one stroke across
 * each boundary the coal has to cross, sources before the columns they feed. It is the plan the budget is counted
 * from, and `solve` plays it. Null when the bed cannot be levelled within the wall (a dealt board always can).
 */
export function levelPlan(heaps: readonly number[], level: number, depth: number): RakeStroke[] | null {
  const n = heaps.length;
  const bed = [...heaps];
  // flow[b] is what has to cross the boundary between column b and b + 1: over 0 rightwards, under 0 leftwards.
  const flow: number[] = [];
  let run = 0;
  for (let b = 0; b < n - 1; b++) {
    run += heaps[b]! - level;
    flow.push(run);
  }
  if (run + (heaps[n - 1] ?? 0) - level !== 0) return null;
  const plan: RakeStroke[] = [];
  for (let guard = 0; guard < n * n && flow.some((f) => f !== 0); guard++) {
    for (let i = 0; i < n; i++) {
      const fromLeft = i > 0 ? flow[i - 1]! : 0; // coal still to arrive from the left
      const fromRight = i < n - 1 ? flow[i]! : 0; // coal still to arrive from the right (a negative flow)
      if (fromLeft > 0 || fromRight < 0) continue;
      // Column i waits for nothing: send what it has to send, each way.
      for (const way of [-1, 1] as const) {
        const b = way < 0 ? i - 1 : i;
        if (b < 0 || b >= n - 1) continue;
        const amount = way < 0 ? -flow[b]! : flow[b]!;
        if (amount <= 0) continue;
        const leave = bed[i]! - amount;
        if (!strokeAllowed(bed, depth, i, i + way, leave)) return null;
        rakeStroke(bed, i, i + way, leave);
        plan.push({ from: i, to: i + way, leave });
        flow[b] = 0;
      }
    }
  }
  return flow.every((f) => f === 0) && bed.every((v) => v === level) ? plan : null;
}

export function generate(difficulty: number, rng: Rng, b: RakeBases): KindBoard<RakePublic, RakeSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const n = b.columns + extraSteps(d);
  const depth = b.depth;
  const level = b.level + pick(rng, 2);
  const spread = Math.min(level, depth - level, b.spread + extraSteps(d));
  const timbers = b.timbers + extraSteps(d);
  const tolerance = Math.max(0, b.tolerance - (d - 1) * b.tolerancePerLevel);
  const minStrokes = b.minStrokes + extraSteps(d);
  let heaps: number[] = [];
  let plan: RakeStroke[] | null = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    heaps = Array.from({ length: n }, () => level - spread + pick(rng, 2 * spread + 1));
    // Coal is only moved, so the line is the mean: nudge columns by one until the bed holds exactly `n * level`.
    let guard = 0;
    let total = heaps.reduce((a, x) => a + x, 0);
    while (total !== n * level && guard++ < 400) {
      const i = pick(rng, n);
      const step = total > n * level ? -1 : 1;
      const next = heaps[i]! + step;
      if (next < 0 || next > depth) continue;
      heaps[i] = next;
      total += step;
    }
    if (total !== n * level) continue;
    plan = levelPlan(heaps, level, depth);
    // A board is dealt uneven past the tolerance in at least two columns and takes real raking, never one stroke.
    const off = n - evenColumns(heaps, level, tolerance);
    if (plan !== null && plan.length >= minStrokes && off >= 2 && !bedFlat(heaps, level, tolerance)) break;
    plan = null;
  }
  if (plan === null) {
    // Never reached on the shipped numbers; a fixed bed keeps `generate` total. One peak, one hollow, the rest level.
    heaps = Array.from({ length: n }, () => level);
    heaps[0] = level + spread;
    heaps[n - 1] = level - spread;
    plan = levelPlan(heaps, level, depth) ?? [];
  }
  // The spots: one in each of `timbers` equal slots, placed anywhere in it that leaves the edges clear.
  const spotHalf = round3(b.spotHalf * (1 - b.narrowPerLevel * (d - 1)));
  const slot = 1 / timbers;
  const room = Math.max(0, slot / 2 - spotHalf - 0.02);
  const spots = Array.from({ length: timbers }, (_, i) => round3((i + 0.5) * slot + (rng() * 2 - 1) * room));
  const pub: RakePublic = {
    heaps,
    level,
    depth,
    tolerance,
    strokes: plan.length + Math.max(0, b.slack - (d - 1) * b.slackLessPerLevel),
    timbers,
    spots,
    spotHalf,
    spares: Math.max(0, b.spares - extraSteps(d)),
  };
  return { public: pub, solution: { ...pub, heaps: [...heaps], spots: [...spots] } };
}

function listOf<T>(v: unknown, max: number, read: (o: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (const raw of v as unknown[]) {
    const item = read(raw);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

const readStroke = (raw: unknown): RakeStroke | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const { from, to, leave } = raw as Record<string, unknown>;
  return isNum(from) && isNum(to) && isNum(leave) ? { from, to, leave } : null;
};

/**
 * Replays the record against the board (the client's `RakeModel`): the strokes, each one a stroke the rake can make
 * and no more than the budget, must leave every column within the tolerance of the line; then each billet is let go on
 * a spot not yet taken, and at most `spares` are let go off the glow. `set` is the only right answer.
 */
export function rakeOutcome(s: RakeSolution, answer: unknown): RakeOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const a = answer as { strokes?: unknown; sets?: unknown };
  const strokes = listOf(a.strokes, s.strokes + 1, readStroke);
  if (strokes === null && Array.isArray(a.strokes) && a.strokes.length > s.strokes) return 'over';
  const sets = listOf<number>(a.sets, s.timbers + s.spares, (x) => (isNum(x) ? x : null));
  if (strokes === null || sets === null) return 'invalid';
  if (strokes.length > s.strokes) return 'over';
  const heaps = [...s.heaps];
  for (const k of strokes) {
    if (!strokeAllowed(heaps, s.depth, k.from, k.to, k.leave)) return 'invalid';
    // Once the bed lies level the rake is put away: a stroke after that is not part of any play.
    if (bedFlat(heaps, s.level, s.tolerance)) return 'invalid';
    rakeStroke(heaps, k.from, k.to, k.leave);
  }
  if (!bedFlat(heaps, s.level, s.tolerance)) return sets.length === 0 ? 'incomplete' : 'invalid';
  const taken = s.spots.map(() => false);
  let set = 0;
  let missed = 0;
  for (const x of sets) {
    if (set >= s.timbers || missed > s.spares || x < 0 || x > 1) return 'invalid';
    const at = spotAt(s, x, taken);
    if (at >= 0) {
      taken[at] = true;
      set += 1;
    } else missed += 1;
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
  const strokes = bedFlat(s.heaps, s.level, s.tolerance) ? [] : (levelPlan(s.heaps, s.level, s.depth) ?? []);
  // Stop at the stroke that brings the bed within the tolerance: the rake is put away then.
  const heaps = [...s.heaps];
  const used: RakeStroke[] = [];
  for (const k of strokes) {
    if (bedFlat(heaps, s.level, s.tolerance)) break;
    rakeStroke(heaps, k.from, k.to, k.leave);
    used.push({ ...k });
  }
  return { strokes: used, sets: s.spots.map((x) => round3(x)) };
}
