// Fishing (GDD 3.35, A620): the `fishing` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/fishing.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The exports `generate`, `check` and `solve` keep their names and signatures.
//
// The game, in three parts, all played with one control. The record is the time of every press and release of it.
//   1. The cast. A press starts the swing: the power runs up and down the water once per `castPeriodS`. Letting go
//      casts as far as the power stood. Only a float that lands in the shoal gets a bite; one that lands in dead
//      water is pulled in with the next press and the cast is spent.
//   2. The bite. `bites[cast]` seconds after the float lands the fish takes it. A press inside `strikeWindowS` hooks
//      it. A press before the bite (the nibbles of `nibbles[cast]` are there to tempt one) scares the fish; no press
//      in the window and it is gone. Either way the cast is spent, and `casts` casts are all there are.
//   3. The line. Tension slackens by `slackPerS` and each press reels: it adds `tensionPerTap`. A press with the
//      tension inside the band `bandLo` to `bandLo + bandFrac` brings the fish one turn nearer; `reelTaps` turns
//      land it. While the fish runs (`runs`, seconds after the hook) the tension climbs by `runPerS` on its own, up
//      to `runCap`. A press that takes the tension to `snapAt` snaps the line; a line gone slack lets the fish go.
// Nothing here is secret: the seat's own client has to draw the bite the moment it comes, so the board carries it,
// as the lock-pick's carries its set points. What is judged is the hands: `check` replays every press.
import type { FishingBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, ascending, extraSteps, inBand, numList } from './util';

/** What the seat's client receives: the board it draws. Every time is in seconds. */
export interface FishingPublic {
  casts: number;
  castPeriodS: number;
  /** The shoal: where on the cast's reach (0 to 1) a float gets a bite, and how wide. */
  shoal: number;
  shoalFrac: number;
  /** Per cast: the bite, after the float lands. */
  bites: number[];
  /** Per cast: the nibbles before the bite, after the float lands. They only tempt. */
  nibbles: number[][];
  strikeWindowS: number;
  /** A press this soon after the fish has gone is the strike that missed, not the next swing. */
  graceS: number;
  reelTaps: number;
  tensionPerTap: number;
  slackPerS: number;
  bandLo: number;
  bandFrac: number;
  snapAt: number;
  startTension: number;
  runPerS: number;
  runCap: number;
  /** The fish's runs after the hook, flat: start, end, start, end. */
  runs: number[];
  timeLimitS: number;
}
/** What the server keeps and `check` judges against: the board itself. */
export type FishingSolution = FishingPublic;
/** The record of play: when the one control was pressed and let go, in order, seconds since the board opened. */
export interface FishingAnswer {
  acts: number[];
}

export type FishingPhase = 'idle' | 'swing' | 'wait' | 'reel';
/** `play` while the board is open; `landed` is the only win. */
export type FishingOutcome = 'play' | 'landed' | 'snapped' | 'slipped' | 'spent' | 'late';

/** Where a play stands after its last press, as of `at`. */
export interface FishingState {
  phase: FishingPhase;
  outcome: FishingOutcome;
  at: number;
  /** Casts spent. */
  cast: number;
  swingT: number;
  /** When the float landed, how far (0 to 1), and whether in the shoal. */
  castT: number;
  power: number;
  inShoal: boolean;
  hookT: number;
  tension: number;
  /** Turns reeled. */
  good: number;
  /** What the last press did, for the widget's line. */
  last: 'none' | 'swing' | 'cast' | 'dead' | 'early' | 'missed' | 'hook' | 'turn' | 'idle-turn';
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The cast's power `s` seconds into the swing: up to 1 and back down, once per period. */
export function fishingPower(s: number, periodS: number): number {
  const x = (((s / periodS) % 1) + 1) % 1;
  return x < 0.5 ? x * 2 : 2 - x * 2;
}

export function fishingStart(): FishingState {
  return {
    phase: 'idle',
    outcome: 'play',
    at: 0,
    cast: 0,
    swingT: 0,
    castT: 0,
    power: 0,
    inShoal: false,
    hookT: 0,
    tension: 0,
    good: 0,
    last: 'none',
  };
}

/** The line's tension at `to`, from `tension` at `from`; 0 once it has gone slack. */
function tensionAt(p: FishingPublic, tension: number, from: number, to: number, hookT: number): number {
  let t = from;
  let x = tension;
  for (let i = 0; i + 1 < p.runs.length && t < to; i += 2) {
    const a = hookT + p.runs[i]!;
    const b = hookT + p.runs[i + 1]!;
    if (b <= t) continue;
    if (a > t) {
      const e = Math.min(a, to);
      x -= p.slackPerS * (e - t);
      if (x <= 0) return 0;
      t = e;
    }
    if (t < to) {
      const e = Math.min(b, to);
      if (x < p.runCap) x = Math.min(p.runCap, x + p.runPerS * (e - t));
      t = e;
    }
  }
  if (t < to) x -= p.slackPerS * (to - t);
  return x <= 0 ? 0 : x;
}

/** Whether the fish is running at `t`. */
export function fishingRunning(p: FishingPublic, hookT: number, t: number): boolean {
  for (let i = 0; i + 1 < p.runs.length; i += 2)
    if (t >= hookT + p.runs[i]! && t < hookT + p.runs[i + 1]!) return true;
  return false;
}

function spend(p: FishingPublic, s: FishingState): void {
  s.cast += 1;
  s.phase = 'idle';
  if (s.cast >= p.casts) s.outcome = 'spent';
}

/** Lets time pass to `t` with no press: a bite goes unanswered, a line goes slack, the light goes. */
export function fishingAdvance(p: FishingPublic, s: FishingState, t: number): void {
  if (s.outcome !== 'play' || t < s.at) return;
  const to = Math.min(t, p.timeLimitS);
  if (s.phase === 'wait' && s.inShoal && to > s.castT + p.bites[s.cast]! + p.strikeWindowS) {
    s.last = 'missed';
    spend(p, s);
  } else if (s.phase === 'reel') {
    s.tension = tensionAt(p, s.tension, s.at, to, s.hookT);
    if (s.tension <= 0) s.outcome = 'slipped';
  }
  s.at = to;
  if (s.outcome === 'play' && t > p.timeLimitS) s.outcome = 'late';
}

/** A press (or, in the swing, the letting go) at `t`. */
export function fishingAct(p: FishingPublic, s: FishingState, t: number): void {
  const waiting = s.phase === 'wait' && s.inShoal;
  const goneAt = s.castT + (p.bites[s.cast] ?? 0) + p.strikeWindowS;
  fishingAdvance(p, s, t);
  if (s.outcome !== 'play') return;
  // The strike that came just too late is that, not the start of the next swing.
  if (waiting && s.phase === 'idle' && t - goneAt < p.graceS) return;
  switch (s.phase) {
    case 'idle':
      s.phase = 'swing';
      s.swingT = t;
      s.last = 'swing';
      return;
    case 'swing':
      s.phase = 'wait';
      s.castT = t;
      s.power = fishingPower(t - s.swingT, p.castPeriodS);
      s.inShoal = inBand(s.power, p.shoal, p.shoalFrac);
      s.last = 'cast';
      return;
    case 'wait':
      if (!s.inShoal || t < s.castT + p.bites[s.cast]!) {
        s.last = s.inShoal ? 'early' : 'dead';
        spend(p, s);
        return;
      }
      s.phase = 'reel';
      s.hookT = t;
      s.tension = p.startTension;
      s.good = 0;
      s.last = 'hook';
      return;
    case 'reel': {
      const turned = inBand(s.tension, p.bandLo, p.bandFrac);
      if (turned) s.good += 1;
      s.last = turned ? 'turn' : 'idle-turn';
      s.tension += p.tensionPerTap;
      if (s.tension >= p.snapAt) s.outcome = 'snapped';
      else if (s.good >= p.reelTaps) s.outcome = 'landed';
    }
  }
}

/** Replays a record; with `now`, lets the time since the last press pass too. */
export function fishingReplay(p: FishingPublic, acts: readonly number[], now?: number): FishingState {
  const s = fishingStart();
  for (const t of acts) fishingAct(p, s, t);
  if (now !== undefined) fishingAdvance(p, s, now);
  return s;
}

export function generate(
  difficulty: number,
  rng: Rng,
  b: FishingBases,
): KindBoard<FishingPublic, FishingSolution> {
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const shoalFrac = r3(b.shoalFrac - b.shoalNarrowPerLevel * (d - 1));
  const shoal = r3(0.2 + rng() * (0.75 - shoalFrac));
  const bites: number[] = [];
  const nibbles: number[][] = [];
  for (let c = 0; c < b.casts; c++) {
    // The first wait is the long one; a fish roused by a spent cast comes sooner, so three casts fit the light.
    const max = c === 0 ? b.biteMaxS : (b.biteMinS + b.biteMaxS) / 2;
    const bite = r3(b.biteMinS + rng() * (max - b.biteMinS));
    bites.push(bite);
    const n = Math.floor(d / 2);
    const row: number[] = [];
    for (let i = 0; i < n; i++) {
      const at = r3(0.6 + ((i + rng()) / n) * (bite - 1.4));
      if (at > 0.6 && at < bite - 0.7) row.push(at);
    }
    nibbles.push(row);
  }
  const bandFrac = b.tensionBandFrac;
  // The band sits where a turn inside it can never snap the line: only a press above it can.
  const room = Math.max(0, b.snapAt - b.tensionPerTap - bandFrac - 0.3 - 0.02);
  const bandLo = r3(0.3 + rng() * Math.min(0.1, room));
  const runs: number[] = [];
  const quick = 1 - 0.08 * (d - 1);
  for (let t = 0.8 + rng() * 0.8; t < b.timeLimitS;) {
    const len = 0.7 + rng() * 0.5;
    runs.push(r3(t), r3(t + len));
    t += len + (1.2 + rng() * 1.2) * quick;
  }
  const pub: FishingPublic = {
    casts: b.casts,
    castPeriodS: b.castPeriodS,
    shoal,
    shoalFrac,
    bites,
    nibbles,
    strikeWindowS: r3(b.strikeWindowS * (1 - b.strikeNarrowPerLevel * (d - 1))),
    graceS: b.graceS,
    reelTaps: b.reelTaps + extraSteps(d),
    tensionPerTap: b.tensionPerTap,
    slackPerS: b.slackPerS,
    bandLo,
    bandFrac,
    snapAt: b.snapAt,
    startTension: r3(bandLo + bandFrac / 2),
    runPerS: r3(b.runPerS + b.runPerLevel * d),
    runCap: r3(b.snapAt - 0.04),
    runs,
    timeLimitS: b.timeLimitS,
  };
  return {
    public: pub,
    solution: { ...pub, bites: [...bites], nibbles: nibbles.map((n) => [...n]), runs: [...runs] },
  };
}

/** Replays the record against the board: only a landed fish passes. A bare "done" or another board's record fails. */
export function check(s: FishingSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const acts = numList((answer as { acts?: unknown }).acts);
  if (acts === null || acts.length === 0 || acts.length > MAX_LIST || !ascending(acts)) return false;
  if (acts[acts.length - 1]! > s.timeLimitS) return false;
  return fishingReplay(s, acts).outcome === 'landed';
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: FishingSolution): FishingAnswer {
  const acts: number[] = [0.2];
  // Let go on the way up, with the power in the middle of the shoal.
  acts.push(r3(0.2 + ((s.shoal + s.shoalFrac / 2) / 2) * s.castPeriodS));
  acts.push(r3(acts[1]! + s.bites[0]! + s.strikeWindowS / 2));
  const st = fishingReplay(s, acts);
  // Reel whenever the tension stands inside the band; let the fish run, and wait out a line too tight.
  for (let k = 1; st.outcome === 'play' && acts.length < MAX_LIST; k++) {
    const t = r3(acts[2]! + k * 0.05);
    if (t > s.timeLimitS) break;
    const probe = { ...st };
    fishingAdvance(s, probe, t);
    if (!inBand(probe.tension, s.bandLo, s.bandFrac)) continue;
    fishingAct(s, st, t);
    acts.push(t);
  }
  return { acts };
}
