// Darts at the tavern board (GDD 3.35, A620): the `darts` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/darts.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The exports `generate`, `check` and `solve` keep their names and signatures.
//
// The game, slow and readable. A board of four scored rings (the bull, an inner ring, a middle ring, the outer rim)
// and a goal: `targetScore` or more from `throws` darts. The aim is the player's, put anywhere on the board and held
// as long as they like; nothing counts down per dart. What spoils it is the hand's shake. A dart lands where the aim
// is plus the shake: the shake is a figure the board draws (a small wander on two axes, dealt per dart, public) scaled
// by the tremor, the circle round the aim the dart can fall in. The tremor builds while the arm is held out
// (`growPerS`) and a Steady, held, calms it (`calmPerS`) at the cost of breath (`drainPerS`); breath is one tank for
// the whole board and comes back (`refillPerS`) only while the hand is not steadying. Out of breath the Steady lets
// go by itself and cannot be taken again until `breathMin` is back. After a dart the arm is drawn back (`gapS`) and
// the tremor starts again from `tremorStart`.
// The choice: a dart that must fall in the bull needs a still hand, which is breath; a dart that need only fall in
// the ring is cheap. Difficulty raises the target, tires the arm faster, calms it less and gives fewer darts.
//
// The record is the sequence of what the hand did, in ticks of `DARTS_STEP` seconds since the board opened: Steady
// taken, Steady let go, a throw with the aim it was thrown at. The server replays it through the same step the
// widget runs (`dartsAdvance`, `dartsMove`), so the board on the screen and the verdict cannot part.
//
// Lengths are in board radii with the bull at (0, 0): 1 is the board's edge.
import type { DartsBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum } from './util';

/** One sinusoid of the shake figure: `amp * sin(2 * PI * (t / periodS + phase))`. */
export interface DartsWave {
  amp: number;
  periodS: number;
  /** In turns, 0 to 1. */
  phase: number;
}
/** The shake's figure for one dart: two waves on each axis, scaled by the tremor. Never longer than 1 from the aim. */
export interface DartsSway {
  x: DartsWave[];
  y: DartsWave[];
}
/** What the seat's client receives: the board it draws. Nothing is hidden: the skill is the hand's. */
export interface DartsPublic {
  throws: number;
  targetScore: number;
  /** The rings' outer radii and what a dart in each scores; beyond `1` is off the board. */
  bullFrac: number;
  ringFrac: number;
  midFrac: number;
  bullScore: number;
  ringScore: number;
  midScore: number;
  boardScore: number;
  /** How long the arm takes to come back after a dart, and how far from the bull an aim may be put, each axis. */
  gapS: number;
  reach: number;
  /** The tremor (the shake's reach, in board radii): where it starts each dart, where Steady stops it, its cap. */
  tremorStart: number;
  tremorFloor: number;
  tremorMax: number;
  /** Per second: the tremor's growth while the arm is held, and its fall under Steady. */
  growPerS: number;
  calmPerS: number;
  /** Breath, a tank of 1: spent per second of Steady, regained per second without it, and the least to take Steady. */
  drainPerS: number;
  refillPerS: number;
  breathMin: number;
  timeLimitS: number;
  /** One shake figure per dart, in the order they are thrown. */
  sways: DartsSway[];
}
/** What the server keeps and `check` judges against. */
export type DartsSolution = DartsPublic;
/** One thing the hand did: `[tick, op]` for a Steady, `[tick, DARTS_OP.throw, x, y]` for a throw at the aim (x, y). */
export type DartsThrow = number[];
/** The record of play: everything the hand did, in order. */
export interface DartsAnswer {
  log: DartsThrow[];
}

/** One tick of the board's clock, in seconds: the record's times are whole ticks. */
export const DARTS_STEP = 0.02;
/** What a line of the record can be. */
export const DARTS_OP = { steady: 0, release: 1, throw: 2 } as const;

/** `play` while the board is open; `won` is the only win. */
export type DartsOutcome = 'play' | 'won' | 'spent' | 'late';
export interface DartsLanded {
  x: number;
  y: number;
  score: number;
  /** The tick it left the hand. */
  tick: number;
}
/** Where a play stands as of its last tick. */
export interface DartsState {
  tick: number;
  outcome: DartsOutcome;
  total: number;
  landed: DartsLanded[];
  /** The tremor now: the radius of the circle a dart can fall in round the aim. */
  tremor: number;
  /** The breath left, 0 to 1. */
  breath: number;
  /** Steady is taken (the hand is on it); `winded` is out of breath: taken, but of no use until let go. */
  held: boolean;
  winded: boolean;
  /** The first tick the next dart may leave the hand. */
  readyTick: number;
}

// The tunable numbers (rings, tremor, breath, target, the dart count) are `balance.json` `minigames.darts`. What
// follows is the figure's fixed shape.
/** The two waves of an axis: how much of the unit figure each carries. */
const WAVE_SHARE = [0.7, 0.3] as const;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const level = (difficulty: number): number => Math.max(1, Math.min(5, Math.round(difficulty))) - 1;
const ticksOf = (s: number): number => Math.ceil(s / DARTS_STEP - 1e-9);

/** The most ticks a board lasts. */
export const dartsLastTick = (p: Pick<DartsPublic, 'timeLimitS'>): number => ticksOf(p.timeLimitS);

function wavesAt(waves: readonly DartsWave[], t: number): number {
  let sum = 0;
  for (const w of waves) sum += w.amp * Math.sin(2 * Math.PI * (t / w.periodS + w.phase));
  return sum;
}

/**
 * Where the shake figure stands at `t` seconds, as a share of the tremor: a point inside the unit circle. A dart lands
 * at the aim plus this times the tremor.
 */
export function dartsSwayAt(sway: DartsSway, t: number): { x: number; y: number } {
  const x = wavesAt(sway.x, t);
  const y = wavesAt(sway.y, t);
  const n = Math.hypot(x, y);
  return n > 1 ? { x: x / n, y: y / n } : { x, y };
}

/** What a dart at (`x`, `y`) scores: a ring's value, or nothing off the board. */
export function dartsScoreAt(s: DartsPublic, x: number, y: number): number {
  const r = Math.hypot(x, y);
  if (r <= s.bullFrac) return s.bullScore;
  if (r <= s.ringFrac) return s.ringScore;
  if (r <= s.midFrac) return s.midScore;
  return r <= 1 ? s.boardScore : 0;
}

/** The darts a board gives at difficulty `d`: the base less one for each `dropEvery` levels above the first. */
export const dartsThrowsAt = (b: Pick<DartsBases, 'throws' | 'throwsDropEvery'>, d: number): number =>
  Math.max(2, b.throws - Math.floor(level(d) / b.throwsDropEvery));

export function generate(difficulty: number, rng: Rng, b: DartsBases): KindBoard<DartsPublic, DartsSolution> {
  const lv = level(difficulty);
  const periodS = b.swayPeriodS * (1 - b.quickenPerLevel * lv);
  const axis = (): DartsWave[] =>
    WAVE_SHARE.map((amp) => ({
      amp,
      periodS: round3(periodS * (0.75 + 0.6 * rng())),
      phase: round3(rng()),
    }));
  const sways: DartsSway[] = [];
  const throws = dartsThrowsAt(b, difficulty);
  for (let i = 0; i < throws; i++) sways.push({ x: axis(), y: axis() });
  const pub: DartsPublic = {
    throws,
    targetScore: b.targetScore + b.targetPerLevel * lv,
    bullFrac: b.bullFrac,
    ringFrac: b.ringFrac,
    midFrac: b.midFrac,
    bullScore: b.bullScore,
    ringScore: b.ringScore,
    midScore: b.midScore,
    boardScore: b.boardScore,
    gapS: b.gapS,
    reach: b.reach,
    tremorStart: b.tremorStart,
    tremorFloor: b.tremorFloor,
    tremorMax: b.tremorMax,
    growPerS: round3(b.growPerS + b.growPerLevel * lv),
    calmPerS: round3(Math.max(0.01, b.calmPerS - b.calmLossPerLevel * lv)),
    drainPerS: round3(b.drainPerS + b.drainPerLevel * lv),
    refillPerS: b.refillPerS,
    breathMin: b.breathMin,
    timeLimitS: b.timeLimitS,
    sways,
  };
  return { public: pub, solution: cloneBoard(pub) };
}

/** A deep copy of a board, so the solution never shares an array with what is sent. */
function cloneBoard(p: DartsPublic): DartsPublic {
  return {
    ...p,
    sways: p.sways.map((s) => ({ x: s.x.map((w) => ({ ...w })), y: s.y.map((w) => ({ ...w })) })),
  };
}

/** A play as the board opens: the arm held out, a full breath, nothing thrown. */
export function dartsStart(p: DartsPublic): DartsState {
  return {
    tick: 0,
    outcome: 'play',
    total: 0,
    landed: [],
    tremor: p.tremorStart,
    breath: 1,
    held: false,
    winded: false,
    readyTick: 0,
  };
}

/** Runs the board's clock on to `tick` (never back). A board left open past its time is `late`. */
export function dartsAdvance(p: DartsPublic, s: DartsState, tick: number): void {
  const last = dartsLastTick(p);
  while (s.outcome === 'play' && s.tick < tick) {
    if (s.tick >= last) {
      s.outcome = 'late';
      return;
    }
    if (s.held && !s.winded) {
      s.breath -= p.drainPerS * DARTS_STEP;
      s.tremor = Math.max(p.tremorFloor, s.tremor - p.calmPerS * DARTS_STEP);
      if (s.breath <= 0) {
        s.breath = 0;
        s.winded = true;
      }
    } else {
      s.breath = Math.min(1, s.breath + p.refillPerS * DARTS_STEP);
      s.tremor = Math.min(p.tremorMax, s.tremor + p.growPerS * DARTS_STEP);
    }
    s.tick++;
  }
}

/** Where a dart let go now, with the aim at (`x`, `y`), would land: the aim plus the figure, scaled by the tremor. */
export function dartsLanding(p: DartsPublic, s: DartsState, x: number, y: number): { x: number; y: number } {
  const sway = p.sways[Math.min(s.landed.length, p.sways.length - 1)];
  if (sway === undefined) return { x, y };
  const off = dartsSwayAt(sway, s.tick * DARTS_STEP);
  return { x: x + off.x * s.tremor, y: y + off.y * s.tremor };
}

/** Whether the arm is back and the board is open, so a dart may leave the hand at the state's tick. */
export const dartsReady = (p: DartsPublic, s: DartsState): boolean =>
  s.outcome === 'play' && s.landed.length < p.throws && s.tick >= s.readyTick;

/**
 * One thing the hand does at `tick`: takes Steady, lets it go, or throws at the aim (`x`, `y`). False, and no change
 * but the clock, for what cannot be done then (no breath, the arm not back, the board over, an aim out of reach).
 */
export function dartsMove(p: DartsPublic, s: DartsState, tick: number, op: number, x = 0, y = 0): boolean {
  if (s.outcome !== 'play' || !Number.isInteger(tick) || tick < s.tick) return false;
  dartsAdvance(p, s, tick);
  if (s.outcome !== 'play') return false;
  if (op === DARTS_OP.steady) {
    if (s.held || s.breath < p.breathMin) return false;
    s.held = true;
    s.winded = false;
    return true;
  }
  if (op === DARTS_OP.release) {
    if (!s.held) return false;
    s.held = false;
    s.winded = false;
    return true;
  }
  if (op !== DARTS_OP.throw || !dartsReady(p, s)) return false;
  if (!isNum(x) || !isNum(y) || Math.abs(x) > p.reach || Math.abs(y) > p.reach) return false;
  const at = dartsLanding(p, s, round3(x), round3(y));
  const score = dartsScoreAt(p, at.x, at.y);
  s.landed.push({ x: at.x, y: at.y, score, tick: s.tick });
  s.total += score;
  s.readyTick = s.tick + ticksOf(p.gapS);
  s.tremor = p.tremorStart;
  if (s.total >= p.targetScore) s.outcome = 'won';
  else if (s.landed.length >= p.throws) s.outcome = 'spent';
  return true;
}

/**
 * Replays a record: the play it comes to, or null for a record that is not a play of this board (malformed, longer
 * than the cap, a thing done that could not be, out of order, or after the time).
 */
export function dartsReplay(p: DartsSolution, answer: unknown): DartsState | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const log = (answer as { log?: unknown }).log;
  if (!Array.isArray(log) || log.length > MAX_LIST) return null;
  const s = dartsStart(p);
  for (const line of log as unknown[]) {
    if (!Array.isArray(line) || line.length < 2 || line.length > 4) return null;
    const [tick, op, x, y] = line as unknown[];
    if (!isNum(tick) || !isNum(op) || tick > dartsLastTick(p)) return null;
    if (op === DARTS_OP.throw ? line.length !== 4 || !isNum(x) || !isNum(y) : line.length !== 2) return null;
    if (
      !dartsMove(
        p,
        s,
        tick,
        op,
        op === DARTS_OP.throw ? (x as number) : 0,
        op === DARTS_OP.throw ? (y as number) : 0,
      )
    )
      return null;
  }
  return s;
}

/** Replays the record against the board; a bare "done" or a record short of the score fails. */
export function check(s: DartsSolution, answer: unknown): boolean {
  return dartsReplay(s, answer)?.outcome === 'won';
}

/**
 * A right record for the board: each dart aimed at the bull. The hand waits, Steady let go, until the breath will see
 * the tremor from its worst down to well inside the bull; then it takes Steady, lets it go and throws, until the
 * score is made. Slow, but nothing counts down per dart.
 */
export function solve(s: DartsSolution): DartsAnswer {
  const log: DartsThrow[] = [];
  const st = dartsStart(s);
  const calm = s.bullFrac * 0.8;
  const need = Math.min(1, ((s.tremorMax - calm) / s.calmPerS) * s.drainPerS + 0.05);
  const act = (tick: number, op: number, x?: number, y?: number): void => {
    if (!dartsMove(s, st, tick, op, x, y)) return;
    log.push(op === DARTS_OP.throw ? [tick, op, x ?? 0, y ?? 0] : [tick, op]);
  };
  const last = dartsLastTick(s);
  while (st.outcome === 'play' && st.tick < last && log.length < MAX_LIST - 4) {
    const t = st.tick;
    if (dartsReady(s, st) && st.tremor <= calm) {
      if (st.held) act(t, DARTS_OP.release);
      act(t, DARTS_OP.throw, 0, 0);
    } else if (st.held && st.winded) act(t, DARTS_OP.release);
    else if (!st.held && dartsReady(s, st) && st.breath >= (st.tremor <= s.tremorStart ? 0 : need))
      act(t, DARTS_OP.steady);
    else dartsAdvance(s, st, t + 1);
  }
  return { log };
}
