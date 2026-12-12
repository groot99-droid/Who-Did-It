// Pry (a crowbar; GDD 3.36, approved A625). Hold A to lean on the bar: the lid creaks up a gauge, faster the longer the
// lean. Let go inside the give band and the nail comes out; let go short and the lid sinks back; lean past the band
// (the slip line) and the bar slips, the lid slams down, and the `slipsAt`th slip splits the crate (lost). The nails
// follow the row's hold and the level. Each nail's band (somewhere from 0.35 to 0.75 of the gauge, a fixed shape) and
// its stiffness are drawn from the board's seed.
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

export interface PryPublic {
  seed: number;
  dt: number;
  nails: number;
  ratePerS: number;
  accelPerS: number;
  fallPerS: number;
  band: number;
  slipsAt: number;
  maxS: number;
}

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<PryPublic> {
  const b = bases.pry;
  const L = above1(level);
  const p: PryPublic = {
    seed: seedOf(rng),
    dt: bases.tickS,
    nails: countOf(row.holdS, b.nailsPerS, bases.minActions) + Math.floor(L * b.nailsPerLevel),
    ratePerS: b.ratePerS,
    accelPerS: b.accelPerS,
    fallPerS: b.fallPerS,
    band: r3(b.band - b.bandNarrowPerLevel * L),
    slipsAt: b.slipsAt,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

/** Nail `n`'s give band starts here, as a share of the gauge. */
export const giveOf = (p: PryPublic, n: number): number => r3(0.35 + 0.4 * unit(p.seed, n, 1));
/** Nail `n`'s stiffness: its rate is this times `ratePerS`. */
const stiffOf = (p: PryPublic, n: number): number => 0.85 + 0.3 * unit(p.seed, n, 2);

export class PryMachine implements Machine {
  tick = 0;
  nail = 0;
  slips = 0;
  gauge = 0;
  holding = false;
  last: 'drawn' | 'short' | 'slipped' | null = null;
  private leanS = 0;
  constructor(readonly p: PryPublic) {}

  get give(): number {
    return giveOf(this.p, this.nail + this.slips);
  }
  get done(): boolean {
    return this.nail >= this.p.nails || this.slips >= this.p.slipsAt;
  }
  get won(): boolean {
    return this.nail >= this.p.nails;
  }

  input(a: Act, down: boolean): void {
    if (a !== 'a' || this.done) return;
    if (down) [this.holding, this.leanS] = [true, 0];
    else if (this.holding) {
      this.holding = false;
      if (this.gauge >= this.give) [this.nail, this.gauge, this.last] = [this.nail + 1, 0, 'drawn'];
      else this.last = 'short';
    }
  }

  step(): void {
    this.tick++;
    const dt = this.p.dt;
    if (!this.holding) {
      this.gauge = Math.max(0, this.gauge - this.p.fallPerS * dt);
      return;
    }
    const n = this.nail + this.slips;
    this.leanS += dt;
    this.gauge += this.p.ratePerS * stiffOf(this.p, n) * (1 + this.p.accelPerS * this.leanS) * dt;
    if (this.gauge > this.give + this.p.band)
      [this.slips, this.gauge, this.holding, this.last] = [this.slips + 1, 0, false, 'slipped'];
  }
}

export const check = (s: PryPublic, record: unknown): boolean =>
  replay(new PryMachine(s), record, Math.round(s.maxS / s.dt));
