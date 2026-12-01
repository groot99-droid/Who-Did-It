// The peel at the bakery oven (GDD 3.35, A620): the `peel` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/peel.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game: `loaves` loaves wait on the bench and the oven floor has as many places, each with a heat of its own. The
// peel does one thing at a time to one place: it slides a loaf in where the place is empty and pulls the loaf out
// where it is not. A loaf bakes at its place's heat; it is baked from `bakeS` oven-seconds on, for the length of the
// baked band (`bandFrac` of the way to burning), and burnt after `burnAfterS`. Pulled pale it goes back to the bench
// and starts again; pulled inside the band it is done; pulled past the band, or left to burn, it is lost and so is
// the batch. Several loaves may bake at once: that is the game.
import type { PeelBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, extraSteps, isNum } from './util';

/** What the seat's client receives: the board it draws. Nothing of a skill board is hidden. */
export interface PeelPublic {
  loaves: number;
  /** How fast each place of the oven floor bakes: 1 bakes a loaf in `bakeS` seconds. One place per loaf. */
  heats: number[];
  /** Oven-seconds (seconds times the place's heat) until a loaf is baked. */
  bakeS: number;
  /** How long the baked band lasts, in oven-seconds; it narrows with the difficulty. */
  bandS: number;
  /** Oven-seconds after which a loaf is burnt. */
  burnAfterS: number;
  /** The least time between two moves of the peel. */
  gapS: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type PeelSolution = PeelPublic;
/** One move of the peel at a place: a loaf slides in where the place is empty, the loaf comes out where it is not. */
export interface PeelAct {
  t: number;
  slot: number;
}
/** The record of play: every move of the peel in order. Times are seconds since the board opened. */
export interface PeelAnswer {
  acts: PeelAct[];
}

export type PeelOutcome = 'baked' | 'spoiled' | 'incomplete' | 'invalid';
/** What a loaf is at an age in oven-seconds. */
export type LoafState = 'pale' | 'baked' | 'dark' | 'burnt';

const BAND_NARROW_PER_LEVEL = 0.12;
const HEAT_SPREAD = 0.1;
const HEAT_SPREAD_PER_LEVEL = 0.05;
const GAP_S = 0.25;
const EPS = 0.005;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

export function loafState(s: Pick<PeelPublic, 'bakeS' | 'bandS' | 'burnAfterS'>, age: number): LoafState {
  if (age < s.bakeS) return 'pale';
  if (age <= s.bakeS + s.bandS) return 'baked';
  return age <= s.burnAfterS ? 'dark' : 'burnt';
}

export function generate(difficulty: number, rng: Rng, b: PeelBases): KindBoard<PeelPublic, PeelSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const loaves = b.loaves + extraSteps(d);
  const spread = HEAT_SPREAD + HEAT_SPREAD_PER_LEVEL * (d - 1);
  const pub: PeelPublic = {
    loaves,
    heats: Array.from({ length: loaves }, () => round3(1 + spread * (rng() * 2 - 1))),
    bakeS: b.bakeS,
    bandS: round3(b.bandFrac * b.burnAfterS * (1 - BAND_NARROW_PER_LEVEL * (d - 1))),
    burnAfterS: b.burnAfterS,
    gapS: GAP_S,
    timeLimitS: b.timeLimitS,
  };
  return { public: pub, solution: { ...pub, heats: [...pub.heats] } };
}

function actsOf(v: unknown, slots: number): PeelAct[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_LIST) return null;
  const out: PeelAct[] = [];
  for (const raw of v as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { t, slot } = raw as { t?: unknown; slot?: unknown };
    if (!isNum(t) || !isNum(slot) || !Number.isInteger(slot) || slot < 0 || slot >= slots) return null;
    out.push({ t, slot });
  }
  return out;
}

/**
 * Replays the moves against the board (the client's `PeelModel`): moves keep `gapS` apart, none comes after the time
 * limit, a loaf slides in only while one waits on the bench, and nothing follows the last loaf. `baked` is the only
 * right answer.
 */
export function peelOutcome(s: PeelSolution, answer: unknown): PeelOutcome {
  if (typeof answer !== 'object' || answer === null) return 'invalid';
  const acts = actsOf((answer as { acts?: unknown }).acts, s.heats.length);
  if (acts === null) return 'invalid';
  const inAt: Array<number | null> = s.heats.map(() => null);
  let bench = s.loaves;
  let baked = 0;
  let lastT = -Infinity;
  for (const a of acts) {
    if (baked >= s.loaves) return 'invalid';
    if (a.t < 0 || a.t > s.timeLimitS + EPS || a.t - lastT < s.gapS - EPS) return 'invalid';
    lastT = a.t;
    // A loaf left in past burning has spoiled the batch by now, whatever the peel does next.
    if (inAt.some((at, i) => at !== null && loafState(s, (a.t - at) * s.heats[i]!) === 'burnt'))
      return 'spoiled';
    const at = inAt[a.slot]!;
    if (at === null) {
      if (bench <= 0) return 'invalid';
      bench -= 1;
      inAt[a.slot] = a.t;
      continue;
    }
    inAt[a.slot] = null;
    const state = loafState(s, (a.t - at) * s.heats[a.slot]!);
    if (state === 'pale') bench += 1;
    else if (state === 'baked') baked += 1;
    else return 'spoiled';
  }
  return baked >= s.loaves ? 'baked' : 'incomplete';
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: PeelSolution, answer: unknown): boolean {
  return peelOutcome(s, answer) === 'baked';
}

/** A right record for the board: the contract test, the dev hook and the bots play it (one loaf at a time). */
export function solve(s: PeelSolution): PeelAnswer {
  const acts: PeelAct[] = [];
  let t = 0;
  for (let slot = 0; slot < s.loaves; slot++) {
    t = round3(t + s.gapS + 0.05);
    acts.push({ t, slot });
    t = round3(t + (s.bakeS + s.bandS / 2) / s.heats[slot]!);
    acts.push({ t, slot });
  }
  return { acts };
}
