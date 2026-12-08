// Forage (herbs, mushrooms, berries, pine resin; GDD 3.36, approved A625). A patch of `patchMin` to `patchMax` plants,
// some of them look-alikes that differ from the true plant by a tell that fades with the level. Move along the patch
// with the arrows and pick with A: pick the row's yield of true plants. A look-alike picked spoils one already
// gathered; the board is lost when too few true plants are left to make the yield. There is no clock. The patch is laid
// out in two rows (a fixed shape), shuffled from the board's seed.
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

export interface ForagePublic {
  /** 1 a true plant, 0 a look-alike, in patch order (two rows, `cols` across). */
  plants: number[];
  cols: number;
  need: number;
  /** How far a look-alike's look is from the true plant's, 0 to 1. */
  tell: number;
  dt: number;
  maxS: number;
}

export function generate(
  level: number,
  rng: Rng,
  bases: WalkPracticeBases,
  row: GatherRow,
): Board<ForagePublic> {
  const b = bases.forage;
  const L = above1(level);
  const seed = seedOf(rng);
  const need = Math.max(1, row.yield);
  const count = Math.max(need + 2, b.patchMin + Math.floor(unit(seed, 0, 1) * (b.patchMax - b.patchMin + 1)));
  const fakes = Math.max(1, Math.min(count - need - 1, Math.round(b.lookAlikes + b.lookAlikesPerLevel * L)));
  const plants: number[] = Array.from({ length: count }, (_, i) => (i < fakes ? 0 : 1));
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(unit(seed, i, 2) * (i + 1));
    [plants[i], plants[j]] = [plants[j]!, plants[i]!];
  }
  const p: ForagePublic = {
    plants,
    cols: Math.ceil(count / 2),
    need,
    tell: r3(Math.max(0.05, b.tell - b.tellNarrowPerLevel * L)),
    dt: bases.tickS,
    maxS: bases.maxS,
  };
  return { public: p, solution: p };
}

export class ForageMachine implements Machine {
  tick = 0;
  cursor = 0;
  gathered = 0;
  spoiled = 0;
  readonly picked: boolean[];
  last: 'good' | 'spoiled' | null = null;
  constructor(readonly p: ForagePublic) {
    this.picked = p.plants.map(() => false);
  }

  get left(): number {
    return this.p.plants.filter((x, i) => x === 1 && !this.picked[i]).length;
  }
  get done(): boolean {
    return this.gathered >= this.p.need || this.gathered + this.left < this.p.need;
  }
  get won(): boolean {
    return this.gathered >= this.p.need;
  }

  input(a: Act, down: boolean): void {
    if (!down || this.done) return;
    const n = this.p.plants.length;
    const c = this.p.cols;
    if (a === 'left') this.cursor = Math.max(0, this.cursor - 1);
    else if (a === 'right') this.cursor = Math.min(n - 1, this.cursor + 1);
    else if (a === 'up' && this.cursor >= c) this.cursor -= c;
    else if (a === 'down' && this.cursor + c < n) this.cursor += c;
    else if (a === 'a' && !this.picked[this.cursor]) {
      this.picked[this.cursor] = true;
      if (this.p.plants[this.cursor] === 1) [this.gathered, this.last] = [this.gathered + 1, 'good'];
      else
        [this.spoiled, this.gathered, this.last] = [
          this.spoiled + 1,
          Math.max(0, this.gathered - 1),
          'spoiled',
        ];
    }
  }

  step(): void {
    this.tick++;
  }
}

/** A forage record that never finishes is judged at once: the patch has no clock, so there is nothing to wait for. */
export const check = (s: ForagePublic, record: unknown): boolean => {
  const ev = (record as { events?: unknown[] } | null)?.events;
  const lastTick = Array.isArray(ev) && Array.isArray(ev.at(-1)) ? Number((ev.at(-1) as unknown[])[0]) : 0;
  return replay(new ForageMachine(s), record, Math.min(Math.round(s.maxS / s.dt), Math.max(0, lastTick) + 1));
};
