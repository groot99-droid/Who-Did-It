// Cracking a safe (GDD 3.35, A620): the `safe` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/safe.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game. A dial of `numbers` marks drives `wheels` wheels, worked one after the other. Each wheel has one true
// gate and, from difficulty 2, false gates. The cracker turns the dial and feels the wheel in hand through it
// (`safeFeel`): a true gate is felt from `feelTicks` away and sits deep within `toleranceTicks`; a false gate is a
// shallow notch and never sits deep. A wheel is set the way a combination is dialled: turn to the number, then turn
// back the other way. The mark the dial stood on when it turned back is a stop. A stop within `toleranceTicks` of the
// wheel's true gate sets it and hands the dial to the next wheel; any other stop drops every wheel. When the last
// wheel sets, the door gives. The record is the dial's movements: each stop's time and the signed marks turned to
// reach it (clockwise is positive), which `safeRead` replays from mark 0. As the lock-pick's set points, the gates
// are a puzzle the client holds to feel and never draws, not a secret.
import type { SafeBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum, pick } from './util';

/** What the seat's client receives: the lock it feels. */
export interface SafePublic {
  wheels: number;
  /** Marks around the dial; the dial starts on mark 0. */
  numbers: number;
  /** Each wheel's true gate, a mark. */
  gates: number[];
  /** Each wheel's false gates, marks. */
  falseGates: number[][];
  toleranceTicks: number;
  feelTicks: number;
  /** The least time between two stops, and before the first. */
  minTurnS: number;
  /** The most stops a record may hold. */
  maxAttempts: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the lock itself. */
export type SafeSolution = SafePublic;
/** One movement of the dial: the marks turned one way (clockwise positive) and when the dial turned back. */
export interface SafeStop {
  t: number;
  turn: number;
}
/** The record of play: the dial's movements, in order. */
export interface SafeAnswer {
  stops: SafeStop[];
}

export type SafeOutcome = 'open' | 'shut' | 'invalid';
export interface SafeReading {
  outcome: SafeOutcome;
  /** Wheels set when the record ends. */
  set: number;
  /** The mark the dial stands on when the record ends. */
  pos: number;
}

/** No single movement is longer than this many whole turns of the dial. */
export const SAFE_MAX_LAPS = 8;

const mod = (n: number, m: number): number => ((n % m) + m) % m;

/** How many marks apart two marks are, the short way round. */
export const safeDist = (a: number, b: number, numbers: number): number => {
  const d = mod(a - b, numbers);
  return Math.min(d, numbers - d);
};

/**
 * What the hand feels of `wheel` with the dial on `pos`: 2 the true gate sitting deep, 1 a shallow notch (the true
 * gate's edge, or a false gate), 0 smooth metal.
 */
export function safeFeel(s: SafePublic, wheel: number, pos: number): 0 | 1 | 2 {
  const gate = s.gates[wheel];
  if (gate === undefined) return 0;
  const d = safeDist(pos, gate, s.numbers);
  if (d <= s.toleranceTicks) return 2;
  if (d <= s.feelTicks) return 1;
  return (s.falseGates[wheel] ?? []).some((f) => safeDist(pos, f, s.numbers) <= s.toleranceTicks) ? 1 : 0;
}

export function generate(difficulty: number, rng: Rng, b: SafeBases): KindBoard<SafePublic, SafeSolution> {
  const level = Math.max(1, Math.min(5, difficulty));
  // Notches on one wheel stand far enough apart that no two are felt as one.
  const spacing = 2 * b.feelTicks + 2;
  const slots = Math.max(1, Math.floor(b.numbers / spacing));
  // One false gate more on every wheel for each level above 1, as many as the wheel has room for.
  const decoys = Math.min(level - 1, slots - 1);
  const gates: number[] = [];
  const falseGates: number[][] = [];
  for (let w = 0; w < b.wheels; w++) {
    const turn = pick(rng, b.numbers);
    const order = Array.from({ length: slots }, (_, i) => i);
    for (let i = 0; i <= decoys; i++) {
      const j = i + pick(rng, slots - i);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    let marks = order.slice(0, decoys + 1).map((slot) => mod(turn + slot * spacing, b.numbers));
    // A wheel is never found where the dial already stands (mark 0, then the gate before it): if its gate would be
    // felt from there, the whole wheel is turned on past it.
    const stands = w === 0 ? 0 : gates[w - 1]!;
    const near = b.feelTicks + b.toleranceTicks;
    if (safeDist(marks[0]!, stands, b.numbers) <= near && b.numbers > 4 * near + 2)
      marks = marks.map((m) => mod(m + 2 * near + 1, b.numbers));
    gates.push(marks[0]!);
    falseGates.push(marks.slice(1));
  }
  const pub: SafePublic = {
    wheels: b.wheels,
    numbers: b.numbers,
    gates,
    falseGates,
    toleranceTicks: b.toleranceTicks,
    feelTicks: b.feelTicks,
    minTurnS: b.minTurnS,
    maxAttempts: b.maxAttempts,
    timeLimitS: b.timeLimitS,
  };
  return { public: pub, solution: { ...pub, gates: [...gates], falseGates: falseGates.map((f) => [...f]) } };
}

/**
 * Replays the dial's movements from mark 0 (the client's `SafeModel` repeats it). Every movement turns the other way
 * from the one before it, is a whole number of marks and is no faster than a hand. `open`: the last stop set the last
 * wheel. `shut`: the record ends with wheels unset. `invalid`: a malformed record, or one that goes on past the open
 * door, the time or `maxAttempts`.
 */
export function safeRead(s: SafeSolution, stops: unknown): SafeReading {
  const bad: SafeReading = { outcome: 'invalid', set: 0, pos: 0 };
  if (!Array.isArray(stops) || stops.length === 0) return bad;
  if (stops.length > s.maxAttempts || stops.length > MAX_LIST) return bad;
  let pos = 0;
  let set = 0;
  let last = 0;
  let way = 0;
  for (const stop of stops as Array<Record<string, unknown> | null>) {
    if (typeof stop !== 'object' || stop === null) return bad;
    const { t, turn } = stop;
    if (!isNum(t) || !isNum(turn) || !Number.isInteger(turn) || turn === 0) return bad;
    if (Math.abs(turn) > s.numbers * SAFE_MAX_LAPS || Math.sign(turn) === way) return bad;
    if (t - last < s.minTurnS || t > s.timeLimitS || set >= s.wheels) return bad;
    last = t;
    way = Math.sign(turn);
    pos = mod(pos + turn, s.numbers);
    set = safeDist(pos, s.gates[set]!, s.numbers) <= s.toleranceTicks ? set + 1 : 0;
  }
  return { outcome: set >= s.wheels ? 'open' : 'shut', set, pos };
}

/** Replays the record against the lock; a bare "done" or another lock's record fails. */
export function check(s: SafeSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  return safeRead(s, (answer as { stops?: unknown }).stops).outcome === 'open';
}

/** A right record for the lock: straight to each gate in turn, clockwise first, a second apart. */
export function solve(s: SafeSolution): SafeAnswer {
  const stops: SafeStop[] = [];
  const stepS = Math.max(s.minTurnS, Math.min(1, s.timeLimitS / (s.wheels + 1)));
  let pos = 0;
  s.gates.forEach((gate, w) => {
    const way = w % 2 === 0 ? 1 : -1;
    const turn = way * (mod(way * (gate - pos), s.numbers) || s.numbers);
    stops.push({ t: Math.round((w + 1) * stepS * 1000) / 1000, turn });
    pos = gate;
  });
  return { stops };
}
