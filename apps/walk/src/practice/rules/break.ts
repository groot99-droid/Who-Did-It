// Break (a pickaxe's verbs; bare hands on rubble; GDD 3.36, approved A625). A crack wanders on the rock's face. Steer the
// reticle onto it with the arrows and swing with A; the blow lands `swingS` later, where the reticle is then, and splits
// the rock along the crack if it is within the radius. The hits asked follow the row's hold; bare hands ask twice the
// hits and a smaller radius. The `missesAt`th miss tires the arms (lost). The crack's path (two sines on the face, the
// fixed shape here) is drawn from the board's seed, new after each hit.
import type { WalkPracticeBases } from './bases';
import {
  above1,
  countOf,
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

export interface BreakPublic {
  seed: number;
  dt: number;
  hits: number;
  swingS: number;
  radius: number;
  /** The crack's speed, in cycles a second. */
  wander: number;
  aimPerS: number;
  missesAt: number;
  bare: boolean;
  maxS: number;
}

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<BreakPublic> {
  const b = bases.break;
  const L = above1(level);
  const bare = row.variant === 'hands';
  const p: BreakPublic = {
    seed: seedOf(rng),
    dt: bases.tickS,
    hits: countOf(row.holdS, b.hitsPerS, bases.minActions) * (bare ? b.handHitsMult : 1),
    swingS: b.swingS,
    radius: r3((b.radius - b.radiusNarrowPerLevel * L) * (bare ? b.handRadiusMult : 1)),
    wander: r3(b.wanderPerS + b.wanderPerLevel * L),
    aimPerS: b.aimPerS,
    missesAt: b.missesAt,
    bare,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

/** Where crack `n` is `t` seconds after it opened, on a face from -1 to 1 each way. */
export function crackAt(p: BreakPublic, n: number, t: number): { x: number; y: number } {
  const w = 2 * Math.PI * p.wander;
  const x = 0.65 * Math.sin(w * (0.7 + 0.5 * unit(p.seed, n, 1)) * t + 6.283 * unit(p.seed, n, 2));
  const y = 0.55 * Math.sin(w * (0.9 + 0.5 * unit(p.seed, n, 3)) * t + 6.283 * unit(p.seed, n, 4));
  return { x, y };
}

export class BreakMachine implements Machine {
  tick = 0;
  hit = 0;
  misses = 0;
  rx = 0;
  ry = 0;
  /** Seconds into a swing, or -1. */
  swingT = -1;
  last: 'hit' | 'miss' | null = null;
  private since = 0;
  private readonly held = { up: false, down: false, left: false, right: false };
  constructor(readonly p: BreakPublic) {}

  get crack(): { x: number; y: number } {
    return crackAt(this.p, this.hit, (this.tick - this.since) * this.p.dt);
  }
  get done(): boolean {
    return this.hit >= this.p.hits || this.misses >= this.p.missesAt;
  }
  get won(): boolean {
    return this.hit >= this.p.hits;
  }

  input(a: Act, down: boolean): void {
    if (a === 'a') {
      if (down && this.swingT < 0 && !this.done) this.swingT = 0;
    } else this.held[a] = down;
  }

  step(): void {
    this.tick++;
    const v = this.p.aimPerS * this.p.dt;
    const clamp = (x: number) => Math.max(-1, Math.min(1, x));
    this.rx = clamp(this.rx + ((this.held.right ? 1 : 0) - (this.held.left ? 1 : 0)) * v);
    this.ry = clamp(this.ry + ((this.held.up ? 1 : 0) - (this.held.down ? 1 : 0)) * v);
    if (this.swingT < 0) return;
    this.swingT += this.p.dt;
    if (this.swingT < this.p.swingS - 1e-9) return;
    this.swingT = -1;
    const c = this.crack;
    if (Math.hypot(this.rx - c.x, this.ry - c.y) <= this.p.radius) {
      [this.hit, this.since, this.last] = [this.hit + 1, this.tick, 'hit'];
    } else [this.misses, this.last] = [this.misses + 1, 'miss'];
  }
}

export const check = (s: BreakPublic, record: unknown): boolean =>
  replay(new BreakMachine(s), record, Math.round(s.maxS / s.dt));
