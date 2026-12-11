// The station kinds' registry (GDD 3.35, A620). SHARED FILE: every kind is wired here once, so a kind's builder
// edits only `./<kind>.ts`. `rules/minigames.ts` (`generateMinigame`, `checkMinigame`) and the server go through it.
import type { MinigameKind } from '../../protocol/index';
import { STATION_KINDS, STATION_MODE, type StationBases, type StationKind } from './bases';
import type { KindBoard, Rng, ServedStep } from './util';
import * as bell from './bell';
import * as cards from './cards';
import * as cipher from './cipher';
import * as darts from './darts';
import * as dice from './dice';
import * as fishing from './fishing';
import * as knead from './knead';
import * as measure from './measure';
import * as peel from './peel';
import * as rake from './rake';
import * as safe from './safe';
import * as well from './well';

export * from './bases';
export { extraSteps, type KindBoard, type MovesAnswer, type ServedStep } from './util';
export type { BellAnswer, BellPublic } from './bell';
export type { CardsAnswer, CardsPublic, CardsReveal } from './cards';
export type { CipherAnswer, CipherPublic } from './cipher';
export type { DartsAnswer, DartsPublic } from './darts';
export type { DiceAnswer, DicePublic, DiceReveal } from './dice';
export type { FishingAnswer, FishingPublic } from './fishing';
export type { KneadAnswer, KneadPublic } from './knead';
export type { MeasureAnswer, MeasurePublic } from './measure';
export type { PeelAnswer, PeelPublic } from './peel';
export type { RakeAnswer, RakePublic } from './rake';
export type { SafeAnswer, SafePublic } from './safe';
// The replay and the maths a widget shares with its rule, so the board on the screen is read by the same code that
// judges the record (the integration pass of A621): a widget imports these and repeats nothing.
export { bellJudge, bellRead, bellTopNear } from './bell';
export type { BellOutcome, BellReading, BellVerdict } from './bell';
export { cardPips, cardsAdvice, cardsTotal } from './cards';
export { CIPHER_LETTERS, cipherDecode, cipherLetter, cipherWheelOf } from './cipher';
export {
  DARTS_OP,
  DARTS_STEP,
  dartsAdvance,
  dartsLanding,
  dartsLastTick,
  dartsMove,
  dartsReady,
  dartsReplay,
  dartsScoreAt,
  dartsStart,
  dartsSwayAt,
  dartsThrowsAt,
} from './darts';
export type { DartsLanded, DartsOutcome, DartsState, DartsSway, DartsThrow, DartsWave } from './darts';
export { diceHand, diceHouseOdds, diceScore } from './dice';
export type { DiceHand, DiceResult } from './dice';
export {
  fishingAct,
  fishingAdvance,
  fishingPower,
  fishingReplay,
  fishingRunning,
  fishingStart,
} from './fishing';
export type { FishingOutcome, FishingPhase, FishingState } from './fishing';
export {
  foldBack,
  kneadApply,
  kneadCycles,
  kneadFold,
  kneadGain,
  kneadGrade,
  kneadOutcome,
  kneadSpoiled,
  kneadStart,
  kneadWon,
  kneadZone,
} from './knead';
export type { KneadGrade, KneadOutcome, KneadState, KneadStroke } from './knead';
export {
  MEASURE_OP,
  measureLevel,
  measureMove,
  measureNet,
  measurePoured,
  measureReplay,
  measureStart,
} from './measure';
export type { MeasureDose, MeasureOutcome, MeasureState } from './measure';
export {
  loafState,
  peelAct,
  peelAge,
  peelAverage,
  peelGrade,
  peelOutcome,
  peelReach,
  peelStart,
} from './peel';
export type { LoafState, PeelAct, PeelOutcome, PeelResult, PeelState } from './peel';
export {
  bedFlat,
  columnEven,
  evenColumns,
  levelPlan,
  rakeOutcome,
  rakeStroke,
  spotAt,
  strokeAllowed,
  strokeMoves,
} from './rake';
export type { RakeOutcome, RakeStroke } from './rake';
export { SAFE_MAX_LAPS, safeDist, safeFeel, safeRead } from './safe';
export type { SafeOutcome, SafeReading, SafeStop } from './safe';
export { MAX_LIST } from './util';
export { WELL_BANDS, wellBand, wellPrice } from './well';
export type { WellAnswer, WellBand, WellPublic, WellReveal, WellSolution } from './well';

/** What the caller knows of the seat when it deals a board; only the well reads it (its price). */
export interface StationContext {
  /** How many times the seat has played this station this match. */
  plays?: number;
}

/** What every kind's module exports; a served kind (a wager, the well) also has `outcome`. */
export interface KindModule<K extends StationKind = StationKind> {
  generate(
    difficulty: number,
    rng: Rng,
    bases: StationBases[K],
    ctx?: StationContext,
  ): KindBoard<unknown, unknown>;
  check(solution: never, answer: unknown): boolean;
  solve(solution: never): unknown;
  outcome?(solution: never, moves: readonly number[]): ServedStep | null;
}

const MODULES: { [K in StationKind]: KindModule<K> } = {
  dice,
  cards,
  darts,
  well,
  knead,
  rake,
  peel,
  fishing,
  measure,
  bell,
  safe,
  cipher,
};

export const isStationKind = (kind: MinigameKind | string): kind is StationKind =>
  (STATION_KINDS as readonly string[]).includes(kind);

/** Whether the kind is served: the server answers each record with what it has turned up (`S2C.minigameEnd`). */
export const isServedKind = (kind: MinigameKind | string): boolean =>
  isStationKind(kind) && STATION_MODE[kind] !== 'skill';

/** Deals a board of a station kind. */
export function generateStation<K extends StationKind>(
  kind: K,
  difficulty: number,
  rng: Rng,
  bases: StationBases[K],
  ctx?: StationContext,
): KindBoard<unknown, unknown> {
  return MODULES[kind].generate(difficulty, rng, bases, ctx);
}

/** Judges an answer against a station kind's solution. */
export function checkStation(kind: StationKind, solution: unknown, answer: unknown): boolean {
  return MODULES[kind].check(solution as never, answer);
}

/** A right (for a served kind: a finished) record for the board. */
export function solveStation(kind: StationKind, solution: unknown): unknown {
  return MODULES[kind].solve(solution as never);
}

/** Reads a served kind's record; null for a malformed one or a kind that is not served. */
export function stationOutcome(
  kind: StationKind,
  solution: unknown,
  moves: readonly number[],
): ServedStep | null {
  return MODULES[kind].outcome?.(solution as never, moves) ?? null;
}
