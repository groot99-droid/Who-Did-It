// The crates board in the walk (DECISIONS A624; the rule is GDD 3.16 `crates`, `@wdi/shared` `checkMinigame`). A loads
// the pieces one by one from the pile onto the shelf; once all are on, a needle sweeps the gauge and A stops it, which
// counts only inside the green band (a stop outside lets it run on), as the 2.5D widget's `CratesModel`. The record is
// what was loaded and where the needle stopped (`placed`, `stop`). The row dresses it: planks, flour sacks, crates.
import { tapMarkerAt, type CratesPublic } from '@wdi/shared/rules';
import type { Group } from 'three';
import type { Action } from './actions';
import { wear, type Wear } from './models';
import { box, dispose, gauge } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.45;
/** One sweep of the needle across the gauge, in seconds: the 2.5D widget's (`crates.ts` `NEEDLE_PERIOD_S`). */
export const NEEDLE_PERIOD_S = 1.6;

interface Dress {
  goal: string;
  piece: string;
  /** The piece's size in metres, its colour and the shelf's. */
  size: readonly [number, number, number];
  colour: number;
  shelf: number;
}
const DRESS: Record<string, Dress> = {
  fenceCrates: {
    goal: 'Mend the fence',
    piece: 'plank',
    size: [0.42, 0.04, 0.1],
    colour: 0x9a7448,
    shelf: 0x5b4632,
  },
  flourCrates: {
    goal: 'Fill the flour bin',
    piece: 'sack',
    size: [0.2, 0.14, 0.14],
    colour: 0xe9e1cf,
    shelf: 0x7a5b3a,
  },
  coldCrates: {
    goal: 'Stock the cold room',
    piece: 'crate',
    size: [0.18, 0.12, 0.14],
    colour: 0x8a6a48,
    shelf: 0x7d93a6,
  },
};
const PLAIN: Dress = {
  goal: 'Load the crates',
  piece: 'crate',
  size: [0.18, 0.12, 0.14],
  colour: 0x8a6a48,
  shelf: 0x6a6a6a,
};

/** The rule run live: the pieces loaded, the needle's clock, and where it stopped. */
export class CratesHand {
  placed = 0;
  t = 0;
  stop: number | null = null;
  last: 'loaded' | 'missed' | null = null;
  presses = 0;

  constructor(readonly pub: CratesPublic) {}

  get live(): boolean {
    return this.placed >= this.pub.steps && this.stop === null;
  }
  get needle(): number {
    return tapMarkerAt(this.t, NEEDLE_PERIOD_S);
  }
  get done(): boolean {
    return this.stop !== null;
  }
  press(): void {
    this.presses++;
    if (this.placed < this.pub.steps) [this.placed, this.last] = [this.placed + 1, 'loaded'];
    else if (this.live) {
      const n = this.needle;
      const hit = n >= this.pub.bandStart && n <= this.pub.bandStart + this.pub.bandFrac;
      if (hit) this.stop = n;
      this.last = hit ? null : 'missed';
    }
  }
  tick(dt: number): void {
    if (this.live) this.t += dt;
  }
}

const GAUGE = 0.5;

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as CratesPublic;
  const d = DRESS[ctx.dress ?? ''] ?? PLAIN;
  const hand = new CratesHand(pub);
  const g: Group = ctx.group;
  const [w, h, dp] = d.size;
  const shelfY = 0.9;
  const shelf = box(0.5, 0.03, 0.3, d.shelf);
  shelf.position.set(0.12, shelfY, 0);
  const legs = box(0.5, shelfY, 0.02, d.shelf);
  legs.position.set(0.12, shelfY / 2, -0.14);
  g.add(shelf, legs);
  const pieces = Array.from({ length: pub.steps }, () => {
    const p = box(w, h, dp, d.colour);
    g.add(p);
    return p;
  });
  // The 3D planks, sacks or crates ride the drawn pieces, at the pieces' height so the stack reads the same.
  const model: [string, Wear] | undefined = (
    {
      fenceCrates: ['fence_plank', { turn: [Math.PI / 2, Math.PI / 2, 0], fit: 'height' }],
      flourCrates: ['flour_sack', { fit: 'height' }],
      coldCrates: ['wooden_crate', { fit: 'height' }],
    } as Record<string, [string, Wear]>
  )[ctx.dress ?? ''];
  if (model) for (const p of pieces) void wear(p, ...model);
  const dial = gauge(g, GAUGE, 'y');
  dial.group.position.set(-0.3, shelfY - 0.1, 0);

  const place = () => {
    pieces.forEach((p, i) => {
      const on = i < hand.placed;
      // The pile on the floor to the right; the loaded ones stacked on the shelf.
      const k = on ? i : i - hand.placed;
      p.position.set(
        on ? 0.12 : 0.55,
        on ? shelfY + 0.015 + (h + 0.012) * (k + 0.5) : (h + 0.012) * (k + 0.5),
        0,
      );
    });
    dial.set(pub.bandStart, pub.bandFrac, hand.needle);
  };
  place();

  return {
    pose: () => ({ eye: [0, 1.4, stand], look: [0.05, 0.95, 0], fov: 55 }),
    input(a: Action, down: boolean) {
      if (a === 'a' && down) hand.press();
    },
    update(dt: number) {
      hand.tick(dt);
      place();
    },
    record: () => ({ placed: hand.placed, stop: hand.stop ?? 0 }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? 'Done: the needle stopped in the band.'
        : hand.live
          ? hand.last === 'missed'
            ? 'Outside the band: it runs on. A stops it in the green.'
            : 'Now A stops the needle in the green band.'
          : `A loads a ${d.piece} onto the shelf.`;
      return {
        goal: `${d.goal} · ${hand.placed} of ${pub.steps} ${d.piece}s`,
        line,
        keys: 'A (Space) loads, then stops the needle',
        data: {
          placed: hand.placed,
          steps: pub.steps,
          live: hand.live,
          needle: Number(hand.needle.toFixed(4)),
          band: Number(pub.bandStart.toFixed(4)),
          bandFrac: pub.bandFrac,
          last: hand.last ?? '',
          presses: hand.presses,
        },
      };
    },
    destroy: () => dispose(g),
  };
}
