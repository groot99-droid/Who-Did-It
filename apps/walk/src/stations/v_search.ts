// Searching an open container in the walk (DECISIONS A624; GDD 3.14, `interactions.json` `searchContainer`): hold A
// for the hold's seconds while a ring fills over the container; letting go early empties the ring, as a cancelled
// hold. The record is the longest hold (`heldS`). In practice nothing is taken.
import { DoubleSide, Mesh, MeshBasicMaterial, RingGeometry, type Group } from 'three';
import type { Action } from './actions';
import { nearest } from './look';
import { wear } from './models';
import { box, dispose } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.0;

/** The hold run live: how long A has been held this time, and the longest hold. */
export class SearchHand {
  held = 0;
  best = 0;
  holding = false;
  presses = 0;

  constructor(readonly holdS: number) {}

  get done(): boolean {
    return this.best >= this.holdS;
  }
  press(): void {
    if (this.done) return;
    this.holding = true;
    this.presses++;
  }
  release(): void {
    this.holding = false;
    this.held = 0;
  }
  tick(dt: number): void {
    if (!this.holding || this.done) return;
    this.held = Math.min(this.holdS, this.held + dt);
    this.best = Math.max(this.best, this.held);
  }
}

const Y = 0.55;

export function build(ctx: ViewCtx): StationView {
  const { holdS } = ctx.pub as { holdS: number };
  const hand = new SearchHand(holdS);
  const g: Group = ctx.group;
  // A crate with its lid ajar and a sack beside it: any open container.
  const crate = box(0.6, 0.45, 0.45, 0x8a6a48);
  crate.position.set(0, 0.225, -0.1);
  const lid = box(0.62, 0.04, 0.47, 0x6d5132);
  lid.position.set(0, 0.49, -0.22);
  lid.rotation.x = -0.5;
  const sack = box(0.25, 0.35, 0.22, 0xb9a27a);
  sack.position.set(0.48, 0.175, -0.05);
  g.add(crate, lid, sack);
  // The 3D crate and sack take the drawn ones' places; the lid stays ajar (models.ts, once loaded).
  void wear(crate, 'wooden_crate', { sit: 'base' });
  void wear(sack, 'hessian_sack', { fit: 'height' });
  const track = new Mesh(
    new RingGeometry(0.09, 0.12, 48),
    new MeshBasicMaterial({ color: nearest(0x12141c), side: DoubleSide, toneMapped: false }),
  );
  track.position.set(0, Y + 0.25, 0.15);
  const ringMat = new MeshBasicMaterial({ color: nearest(0x5fb36a), side: DoubleSide, toneMapped: false });
  let ring = new Mesh(new RingGeometry(0.09, 0.12, 48, 1, Math.PI / 2, 0.0001), ringMat);
  g.add(track, ring);
  let shown = -1;

  const place = () => {
    const k = hand.done ? 1 : hand.held / holdS;
    if (Math.abs(k - shown) < 0.005) return;
    shown = k;
    ring.geometry.dispose();
    g.remove(ring);
    // Clockwise from the top.
    ring = new Mesh(
      new RingGeometry(0.09, 0.12, 48, 1, Math.PI / 2 - k * Math.PI * 2, Math.max(0.0001, k * Math.PI * 2)),
      ringMat,
    );
    ring.position.copy(track.position).setZ(track.position.z + 0.002);
    g.add(ring);
  };
  place();

  return {
    pose: () => ({ eye: [0, 1.25, stand], look: [0, 0.45, 0], fov: 55 }),
    input(a: Action, down: boolean) {
      if (a !== 'a') return;
      if (down) hand.press();
      else hand.release();
    },
    update(dt: number) {
      hand.tick(dt);
      place();
    },
    record: () => ({ heldS: Math.round(hand.best * 1000) / 1000 }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? 'Searched.'
        : hand.holding
          ? `Searching... keep holding (${hand.held.toFixed(1)} of ${holdS} s).`
          : hand.presses > 0
            ? 'Let go too soon: hold A until the ring closes.'
            : 'Hold A to search; the ring closes when it is done.';
      return {
        goal: 'Search the container',
        line,
        keys: 'Hold A (Space) to search',
        data: {
          held: Number(hand.held.toFixed(3)),
          holdS,
          holding: hand.holding,
          presses: hand.presses,
        },
      };
    },
    destroy: () => dispose(g),
  };
}
