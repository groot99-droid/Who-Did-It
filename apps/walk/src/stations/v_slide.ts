// The slide board in the walk (DECISIONS A624; the rule is GDD 3.16 `slide`, `@wdi/shared` `checkMinigame`). A rack
// of slots stands before the player; one glows at a time, in the board's order. Up and down choose a slot, A slides the
// piece in: into the glowing slot it stays, anywhere else it comes back, as the 2.5D widget's `SlideModel`. The record
// is the slots filled, in order (`slots`). The row dresses it: a pump's washers, the proofer's bannetons.
import { CylinderGeometry, Mesh, MeshBasicMaterial, TorusGeometry, type Group } from 'three';
import type { SlidePublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { ink, nearest } from './look';
import { place as setModel, wear } from './models';
import { box, dispose } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.25;

interface Dress {
  goal: string;
  piece: string;
  frame: number;
  colour: number;
  /** A washer is a ring; a banneton a shallow bowl. */
  ring: boolean;
}
const DRESS: Record<string, Dress> = {
  pumpSlide: { goal: 'Fix the pump', piece: 'washer', frame: 0x4a4f55, colour: 0xb08d57, ring: true },
  proofSlide: { goal: 'Proof the loaves', piece: 'banneton', frame: 0x8a6a48, colour: 0xc9a46a, ring: false },
  // Crafting (`practice/craft.ts`): the proofing cabinet's shelves.
  craftProofingCabinet: {
    goal: 'Proof the dough',
    piece: 'tray',
    frame: 0x6f6a62,
    colour: 0xe2cfa4,
    ring: false,
  },
};
const PLAIN: Dress = {
  goal: 'Fill the slots',
  piece: 'piece',
  frame: 0x6a6a6a,
  colour: 0xc9a46a,
  ring: false,
};

/** The rule run live: the slot chosen, the slots filled in order, and how the last slide went. */
export class SlideHand {
  sel = 0;
  readonly slots: number[] = [];
  last: 'in' | 'back' | null = null;

  constructor(readonly pub: SlidePublic) {}

  get done(): boolean {
    return this.slots.length >= this.pub.steps;
  }
  /** The slot lit now, or -1 once every piece is in. */
  get glowing(): number {
    return this.done ? -1 : this.pub.order[this.slots.length]!;
  }
  move(d: number): void {
    this.sel = Math.max(0, Math.min(this.pub.steps - 1, this.sel + d));
  }
  slide(): void {
    if (this.done) return;
    const hit = this.sel === this.glowing;
    if (hit) this.slots.push(this.sel);
    this.last = hit ? 'in' : 'back';
  }
}

const GAP = 0.12;
const Y0 = 1.0;

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as SlidePublic;
  const d = DRESS[ctx.dress ?? ''] ?? PLAIN;
  const hand = new SlideHand(pub);
  const g: Group = ctx.group;
  const n = pub.steps;
  const top = Y0 + n * GAP;
  const yOf = (i: number) => top - (i + 0.5) * GAP;
  const back = box(0.42, n * GAP + 0.06, 0.04, d.frame);
  back.position.set(0, Y0 + (n * GAP) / 2, -0.12);
  const post = box(0.06, Y0, 0.06, d.frame);
  post.position.set(0, Y0 / 2, -0.12);
  g.add(back, post);
  const slots = Array.from({ length: n }, (_, i) => {
    const s = box(0.3, 0.025, 0.2, 0x2b2a2e, true);
    s.position.set(0, yOf(i) - 0.04, -0.02);
    g.add(s);
    return s;
  });
  const piece = () =>
    new Mesh(
      d.ring ? new TorusGeometry(0.04, 0.014, 8, 20) : new CylinderGeometry(0.07, 0.05, 0.04, 16),
      ink(nearest(d.colour)),
    );
  const filled = Array.from({ length: n }, (_, i) => {
    const p = piece();
    if (d.ring) p.rotation.x = Math.PI / 2;
    p.position.set(0, yOf(i) - 0.01, -0.02);
    p.visible = false;
    g.add(p);
    return p;
  });
  const held = piece();
  if (d.ring) held.rotation.x = Math.PI / 2;
  g.add(held);
  // The 3D washers or bannetons ride the drawn pieces; the pump or the proofer stands behind (models.ts).
  const model =
    ctx.dress === 'pumpSlide'
      ? 'leather_washer'
      : ctx.dress === 'proofSlide' || ctx.dress === 'craftProofingCabinet'
        ? 'banneton'
        : null;
  if (model)
    for (const p of [...filled, held]) void wear(p, model, d.ring ? { turn: [Math.PI / 2, 0, 0] } : {});
  if (ctx.dress === 'pumpSlide') void setModel(g, 'hand_pump', [0.55, 0, -0.3], 1.2, -0.5);
  if (ctx.dress === 'proofSlide' || ctx.dress === 'craftProofingCabinet')
    void setModel(g, 'proofing_cabinet', [0.75, 0, -0.45], 1.4, -0.4);
  let shove = 0;
  let presses = 0;

  const place = () => {
    slots.forEach((s, i) => {
      const lit = i === hand.glowing;
      (s.material as MeshBasicMaterial).color.set(
        nearest(lit ? 0x5fb36a : i === hand.sel ? 0x8a8a8a : 0x2b2a2e),
      );
    });
    hand.slots.forEach((i) => (filled[i]!.visible = true));
    held.visible = !hand.done;
    held.position.set(0, yOf(hand.sel) - 0.01, 0.2 - shove * 0.2);
  };
  place();

  return {
    pose: () => ({ eye: [0, top - (n * GAP) / 2 + 0.15, stand], look: [0, top - (n * GAP) / 2, 0], fov: 50 }),
    input(a: Action, down: boolean) {
      if (!down) return;
      presses++;
      if (a === 'up') hand.move(-1);
      else if (a === 'down') hand.move(1);
      else if (a === 'a') {
        hand.slide();
        shove = ctx.still ? 0 : 1;
      }
    },
    update(dt: number) {
      shove = Math.max(0, shove - dt * 4);
      place();
    },
    record: () => ({ slots: [...hand.slots] }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? `Every ${d.piece} is in.`
        : hand.last === 'back'
          ? `Not that slot: the ${d.piece} comes back. Find the green one.`
          : `Choose the green slot with up and down; A slides the ${d.piece} in.`;
      return {
        goal: `${d.goal} · ${d.piece} ${Math.min(hand.slots.length + 1, n)} of ${n}`,
        line,
        keys: '↑ ↓ choose · A slides in',
        data: {
          step: hand.slots.length,
          steps: n,
          sel: hand.sel,
          glowing: hand.glowing,
          last: hand.last ?? '',
          presses,
        },
      };
    },
    destroy: () => dispose(g),
  };
}
