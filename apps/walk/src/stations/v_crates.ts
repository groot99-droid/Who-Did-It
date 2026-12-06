// The crates board in the walk (DECISIONS A624; the rule is GDD 3.16 `crates`, `@wdi/shared` `checkMinigame`). A loads
// the pieces one by one from the pile onto the shelf; once all are on, a needle sweeps the gauge and A stops it, which
// counts only inside the green band (a stop outside lets it run on), as the 2.5D widget's `CratesModel`. The record is
// what was loaded and where the needle stopped (`placed`, `stop`). The row dresses it: planks, flour sacks, crates, cuts
// of game on the butcher's block, jabs at the jail's sparring post.
import { tapMarkerAt, type CratesPublic } from '@wdi/shared/rules';
import { CylinderGeometry, Mesh, type Group } from 'three';
import type { Action } from './actions';
import { ink, nearest } from './look';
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
  /** The HUD's line while loading; "A loads a <piece> onto the shelf." when absent. */
  load?: string;
  /** The place's own props, built once. */
  props?: (g: Group) => void;
}

/** The butcher's block: a thick end-grain block, a cleaver, and the game hung behind. */
function block(g: Group) {
  const cleaver = box(0.03, 0.08, 0.2, 0xb8bcc2);
  cleaver.position.set(-0.1, 0.96, 0.08);
  cleaver.rotation.y = 0.6;
  const handle = box(0.03, 0.03, 0.1, 0x3a2a1c);
  handle.position.set(-0.16, 0.96, 0.17);
  handle.rotation.y = 0.6;
  // The carcass waiting on the block's far end.
  const game = box(0.2, 0.1, 0.12, 0x7a4a34);
  game.position.set(0.3, 0.965, -0.06);
  g.add(cleaver, handle, game);
  void wear(cleaver, 'cleaver', { also: [handle], scale: 1.5 }); // the 3D cleaver (models.ts)
}

/** The jail's sparring post: a padded post with two arms; each jab lands a strike mark up it. */
function sparPost(g: Group) {
  const post = new Mesh(new CylinderGeometry(0.09, 0.11, 1.7, 14), ink(nearest(0x6b4a2e)));
  post.position.set(0.12, 0.85, -0.45);
  const pad = new Mesh(new CylinderGeometry(0.13, 0.13, 0.5, 14), ink(nearest(0x8a7a5a)));
  pad.position.set(0.12, 1.25, -0.45);
  const armA = box(0.4, 0.05, 0.05, 0x5a3e26);
  armA.position.set(0.12, 1.05, -0.45);
  armA.rotation.y = 0.6;
  g.add(post, pad, armA);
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
  butcher: {
    goal: 'Butcher the game',
    piece: 'cut',
    size: [0.16, 0.05, 0.12],
    colour: 0xa4453a,
    shelf: 0x9a7448,
    load: 'A lays a cut on the block.',
    props: block,
  },
  jailYard: {
    goal: 'Fight in the yard',
    piece: 'jab',
    size: [0.1, 0.06, 0.1],
    colour: 0xc9a074,
    shelf: 0x3a3d42,
    load: 'A throws a jab: land them all, then stop the needle for the blow.',
    props: sparPost,
  },
  // Crafting (`practice/craft.ts`): a filling made up at the cold shelves, jar by jar.
  craftColdShelves: {
    goal: 'Make up the filling',
    piece: 'jar',
    size: [0.1, 0.14, 0.1],
    colour: 0xb7c9b0,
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
      craftColdShelves: ['apothecary_jar', { fit: 'height' }],
    } as Record<string, [string, Wear]>
  )[ctx.dress ?? ''];
  if (model) for (const p of pieces) void wear(p, ...model);
  const dial = gauge(g, GAUGE, 'y');
  dial.group.position.set(-0.3, shelfY - 0.1, 0);
  d.props?.(g);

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
          : (d.load ?? `A loads a ${d.piece} onto the shelf.`);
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
