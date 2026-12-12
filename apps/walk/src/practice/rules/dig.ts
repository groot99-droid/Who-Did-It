// Dig (tin ore with a spade; GDD 3.36, approved A625). Hold A to dig; the depth gauge goes down. Let go with the depth in
// the ore band and the ore is lifted out; let go short and the hole stays as deep as it is; dig past the band and the
// vein breaks, the hole gives nothing and a new one is started. The holes follow the row's hold; the `breaksAt`th
// broken vein loses the board. Each hole's band (somewhere from 0.4 to 0.8 of the gauge, a fixed shape) and the
// ground's give are drawn from the board's seed.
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

export interface DigPublic {
  seed: number;
  dt: number;
  holes: number;
  ratePerS: number;
  rateJitter: number;
  band: number;
  breaksAt: number;
  maxS: number;
}

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<DigPublic> {
  const b = bases.dig;
  const L = above1(level);
  const p: DigPublic = {
    seed: seedOf(rng),
    dt: bases.tickS,
    holes: countOf(row.holdS, b.digsPerS, bases.minActions),
    ratePerS: b.ratePerS,
    rateJitter: b.rateJitter,
    band: r3(b.band - b.bandNarrowPerLevel * L),
    breaksAt: b.breaksAt,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

/** Hole `n`'s ore band starts at this depth, as a share of the gauge. */
export const oreOf = (p: DigPublic, n: number): number => r3(0.4 + 0.4 * unit(p.seed, n, 1));
const rateOf = (p: DigPublic, n: number): number =>
  p.ratePerS * (1 - p.rateJitter / 2 + p.rateJitter * unit(p.seed, n, 2));

export class DigMachine implements Machine {
  tick = 0;
  got = 0;
  breaks = 0;
  depth = 0;
  holding = false;
  last: 'ore' | 'short' | 'broke' | null = null;
  constructor(readonly p: DigPublic) {}

  get hole(): number {
    return this.got + this.breaks;
  }
  get ore(): number {
    return oreOf(this.p, this.hole);
  }
  get done(): boolean {
    return this.got >= this.p.holes || this.breaks >= this.p.breaksAt;
  }
  get won(): boolean {
    return this.got >= this.p.holes;
  }

  input(a: Act, down: boolean): void {
    if (a !== 'a' || this.done) return;
    if (down) this.holding = true;
    else if (this.holding) {
      this.holding = false;
      if (this.depth >= this.ore) [this.got, this.depth, this.last] = [this.got + 1, 0, 'ore'];
      else this.last = 'short';
    }
  }

  step(): void {
    this.tick++;
    if (!this.holding) return;
    this.depth += rateOf(this.p, this.hole) * this.p.dt;
    if (this.depth > this.ore + this.p.band)
      [this.breaks, this.depth, this.holding, this.last] = [this.breaks + 1, 0, false, 'broke'];
  }
}

export const check = (s: DigPublic, record: unknown): boolean =>
  replay(new DigMachine(s), record, Math.round(s.maxS / s.dt));
