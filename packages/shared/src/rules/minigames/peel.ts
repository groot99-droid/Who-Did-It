// The peel at the bakery oven (GDD 3.35, A620): the `peel` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/peel.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The exports keep their names and signatures; the types are the builder's to reshape.
//
// The game (reworked after the owner's play, "set out the dough on each stove fast enough to start back at the
// beginning to pull it off the rack before it burns"): a row of `ovens` ovens, one loaf for each, and one peel that
// stands at one oven at a time. Walking from an oven to the next takes `travelS` seconds, so the distance is time. The
// peel sets a loaf in an empty oven, where it starts to bake at that oven's heat; the loaf is pale until `bakeS`
// oven-seconds, golden for the `bandS` after that, dark after it, and burnt after `burnAfterS`. The round is to set
// a loaf in every oven, walk back to the first and pull each one while it is golden, before it burns. The first
// oven is the one in danger: the more ovens, the longer the walk back. Every pull is graded by how near the middle
// of the golden band it came (0 to 100); the loaves are won when none burnt and the average reaches `passScore`.
//
// The record is every act of the peel with its time: `{ t, slot }` is the peel at oven `slot` at time `t`, where the
// act is a set for an empty oven and a pull for a baking one. The peel starts at oven 0. The rule replays the
// record move by move (`peelAct`), and the client's model plays through the same function, so the board on the screen
// is the board the server finds. A move the oven will not allow (too far to have walked, a loaf not yet baked) is not
// recorded by the widget and is invalid in a record.
import type { PeelBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, isNum } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface PeelPublic {
  /** Ovens in the row, one loaf each. Difficulty sets it. */
  ovens: number;
  /** How fast each oven bakes: 1 bakes a loaf in `bakeS` seconds, 1.2 in a fifth less. One per oven. */
  heats: number[];
  /** Oven-seconds (seconds times the oven's heat) until a loaf is golden. */
  bakeS: number;
  /** How long the golden band lasts, in oven-seconds; it narrows with the difficulty. */
  bandS: number;
  /** Oven-seconds after which a loaf is burnt. */
  burnAfterS: number;
  /** Seconds to walk the peel from one oven to the next; farther is proportionally longer. */
  travelS: number;
  /** The least time between two acts of the peel. */
  gapS: number;
  /** The average grade (0 to 100) the pulls must reach. */
  passScore: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type PeelSolution = PeelPublic;
/** One act of the peel: at oven `slot` at time `t`, a set for an empty oven and a pull for a baking one. */
export interface PeelAct {
  t: number;
  slot: number;
}
/** The record of play: every act of the peel in order. Times are seconds since the board opened. */
export interface PeelAnswer {
  acts: PeelAct[];
}

export type PeelOutcome = 'baked' | 'spoiled' | 'weak' | 'incomplete' | 'invalid';
/** What a loaf is at an age in oven-seconds. */
export type LoafState = 'pale' | 'baked' | 'dark' | 'burnt';
/** What one act came to: `far` the peel cannot be there yet, `raw` the loaf is not yet golden, `none` nothing to do. */
export type PeelResult = 'set' | 'pull' | 'raw' | 'far' | 'none' | 'burnt';

const EPS = 0.005;
/** Where a pull on the very edge of the band is graded: the middle is 100, the edge of the band this. */
const EDGE_GRADE = 40;
/** A loaf pulled dark (past the band, not yet burnt) is graded from this down to `DARK_FLOOR`. */
const DARK_TOP = 30;
const DARK_FLOOR = 5;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

export function loafState(s: Pick<PeelPublic, 'bakeS' | 'bandS' | 'burnAfterS'>, age: number): LoafState {
  if (age < s.bakeS) return 'pale';
  if (age <= s.bakeS + s.bandS) return 'baked';
  return age <= s.burnAfterS ? 'dark' : 'burnt';
}

/**
 * The grade of a loaf pulled at `age` oven-seconds: 100 at the middle of the golden band, falling to 40 at its
 * edges, then from 30 to 5 while it is dark; -1 for a loaf not yet golden and 0 for a burnt one.
 */
export function peelGrade(s: Pick<PeelPublic, 'bakeS' | 'bandS' | 'burnAfterS'>, age: number): number {
  const state = loafState(s, age);
  if (state === 'pale') return age >= s.bakeS - EPS ? EDGE_GRADE : -1;
  if (state === 'burnt') return 0;
  if (state === 'baked') {
    const offset = Math.abs(age - (s.bakeS + s.bandS / 2)) / (s.bandS / 2);
    return Math.round(100 - (100 - EDGE_GRADE) * offset);
  }
  const over = (age - (s.bakeS + s.bandS)) / (s.burnAfterS - s.bakeS - s.bandS);
  return Math.round(DARK_TOP - (DARK_TOP - DARK_FLOOR) * Math.min(1, over));
}

/** Where the play stands: the rule's own state, which the widget's model keeps too. */
export interface PeelState {
  /** When the loaf in each oven went in (null before it is set and after it is pulled). */
  inAt: Array<number | null>;
  /** Each oven's fate: 0 not yet set, 1 baking, 2 pulled. */
  fate: number[];
  /** The grade of each pulled loaf, 0 where there is none yet. */
  grades: number[];
  /** The oven the peel last worked, and when. It starts at oven 0 at time 0. */
  at: number;
  lastT: number;
  set: number;
  pulled: number;
  outcome: 'play' | 'baked' | 'spoiled' | 'weak';
}

export function peelStart(s: Pick<PeelPublic, 'ovens'>): PeelState {
  return {
    inAt: Array.from({ length: s.ovens }, () => null),
    fate: Array.from({ length: s.ovens }, () => 0),
    grades: Array.from({ length: s.ovens }, () => 0),
    at: 0,
    lastT: 0,
    set: 0,
    pulled: 0,
    outcome: 'play',
  };
}

/** The age of the loaf at `slot` in oven-seconds at `t`; 0 for an oven with none baking. */
export function peelAge(s: PeelPublic, st: PeelState, slot: number, t: number): number {
  const at = st.inAt[slot];
  return at === null || at === undefined ? 0 : Math.max(0, t - at) * s.heats[slot]!;
}

/** The sum of the grades so far over the ovens, as an average of the whole row. */
export function peelAverage(s: Pick<PeelPublic, 'ovens'>, st: PeelState): number {
  return st.grades.reduce((a, b) => a + b, 0) / s.ovens;
}

/** The earliest time the peel can act at `slot`, from where it last worked. */
export function peelReach(s: PeelPublic, st: PeelState, slot: number): number {
  const walk = Math.abs(slot - st.at) * s.travelS;
  // The first act has no act before it to wait for: only the walk from oven 0.
  return st.lastT + (st.set + st.pulled === 0 ? walk : Math.max(s.gapS, walk));
}

/**
 * The peel at oven `slot` at time `t`. Applies the act and says what it came to; an act that is refused changes
 * nothing, except that a loaf found burnt spoils the batch. A loaf left in past burning has spoiled the batch by the
 * time of any later act, whatever the peel was about to do.
 */
export function peelAct(s: PeelPublic, st: PeelState, t: number, slot: number): PeelResult {
  if (st.outcome !== 'play') return 'none';
  if (!Number.isInteger(slot) || slot < 0 || slot >= s.ovens || !(t >= 0) || t > s.timeLimitS + EPS)
    return 'none';
  for (let i = 0; i < s.ovens; i++)
    if (st.fate[i] === 1 && loafState(s, peelAge(s, st, i, t)) === 'burnt') {
      st.outcome = 'spoiled';
      return 'burnt';
    }
  if (t < peelReach(s, st, slot) - EPS) return 'far';
  const fate = st.fate[slot]!;
  if (fate === 2) return 'none';
  if (fate === 0) {
    st.fate[slot] = 1;
    st.inAt[slot] = t;
    st.set += 1;
    st.at = slot;
    st.lastT = t;
    return 'set';
  }
  const grade = peelGrade(s, peelAge(s, st, slot, t));
  if (grade < 0) return 'raw';
  st.fate[slot] = 2;
  st.inAt[slot] = null;
  st.grades[slot] = grade;
  st.pulled += 1;
  st.at = slot;
  st.lastT = t;
  if (st.pulled >= s.ovens) st.outcome = peelAverage(s, st) >= s.passScore ? 'baked' : 'weak';
  return 'pull';
}

/** A board is dealt only if a player who needs this long to start and to decide could still pass it. */
const HUMAN_LAG_S = 0.6;
/** And only with this much to spare over the pass mark, so the heats never make a board of luck. */
const PASS_MARGIN = 6;
const DEAL_TRIES = 40;

export function generate(difficulty: number, rng: Rng, b: PeelBases): KindBoard<PeelPublic, PeelSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const ovens = b.ovens + b.ovensPerLevel * (d - 1);
  const spread = b.heatSpread + b.heatSpreadPerLevel * (d - 1);
  let pub = deal(d, ovens, spread, rng, b);
  // The heats are drawn again (from the same rng) until the row can be set out and pulled with time in hand.
  for (let i = 1; i < DEAL_TRIES && peelPlan(pub, HUMAN_LAG_S).avg < pub.passScore + PASS_MARGIN; i++)
    pub = deal(d, ovens, spread, rng, b);
  return { public: pub, solution: { ...pub, heats: [...pub.heats] } };
}

function deal(d: number, ovens: number, spread: number, rng: Rng, b: PeelBases): PeelPublic {
  return {
    ovens,
    heats: Array.from({ length: ovens }, () => round3(1 + spread * (rng() * 2 - 1))),
    bakeS: b.bakeS,
    bandS: round3(b.bandFrac * b.burnAfterS * (1 - b.bandNarrowPerLevel * (d - 1))),
    burnAfterS: b.burnAfterS,
    travelS: b.travelS,
    gapS: b.gapS,
    passScore: b.passScores[d - 1] ?? b.passScores[b.passScores.length - 1]!,
    timeLimitS: b.timeLimitS,
  };
}

function actsOf(v: unknown): PeelAct[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_LIST) return null;
  const out: PeelAct[] = [];
  for (const raw of v as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { t, slot } = raw as { t?: unknown; slot?: unknown };
    if (!isNum(t) || !isNum(slot) || !Number.isInteger(slot)) return null;
    out.push({ t, slot });
  }
  return out;
}

/**
 * Replays the record against the board (the client's `PeelModel` plays through the same `peelAct`): every act must be
 * one the peel could make, in time order, and nothing follows the last loaf. `baked` is the only right answer.
 */
export function peelOutcome(s: PeelSolution, answer: unknown): PeelOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const acts = actsOf((answer as { acts?: unknown }).acts);
  if (acts === null) return 'invalid';
  const st = peelStart(s);
  let lastT = -Infinity;
  for (const a of acts) {
    if (a.t < lastT) return 'invalid';
    lastT = a.t;
    const result = peelAct(s, st, a.t, a.slot);
    if (result === 'burnt') return 'spoiled';
    if (result !== 'set' && result !== 'pull') return 'invalid';
  }
  if (st.outcome === 'baked') return 'baked';
  return st.outcome === 'weak' ? 'weak' : 'incomplete';
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: PeelSolution, answer: unknown): boolean {
  return peelOutcome(s, answer) === 'baked';
}

/** Every order of `0..n-1`. */
function orders(n: number): number[][] {
  if (n <= 1) return [[0]];
  const out: number[][] = [];
  for (const rest of orders(n - 1))
    for (let i = 0; i <= rest.length; i++) out.push([...rest.slice(0, i), n - 1, ...rest.slice(i)]);
  return out;
}

/**
 * The best record the board allows to a player who needs `lag` seconds to start and to decide where to go back to,
 * and who then pulls each loaf at the middle of its band if the walk lets them. It sets the row left to right as fast
 * as the peel can walk, then tries every order of pulls; `avg` is its average grade.
 */
export function peelPlan(s: PeelSolution, lag = 0): { acts: PeelAct[]; avg: number } {
  const sets: PeelAct[] = [];
  const st = peelStart(s);
  for (let slot = 0; slot < s.ovens; slot++) {
    const t = round3(peelReach(s, st, slot) + 0.002 + (slot === 0 ? lag : 0));
    sets.push({ t, slot });
    peelAct(s, st, t, slot);
  }
  let best: PeelAct[] = [];
  let bestAvg = -1;
  for (const order of orders(s.ovens)) {
    const run = peelStart(s);
    for (const a of sets) peelAct(s, run, a.t, a.slot);
    const pulls: PeelAct[] = [];
    let ok = true;
    for (const [i, slot] of order.entries()) {
      const want = run.inAt[slot]! + (s.bakeS + s.bandS / 2) / s.heats[slot]!;
      const t = round3(Math.max(want, peelReach(s, run, slot) + 0.002 + (i === 0 ? lag : 0)));
      if (peelAct(s, run, t, slot) !== 'pull') {
        ok = false;
        break;
      }
      pulls.push({ t, slot });
    }
    if (ok && run.outcome !== 'play' && peelAverage(s, run) > bestAvg) {
      bestAvg = peelAverage(s, run);
      best = pulls;
    }
  }
  return { acts: [...sets, ...best], avg: bestAvg };
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: PeelSolution): PeelAnswer {
  return { acts: peelPlan(s).acts };
}
