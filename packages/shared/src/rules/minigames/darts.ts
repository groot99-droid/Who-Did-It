// Darts at the tavern board (GDD 3.35, A620): the `darts` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/darts.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game: `throws` darts at a board. The throwing hand sways: the dart leaves from where the player holds the aim
// plus where the sway stands at that moment, so a throw is a place and a time. Each dart has a sway of its own (a
// slow figure on two axes and, from difficulty 2, a tremor on top) and a rest place the hand comes back to, all drawn
// from the rng and all public: the client draws the sway, and nothing here is hidden. The record is each throw's time
// and held aim; `check` replays where every dart landed and adds the score. `targetScore` or more wins, and a record
// may stop as soon as it is reached.
//
// Lengths are in board radii with the bull at (0, 0): 1 is the board's edge. Times are seconds since the board opened.
import type { DartsBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum, pick } from './util';

/** One sinusoid of a sway: `amp * sin(2 * PI * (t / periodS + phase))`. */
export interface DartsWave {
  amp: number;
  periodS: number;
  /** In turns, 0 to 1. */
  phase: number;
}
/** How the hand moves while one dart is held: the waves of each axis add up, and `rest` is where the aim starts. */
export interface DartsSway {
  x: DartsWave[];
  y: DartsWave[];
  rest: { x: number; y: number };
}
/** What the seat's client receives: the board it draws. */
export interface DartsPublic {
  throws: number;
  targetScore: number;
  timeLimitS: number;
  /** The bull's and the ring's radius, in board radii. */
  bullFrac: number;
  ringFrac: number;
  bullScore: number;
  ringScore: number;
  boardScore: number;
  /** The least time between two throws, and before the first: the arm draws back. */
  gapS: number;
  /** How far from the bull an aim may be held, on each axis. */
  reach: number;
  /** One sway per dart, in the order they are thrown. */
  sways: DartsSway[];
}
/** What the server keeps and `check` judges against. Nothing is hidden: the skill is the hand's. */
export type DartsSolution = DartsPublic;
/** One throw: when the dart left the hand and where the aim was held (not where it landed). */
export interface DartsThrow {
  t: number;
  x: number;
  y: number;
}
/** The record of play: every throw, in order. */
export interface DartsAnswer {
  throws: DartsThrow[];
}

const GAP_S = 0.5;
const REACH = 1.2;
/** The slow sway's reach at difficulty 1 and what each level adds, in board radii. */
const SWAY_BASE = 0.3;
const SWAY_PER_LEVEL = 0.07;
/** Each level shortens the sway's period by this share. */
const QUICKEN_PER_LEVEL = 0.07;
/** The tremor: nothing at difficulty 1, this much more per level, at about a fifth of the sway's period. */
const TREMOR_PER_LEVEL = 0.015;
/** The second axis runs at one of these multiples of the first's period, so the figure never just circles. */
const AXIS_RATIOS = [0.62, 0.77, 1.31, 1.45];
/** The second axis reaches this share of the first. */
const SECOND_AXIS = 0.8;
/** The hand rests this far from the bull between darts (a ring the rest place is drawn on). */
const REST_AT = 0.7;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const level = (difficulty: number): number => Math.max(1, Math.min(5, Math.round(difficulty))) - 1;

function wavesAt(waves: readonly DartsWave[], t: number): number {
  let sum = 0;
  for (const w of waves) sum += w.amp * Math.sin(2 * Math.PI * (t / w.periodS + w.phase));
  return sum;
}

/** Where the sway stands at `t`, as an offset from the held aim. */
export function dartsSwayAt(sway: DartsSway, t: number): { x: number; y: number } {
  return { x: wavesAt(sway.x, t), y: wavesAt(sway.y, t) };
}

/** What a dart at (`x`, `y`) scores: the bull, the ring, the board, or nothing off the board. */
export function dartsScoreAt(s: DartsPublic, x: number, y: number): number {
  const r = Math.hypot(x, y);
  if (r <= s.bullFrac) return s.bullScore;
  if (r <= s.ringFrac) return s.ringScore;
  return r <= 1 ? s.boardScore : 0;
}

export function generate(difficulty: number, rng: Rng, b: DartsBases): KindBoard<DartsPublic, DartsSolution> {
  const lv = level(difficulty);
  const amp = SWAY_BASE + SWAY_PER_LEVEL * lv;
  const periodS = b.swayPeriodS * (1 - QUICKEN_PER_LEVEL * lv);
  const tremor = TREMOR_PER_LEVEL * lv;
  const sways: DartsSway[] = [];
  for (let i = 0; i < b.throws; i++) {
    const ratio = AXIS_RATIOS[pick(rng, AXIS_RATIOS.length)]!;
    // Either axis may be the slow one.
    const flip = rng() < 0.5;
    const first: DartsWave[] = [{ amp: round3(amp), periodS: round3(periodS), phase: round3(rng()) }];
    const second: DartsWave[] = [
      { amp: round3(amp * SECOND_AXIS), periodS: round3(periodS * ratio), phase: round3(rng()) },
    ];
    if (tremor > 0) {
      first.push({ amp: round3(tremor), periodS: round3(periodS * 0.21), phase: round3(rng()) });
      second.push({ amp: round3(tremor), periodS: round3(periodS * 0.17), phase: round3(rng()) });
    }
    const turn = rng() * 2 * Math.PI;
    sways.push({
      x: flip ? second : first,
      y: flip ? first : second,
      rest: { x: round3(Math.cos(turn) * REST_AT), y: round3(Math.sin(turn) * REST_AT) },
    });
  }
  const pub: DartsPublic = {
    throws: b.throws,
    targetScore: b.targetScore,
    timeLimitS: b.timeLimitS,
    bullFrac: b.bullFrac,
    ringFrac: b.ringFrac,
    bullScore: b.bullScore,
    ringScore: b.ringScore,
    boardScore: b.boardScore,
    gapS: GAP_S,
    reach: REACH,
    sways,
  };
  return { public: pub, solution: cloneBoard(pub) };
}

/** A deep copy of a board, so the solution never shares an array with what is sent. */
function cloneBoard(p: DartsPublic): DartsPublic {
  return {
    ...p,
    sways: p.sways.map((s) => ({
      x: s.x.map((w) => ({ ...w })),
      y: s.y.map((w) => ({ ...w })),
      rest: { ...s.rest },
    })),
  };
}

const isThrow = (v: unknown): v is DartsThrow =>
  typeof v === 'object' &&
  v !== null &&
  isNum((v as DartsThrow).t) &&
  isNum((v as DartsThrow).x) &&
  isNum((v as DartsThrow).y);

/**
 * Replays a record: what each dart scored, or null for a record that is not a play of this board (a malformed one,
 * more darts than the board has, an aim out of reach, a throw before the arm is back or after the time).
 */
export function dartsScores(s: DartsSolution, answer: unknown): number[] | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const list = (answer as { throws?: unknown }).throws;
  if (!Array.isArray(list) || list.length > MAX_LIST || list.length > s.throws) return null;
  const scores: number[] = [];
  let last = 0;
  for (let i = 0; i < list.length; i++) {
    const th: unknown = list[i];
    const sway = s.sways[i];
    if (!isThrow(th) || sway === undefined) return null;
    if (th.t < last + s.gapS || th.t > s.timeLimitS) return null;
    if (Math.abs(th.x) > s.reach || Math.abs(th.y) > s.reach) return null;
    last = th.t;
    const off = dartsSwayAt(sway, th.t);
    scores.push(dartsScoreAt(s, th.x + off.x, th.y + off.y));
  }
  return scores;
}

/** Replays the record against the board; a bare "done" or a record short of the score fails. */
export function check(s: DartsSolution, answer: unknown): boolean {
  const scores = dartsScores(s, answer);
  if (scores === null || scores.length === 0) return false;
  return scores.reduce((a, n) => a + n, 0) >= s.targetScore;
}

/** A right record for the board: each dart held against its sway, so it lands on the bull, until the score is made. */
export function solve(s: DartsSolution): DartsAnswer {
  const throws: DartsThrow[] = [];
  let total = 0;
  for (let i = 0; i < s.throws && total < s.targetScore; i++) {
    const t = round3(s.gapS * (i + 1));
    const off = dartsSwayAt(s.sways[i]!, t);
    const th = { t, x: round3(-off.x), y: round3(-off.y) };
    throws.push(th);
    total += dartsScoreAt(s, th.x + off.x, th.y + off.y);
  }
  return { throws };
}
