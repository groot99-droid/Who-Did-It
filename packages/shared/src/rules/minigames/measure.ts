// Measuring at the apothecary's bench (GDD 3.35, A620): the `measure` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/measure.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The exports `generate`, `check` and `solve` keep their names and signatures.
//
// The game. A recipe of `doses` lines, each a vessel off the shelf and a measure in drams. The bench has a pan
// balance and one each of `weights`, no more. For every line: take the vessel down, set weights on the far pan (and,
// when no plain sum makes the measure, one on the near pan beside the powder: 4 is 5 against 1), hold to pour until
// the beam stands level, and tip the pan into the mortar. A pour that runs past the weights has to be emptied back
// and poured again. What is tipped in is judged by what it weighs: the wrong vessel or the wrong measure spoils the
// remedy and the board is lost. The remedies and what the vessels hold are invented; nothing here is a real drug or
// a real dose.
//
// The record is every move with its time; `check` replays it. Nothing on the board is secret: it is a recipe card.
import type { MeasureBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, extraSteps, isNum, pick } from './util';

/** One line of the recipe: the vessel (an index into `jars`) and its measure in drams. */
export interface MeasureDose {
  jar: number;
  drams: number;
}

/** What the seat's client receives: the board it draws. */
export interface MeasurePublic {
  /** The invented remedy the card is for. */
  remedy: string;
  /** What each vessel on the shelf is labelled. */
  jars: string[];
  /** The weights on the bench, in drams, one of each. */
  weights: number[];
  /** What the pan holds brim-full, in drams: the pour is a share of this. */
  capacity: number;
  doses: MeasureDose[];
  /** The pour, in shares of `capacity` per second. */
  ratePerS: number;
  /** How far, in shares of `capacity`, a measure may stand from its mark and the beam still read level. */
  toleranceFrac: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type MeasureSolution = MeasurePublic;

/** The moves of a record. Each entry of `log` is `[t, op, a, b]`: `t` in seconds since the board opened. */
export const MEASURE_OP = {
  /** Take vessel `a` down. Only with an empty pan. */
  jar: 0,
  /** Put weight `a` at place `b`: 0 the bench, 1 the far pan, 2 the near pan with the powder. */
  weight: 1,
  /** Start pouring, and stop. */
  pour: 2,
  stop: 3,
  /** Empty the pan back into its vessel. */
  empty: 4,
  /** Tip a level pan into the mortar. */
  tip: 5,
} as const;

/** The record of play: every move in order. */
export interface MeasureAnswer {
  log: number[][];
}

/** `play` while the board is open; `mixed` is the only win. */
export type MeasureOutcome = 'play' | 'mixed' | 'spoiled' | 'late';

export interface MeasureState {
  outcome: MeasureOutcome;
  /** Lines of the recipe done. */
  dose: number;
  /** The vessel in hand, or -1. */
  jar: number;
  /** Where each weight is: 0, 1 or 2. */
  places: number[];
  /** The powder on the pan, as a share of `capacity`, at the last stop. */
  poured: number;
  /** When the pour in hand began, or -1. */
  pouringSince: number;
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

// Invented, every one: no remedy here is real and no vessel holds a real drug.
const REMEDIES = [
  "Fenwife's Draught",
  "Lamplighter's Rub",
  'Mere-Fog Lozenge',
  "Collier's Cordial",
  'Widow Tonic',
];
const JARS = ['moss', 'ash', 'brine', 'fogroot', 'chalk', 'tallow', 'rind', 'soot'];

export function measureStart(p: MeasurePublic): MeasureState {
  return { outcome: 'play', dose: 0, jar: -1, places: p.weights.map(() => 0), poured: 0, pouringSince: -1 };
}

/** What the weights ask of the near pan, in drams: the far pan's less the near pan's. */
export function measureNet(p: MeasurePublic, places: readonly number[]): number {
  let net = 0;
  for (let i = 0; i < p.weights.length; i++)
    net += places[i] === 1 ? p.weights[i]! : places[i] === 2 ? -p.weights[i]! : 0;
  return net;
}

/** The powder on the pan at `now`, as a share of `capacity`. */
export function measurePoured(p: MeasurePublic, s: MeasureState, now: number): number {
  return s.pouringSince < 0
    ? s.poured
    : Math.min(1, s.poured + p.ratePerS * Math.max(0, now - s.pouringSince));
}

/** Whether the beam stands level with `poured` on the pan. */
export function measureLevel(p: MeasurePublic, s: MeasureState, poured = s.poured): boolean {
  return poured > 0 && Math.abs(poured - measureNet(p, s.places) / p.capacity) <= p.toleranceFrac;
}

/** One move at `t`. False, and nothing changes, when the bench does not allow it. */
export function measureMove(p: MeasurePublic, s: MeasureState, t: number, op: number, a = 0, b = 0): boolean {
  if (s.outcome !== 'play') return false;
  if (t > p.timeLimitS) {
    s.outcome = 'late';
    return false;
  }
  const pouring = s.pouringSince >= 0;
  switch (op) {
    case MEASURE_OP.jar:
      if (pouring || s.poured > 0 || !Number.isInteger(a) || a < 0 || a >= p.jars.length) return false;
      s.jar = a;
      return true;
    case MEASURE_OP.weight:
      if (pouring || !Number.isInteger(a) || a < 0 || a >= p.weights.length) return false;
      if (b !== 0 && b !== 1 && b !== 2) return false;
      s.places[a] = b;
      return true;
    case MEASURE_OP.pour:
      if (pouring || s.jar < 0) return false;
      s.pouringSince = t;
      return true;
    case MEASURE_OP.stop:
      if (!pouring || t < s.pouringSince) return false;
      s.poured = measurePoured(p, s, t);
      s.pouringSince = -1;
      return true;
    case MEASURE_OP.empty:
      if (pouring || s.poured <= 0) return false;
      s.poured = 0;
      return true;
    case MEASURE_OP.tip: {
      if (pouring || !measureLevel(p, s)) return false;
      const want = p.doses[s.dose]!;
      const right = s.jar === want.jar && Math.abs(s.poured - want.drams / p.capacity) <= p.toleranceFrac;
      s.poured = 0;
      s.jar = -1;
      if (!right) s.outcome = 'spoiled';
      else if (++s.dose >= p.doses.length) s.outcome = 'mixed';
      return true;
    }
    default:
      return false;
  }
}

/** Replays a record: the state it leaves, or null for a record the bench does not allow. */
export function measureReplay(p: MeasurePublic, log: readonly (readonly number[])[]): MeasureState | null {
  const s = measureStart(p);
  let last = 0;
  for (const m of log) {
    const [t, op, a, b] = m;
    if (t === undefined || op === undefined || t < last) return null;
    if (!measureMove(p, s, t, op, a ?? 0, b ?? 0)) return null;
    last = t;
  }
  return s;
}

/** Every measure the weights can stand for, with the places that make it; a plain sum is kept over a counterweight. */
function measures(weights: readonly number[]): Map<number, { places: number[]; plain: boolean }> {
  const out = new Map<number, { places: number[]; plain: boolean }>();
  const n = Math.min(weights.length, 8);
  for (let code = 0; code < 3 ** n; code++) {
    const places: number[] = [];
    for (let i = 0, c = code; i < weights.length; i++, c = Math.floor(c / 3)) places.push(i < n ? c % 3 : 0);
    const plain = !places.includes(2);
    let net = 0;
    for (let i = 0; i < n; i++) net += places[i] === 1 ? weights[i]! : places[i] === 2 ? -weights[i]! : 0;
    const had = out.get(net);
    const moved = places.filter((x) => x !== 0).length;
    if (
      net > 0 &&
      (!had ||
        (plain && !had.plain) ||
        (plain === had.plain && moved < had.places.filter((x) => x !== 0).length))
    )
      out.set(net, { places, plain });
  }
  return out;
}

/** Draws `n` of `pool` without repeats while it lasts. */
function drawSome<T>(rng: Rng, pool: T[], n: number): T[] {
  const left = [...pool];
  const out: T[] = [];
  while (out.length < n && pool.length > 0) {
    if (left.length === 0) left.push(...pool);
    out.push(left.splice(pick(rng, left.length), 1)[0]!);
  }
  return out;
}

export function generate(
  difficulty: number,
  rng: Rng,
  b: MeasureBases,
): KindBoard<MeasurePublic, MeasureSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const capacity = b.weights.reduce((sum, w) => sum + w, 0);
  const all = measures(b.weights);
  // A measure too small to see on the pan is no game, and a brim-full one cannot be over-poured: a sixth to nine tenths.
  const fits = [...all.keys()].filter((m) => m >= capacity / 6 && m <= capacity * 0.9).sort((x, y) => x - y);
  const plain = fits.filter((m) => all.get(m)!.plain);
  const counter = fits.filter((m) => !all.get(m)!.plain);
  const count = b.doses + extraSteps(d);
  // From difficulty 3 a line or two can only be weighed with a weight on the powder's side.
  const hard = Math.min(extraSteps(d), counter.length, count);
  const drams = [
    ...drawSome(rng, counter, hard),
    ...drawSome(rng, plain.length > 0 ? plain : fits, count - hard),
  ];
  const order = drawSome(
    rng,
    drams.map((_, i) => i),
    drams.length,
  );
  const jars = drawSome(rng, JARS, Math.min(JARS.length, count + 1));
  const from = drawSome(
    rng,
    jars.map((_, i) => i),
    count,
  );
  const pub: MeasurePublic = {
    remedy: REMEDIES[pick(rng, REMEDIES.length)]!,
    jars,
    weights: [...b.weights],
    capacity,
    doses: order.map((o, i) => ({ jar: from[i]!, drams: drams[o]! })),
    ratePerS: b.ratePerS,
    toleranceFrac: r3(b.toleranceFrac * (1 - b.narrowPerLevel * (d - 1))),
    timeLimitS: b.timeLimitS,
  };
  return {
    public: pub,
    solution: { ...pub, jars: [...jars], weights: [...pub.weights], doses: pub.doses.map((x) => ({ ...x })) },
  };
}

/** Replays the record against the board: only a remedy mixed whole passes. A bare "done" fails. */
export function check(s: MeasureSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const log = (answer as { log?: unknown }).log;
  if (!Array.isArray(log) || log.length === 0 || log.length > MAX_LIST) return false;
  for (const m of log) if (!Array.isArray(m) || m.length < 2 || m.length > 4 || !m.every(isNum)) return false;
  return measureReplay(s, log as number[][])?.outcome === 'mixed';
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: MeasureSolution): MeasureAnswer {
  const log: number[][] = [];
  const all = measures(s.weights);
  const places = s.weights.map(() => 0);
  let t = 0;
  const at = (dt: number) => (t = r3(t + dt));
  for (const dose of s.doses) {
    log.push([at(0.2), MEASURE_OP.jar, dose.jar]);
    const want = all.get(dose.drams)?.places ?? places;
    for (let i = 0; i < places.length; i++)
      if (places[i] !== want[i]) {
        places[i] = want[i]!;
        log.push([at(0.2), MEASURE_OP.weight, i, places[i]!]);
      }
    log.push([at(0.2), MEASURE_OP.pour]);
    log.push([at(dose.drams / s.capacity / s.ratePerS), MEASURE_OP.stop]);
    log.push([at(0.2), MEASURE_OP.tip]);
  }
  return { log };
}
