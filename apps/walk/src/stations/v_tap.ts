// The tap board in the walk (DECISIONS A624; the rule is GDD 3.16 `tap`, `@wdi/shared` `checkMinigame`). A marker
// sweeps a track back and forth once per `periodS`; A taps, and a tap while it crosses the green band is a hit and
// moves the band on. A miss starts the run again, as the 2.5D widget's `TapModel`. The record is every tap's time
// (`taps`). The row dresses it: the letter carried across the dartboard and pinned there.
import { CircleGeometry, Mesh, type Group } from 'three';
import { hideWorldProp, ink, nearest, plate } from './look';
import { tapMarkerAt, type TapPublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { wear } from './models';
import { box, dispose, gauge } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.0;

interface Dress {
  goal: string;
  what: string;
  /** The board behind the track, and the marker's colour. */
  board: number;
  marker: number;
  y: number;
}
const DRESS: Record<string, Dress> = {
  letterTap: {
    goal: 'Deliver the letter',
    what: 'pin the letter',
    board: 0x2f2a24,
    marker: 0xf2efe6,
    y: 1.6,
  },
};
const PLAIN: Dress = { goal: 'Tap in the band', what: 'tap', board: 0x5a4632, marker: 0xf2efe6, y: 1.3 };

/** The rule run live: the clock, every tap's time, and the hits in a row. */
export class TapHand {
  elapsed = 0;
  hits = 0;
  misses = 0;
  readonly taps: number[] = [];
  last: 'hit' | 'miss' | null = null;

  constructor(readonly pub: TapPublic) {}

  get marker(): number {
    return tapMarkerAt(this.elapsed, this.pub.periodS);
  }
  get band(): number {
    return this.pub.bands[Math.min(this.hits, this.pub.steps - 1)]!;
  }
  get done(): boolean {
    return this.hits >= this.pub.steps;
  }
  tap(): void {
    if (this.done) return;
    this.taps.push(Math.round(this.elapsed * 1000) / 1000);
    const m = this.marker;
    const hit = m >= this.band && m <= this.band + this.pub.bandFrac;
    this.hits = hit ? this.hits + 1 : 0;
    if (!hit) this.misses++;
    this.last = hit ? 'hit' : 'miss';
  }
  tick(dt: number): void {
    if (!this.done) this.elapsed += dt;
  }
}

const LEN = 0.6;

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as TapPublic;
  const d = DRESS[ctx.dress ?? ''] ?? PLAIN;
  const hand = new TapHand(pub);
  const g: Group = ctx.group;
  // The letter is pinned at the tavern's own dartboard (its plate, look.ts); elsewhere a plain board in the palette.
  const atBoard = ctx.dress === 'letterTap';
  const unhide = hideWorldProp(g, atBoard ? ['dartboard'] : []);
  const board = new Mesh(
    new CircleGeometry(0.4, 48),
    atBoard ? plate('darts', 'front') : ink(nearest(d.board)),
  );
  board.position.set(0, d.y, -0.03);
  g.add(board);
  const track = gauge(g, LEN, 'x');
  track.group.position.set(0, d.y, 0);
  const marker = box(0.07, 0.05, 0.01, d.marker, true);
  g.add(marker);
  const pins = Array.from({ length: pub.steps }, (_, i) => {
    const p = box(0.05, 0.035, 0.01, d.marker, true);
    p.position.set((i - (pub.steps - 1) / 2) * 0.08, d.y - 0.18, 0);
    g.add(p);
    return p;
  });

  // The letter and the pinned ones are the 3D sealed letter (models.ts, once loaded).
  if (atBoard) for (const p of [marker, ...pins]) void wear(p, 'sealed_letter', { scale: 1.6 });

  const place = () => {
    track.set(hand.band, pub.bandFrac, hand.marker);
    marker.position.set((hand.marker - 0.5) * LEN, d.y + 0.07, 0.02);
    pins.forEach((p, i) => (p.visible = i < hand.hits));
  };
  place();

  return {
    pose: () => ({ eye: [0, d.y, stand], look: [0, d.y, 0], fov: 50 }),
    input(a: Action, down: boolean) {
      if (a === 'a' && down) hand.tap();
    },
    update(dt: number) {
      hand.tick(dt);
      place();
    },
    record: () => ({ taps: [...hand.taps] }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? 'Done, every tap in the band.'
        : hand.last === 'miss'
          ? 'Missed: the run starts again. Tap A as the marker crosses the green band.'
          : `Tap A as the marker crosses the green band to ${d.what}.`;
      return {
        goal: `${d.goal} · ${hand.hits} of ${pub.steps} in a row`,
        line,
        keys: 'A (Space) taps',
        data: {
          hits: hand.hits,
          steps: pub.steps,
          misses: hand.misses,
          presses: hand.taps.length,
          marker: Number(hand.marker.toFixed(4)),
          band: Number(hand.band.toFixed(4)),
          bandFrac: pub.bandFrac,
          last: hand.last ?? '',
        },
      };
    },
    destroy() {
      unhide();
      dispose(g);
    },
  };
}
