// The gathering games' common shape (DECISIONS A624, GDD 3.36, approved A625). Each game is a pure, fixed-step machine:
// presses and releases go in, `step()` runs one tick of `walkPractice.tickS`, and the board is won or lost. The record is
// every press and release with the tick it fell on, so `check` replays it through the same machine the view runs and
// needs nothing but the board and the record. The module has the shape of `@wdi/shared` rules (`generate`, `check`), so
// it could move there if the games ever replace the 2.5D hold.
import type { Rng } from '@wdi/shared/rules';

export type { Rng };

/** The actions a gathering game hears, in the order a record numbers them. */
export const ACTS = ['up', 'down', 'left', 'right', 'a'] as const;
export type Act = (typeof ACTS)[number];
export const isAct = (a: string): a is Act => (ACTS as readonly string[]).includes(a);

/** One press (1) or release (0) of `ACTS[act]`, before the step of tick `tick`. */
export type Ev = [tick: number, act: number, down: 0 | 1];
export interface PracticeRecord {
  events: Ev[];
}
/** Longest record judged, so a hostile record costs little. */
export const MAX_EVENTS = 4000;

export interface Machine {
  /** Steps run so far. */
  tick: number;
  readonly done: boolean;
  readonly won: boolean;
  input(a: Act, down: boolean): void;
  step(): void;
}

/** A dealt board: `public` is drawn, `solution` is judged against (for a skill game they are the same). */
export interface Board<P> {
  public: P;
  solution: P;
}

/** What a gathering game is dealt from: the row's hold, its tool's variant and tier, and a forage's yield. */
export interface GatherRow {
  holdS: number;
  variant: string;
  tier: number;
  yield: number;
}

/** Replays a record through a fresh machine; won only if the machine finishes won within `maxTicks`. */
export function replay(m: Machine, record: unknown, maxTicks: number): boolean {
  const ev = (record as { events?: unknown } | null)?.events;
  if (!Array.isArray(ev) || ev.length > MAX_EVENTS) return false;
  let last = 0;
  for (const e of ev) {
    if (!Array.isArray(e) || e.length !== 3) return false;
    const [t, a, d] = e as unknown[];
    if (!Number.isInteger(t) || (t as number) < last || (t as number) > maxTicks) return false;
    if (!Number.isInteger(a) || (a as number) < 0 || (a as number) >= ACTS.length || (d !== 0 && d !== 1))
      return false;
    last = t as number;
    while (m.tick < last && !m.done) m.step();
    if (m.done) break;
    m.input(ACTS[a as number]!, d === 1);
  }
  while (!m.done && m.tick < maxTicks) m.step();
  return m.done && m.won;
}

/** Runs a machine live for a view: real time in, whole ticks out, and every input written down as it lands. */
export class Live<M extends Machine> {
  readonly events: Ev[] = [];
  private acc = 0;
  constructor(
    readonly m: M,
    readonly dt: number,
  ) {}

  input(a: Act, down: boolean): void {
    if (this.m.done) return;
    this.events.push([this.m.tick, ACTS.indexOf(a), down ? 1 : 0]);
    this.m.input(a, down);
  }

  update(dt: number): void {
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= this.dt - 1e-9 && !this.m.done) {
      this.acc -= this.dt;
      this.m.step();
    }
    if (this.m.done) this.acc = 0;
  }

  record(): PracticeRecord {
    return { events: this.events.map((e) => [...e] as Ev) };
  }
}

/** A board's seed from the deal's stream. */
export const seedOf = (rng: Rng): number => Math.floor(rng() * 4294967296) >>> 0;

/** A number in [0, 1) from the seed, the round and a salt: the board's own dice, the same in the view and in `check`. */
export function unit(seed: number, n: number, salt: number): number {
  let x = (seed ^ Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967296;
}

/** Level 1 to 5 as 0 to 4. */
export const above1 = (level: number): number => Math.max(1, Math.min(5, Math.round(level))) - 1;
/** How many clean actions a row's hold asks for, at `perS` a second, never fewer than `min`. */
export const countOf = (holdS: number, perS: number, min: number): number =>
  Math.max(min, Math.ceil(holdS * perS - 1e-9));
const r3 = (x: number): number => Math.round(x * 1000) / 1000;
export { r3 };
