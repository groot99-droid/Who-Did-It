// Sharpen (the grindstone; GDD 3.36, approved A625). The wheel wobbles the blade's angle; Left and Right lean against it.
// Time at the stone counts only while the needle is inside the band, and the board is won when it reaches the row's
// hold. It is lost when `limitMult` times the hold has passed first. The wobble (two sines, a fixed shape) is drawn
// from the board's seed and grows with the level, as the band narrows.
import type { WalkPracticeBases } from './bases';
import {
  above1,
  r3,
  replay,
  seedOf,
  unit,
  type Act,
  type Board,
  type GatherRow,
  type Machine,
  type Rng,
} from './machine';

export interface SharpenPublic {
  seed: number;
  dt: number;
  /** Seconds inside the band that finish the edge. */
  needS: number;
  band: number;
  wobble: number;
  pushPerS: number;
  limitS: number;
  maxS: number;
}

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<SharpenPublic> {
  const b = bases.sharpen;
  const L = above1(level);
  const p: SharpenPublic = {
    seed: seedOf(rng),
    dt: bases.tickS,
    needS: row.holdS,
    band: r3(b.band - b.bandNarrowPerLevel * L),
    wobble: r3(b.wobble + b.wobblePerLevel * L),
    pushPerS: b.pushPerS,
    limitS: r3(row.holdS * b.limitMult),
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

/** The wheel's push on the needle at `t` seconds, in angle a second. */
export function driftAt(p: SharpenPublic, t: number): number {
  const w1 = 2 * Math.PI * (0.35 + 0.2 * unit(p.seed, 0, 1));
  const w2 = 2 * Math.PI * (0.9 + 0.4 * unit(p.seed, 0, 2));
  return (
    p.wobble *
    (Math.sin(w1 * t + 6.283 * unit(p.seed, 0, 3)) + 0.6 * Math.sin(w2 * t + 6.283 * unit(p.seed, 0, 4)))
  );
}

export class SharpenMachine implements Machine {
  tick = 0;
  /** The blade's angle, -1 to 1; the band is centred on 0. */
  angle = 0;
  inS = 0;
  private readonly held = { left: false, right: false };
  constructor(readonly p: SharpenPublic) {}

  get t(): number {
    return this.tick * this.p.dt;
  }
  get inBand(): boolean {
    return Math.abs(this.angle) <= this.p.band;
  }
  get done(): boolean {
    return this.inS >= this.p.needS - 1e-9 || this.t >= this.p.limitS - 1e-9;
  }
  get won(): boolean {
    return this.inS >= this.p.needS - 1e-9;
  }

  input(a: Act, down: boolean): void {
    if (a === 'left' || a === 'right') this.held[a] = down;
  }

  step(): void {
    const dt = this.p.dt;
    const push = ((this.held.right ? 1 : 0) - (this.held.left ? 1 : 0)) * this.p.pushPerS;
    this.angle = Math.max(-1, Math.min(1, this.angle + (driftAt(this.p, this.t) + push) * dt));
    this.tick++;
    if (this.inBand) this.inS += dt;
  }
}

export const check = (s: SharpenPublic, record: unknown): boolean =>
  replay(new SharpenMachine(s), record, Math.round(s.maxS / s.dt));
