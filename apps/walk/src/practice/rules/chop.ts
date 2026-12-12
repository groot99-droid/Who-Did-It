// Chop (an axe's verbs: chop, fell, grub, cut; GDD 3.36, approved A625). A notch glows on the left or the right of the
// trunk. Pick the side with Left or Right, hold A to raise the swing, and let go inside the top band of the meter. A
// clean cut needs both; a wrong side, an early release or a swing held to the top is a glancing blow, and the
// `sticksAt`th glancing blow sticks the axe (lost). The cuts asked follow the row's hold; a better axe (tier) widens
// the band.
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

export interface ChopPublic {
  seed: number;
  dt: number;
  cuts: number;
  riseS: number;
  /** The top band, as a share of the meter: a release at or above `1 - band` and before the top is clean. */
  band: number;
  sticksAt: number;
  maxS: number;
}
export type ChopGrade = 'clean' | 'wrong side' | 'no side' | 'early' | 'late';

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<ChopPublic> {
  const b = bases.chop;
  const L = above1(level);
  const p: ChopPublic = {
    seed: seedOf(rng),
    dt: bases.tickS,
    cuts: countOf(row.holdS, b.cutsPerS, bases.minActions),
    riseS: r3(b.riseS - b.riseFasterPerLevelS * L),
    band: r3(
      Math.min(0.9, (b.band - b.bandNarrowPerLevel * L) * (1 + b.tierWiden * (Math.max(1, row.tier) - 1))),
    ),
    sticksAt: b.sticksAt,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

/** The side of cut `n`'s notch: -1 left, 1 right. */
export const notchOf = (p: ChopPublic, n: number): -1 | 1 => (unit(p.seed, n, 1) < 0.5 ? -1 : 1);

export class ChopMachine implements Machine {
  tick = 0;
  cut = 0;
  glances = 0;
  side: -1 | 0 | 1 = 0;
  meter = 0;
  swinging = false;
  last: ChopGrade | null = null;
  constructor(readonly p: ChopPublic) {}

  get notch(): -1 | 1 {
    return notchOf(this.p, this.cut + this.glances);
  }
  get done(): boolean {
    return this.cut >= this.p.cuts || this.glances >= this.p.sticksAt;
  }
  get won(): boolean {
    return this.cut >= this.p.cuts;
  }

  input(a: Act, down: boolean): void {
    if (this.done || !down) {
      if (a === 'a' && !down && this.swinging) this.blow(false);
      return;
    }
    if (a === 'left') this.side = -1;
    else if (a === 'right') this.side = 1;
    else if (a === 'a' && !this.swinging) [this.swinging, this.meter] = [true, 0];
  }

  step(): void {
    this.tick++;
    if (!this.swinging) return;
    this.meter += this.p.dt / this.p.riseS;
    if (this.meter >= 1 - 1e-9) this.blow(true);
  }

  private blow(top: boolean): void {
    this.swinging = false;
    const grade: ChopGrade = top
      ? 'late'
      : this.meter < 1 - this.p.band
        ? 'early'
        : this.side === 0
          ? 'no side'
          : this.side !== this.notch
            ? 'wrong side'
            : 'clean';
    if (grade === 'clean') this.cut++;
    else this.glances++;
    [this.last, this.meter] = [grade, 0];
  }
}

export const check = (s: ChopPublic, record: unknown): boolean =>
  replay(new ChopMachine(s), record, Math.round(s.maxS / s.dt));
