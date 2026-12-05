// Saw (the mill's head saw; a hand saw on the saw horse; GDD 3.36, approved A625). Push and pull with Left and Right in
// turn, one stroke every `strokeS`: a stroke that changes side and comes within the tempo band of the last advances the
// cut. The same side twice, or a stroke too soon or too late, binds the blade (a jam) and the rhythm starts again; a
// pause half a second past the band (a fixed shape) lets the blade stop, and the next stroke starts it again. The `jamsAt`th jam binds it for good (lost). The strokes follow the
// row's hold (the hand saw's is twice as long); the hand saw's band is narrower.
import type { WalkPracticeBases } from './bases';
import {
  above1,
  countOf,
  r3,
  replay,
  type Act,
  type Board,
  type GatherRow,
  type Machine,
  type Rng,
} from './machine';

export interface SawPublic {
  dt: number;
  strokes: number;
  strokeS: number;
  /** How far a stroke's interval may be from `strokeS`, as a share of it. */
  band: number;
  jamsAt: number;
  hand: boolean;
  maxS: number;
}

export function generate(
  level: number,
  _rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<SawPublic> {
  const b = bases.saw;
  const L = above1(level);
  const hand = row.variant === 'hand';
  const p: SawPublic = {
    dt: bases.tickS,
    strokes: countOf(row.holdS, b.strokesPerS, bases.minActions),
    strokeS: r3(b.strokeS - b.strokeFasterPerLevelS * L),
    band: r3((b.band - b.bandNarrowPerLevel * L) * (hand ? b.handBandMult : 1)),
    jamsAt: b.jamsAt,
    hand,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

export class SawMachine implements Machine {
  tick = 0;
  cut = 0;
  jams = 0;
  /** The last stroke's side (-1 left, 1 right), or 0 when the rhythm is to start. */
  lastSide: -1 | 0 | 1 = 0;
  lastTick = 0;
  last: 'start' | 'stroke' | 'same side' | 'rushed' | 'dragged' | 'stopped' | null = null;
  constructor(readonly p: SawPublic) {}

  get done(): boolean {
    return this.cut >= this.p.strokes || this.jams >= this.p.jamsAt;
  }
  get won(): boolean {
    return this.cut >= this.p.strokes;
  }

  input(a: Act, down: boolean): void {
    if (!down || this.done || (a !== 'left' && a !== 'right')) return;
    const side = a === 'left' ? -1 : 1;
    if (this.lastSide === 0) {
      [this.lastSide, this.lastTick, this.last] = [side, this.tick, 'start'];
      return;
    }
    const gap = (this.tick - this.lastTick) * this.p.dt;
    const off = (gap - this.p.strokeS) / this.p.strokeS;
    if (side === this.lastSide || Math.abs(off) > this.p.band + 1e-9) {
      this.last = side === this.lastSide ? 'same side' : off < 0 ? 'rushed' : 'dragged';
      [this.jams, this.lastSide] = [this.jams + 1, 0];
      return;
    }
    [this.cut, this.lastSide, this.lastTick, this.last] = [this.cut + 1, side, this.tick, 'stroke'];
  }

  step(): void {
    this.tick++;
    if (
      this.lastSide !== 0 &&
      (this.tick - this.lastTick) * this.p.dt > this.p.strokeS * (1 + this.p.band) + 0.5
    )
      [this.lastSide, this.last] = [0, 'stopped'];
  }
}

export const check = (s: SawPublic, record: unknown): boolean =>
  replay(new SawMachine(s), record, Math.round(s.maxS / s.dt));
