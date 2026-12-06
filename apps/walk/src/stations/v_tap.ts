// The tap board in the walk (DECISIONS A624; the rule is GDD 3.16 `tap`, `@wdi/shared` `checkMinigame`). A marker
// sweeps a track back and forth once per `periodS`; A taps, and a tap while it crosses the green band is a hit and
// moves the band on. A miss starts the run again, as the 2.5D widget's `TapModel`. The record is every tap's time
// (`taps`). The row dresses it: the letter carried across the dartboard and pinned there, the arm-wrestle table, the
// market stall's haggle, the jail's barbell.
import { CircleGeometry, CylinderGeometry, Group, Mesh } from 'three';
import { hideWorldProp, ink, nearest, plate } from './look';
import { tapMarkerAt, type TapPublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { place as setModel, wear } from './models';
import { box, dispose, gauge } from './parts';
import type { Pose, StationView, ViewCtx } from './registry';

export const stand = 1.0;

interface Dress {
  goal: string;
  what: string;
  /** The disc behind the track (none when the props stand behind it), and the marker's colour. */
  board: number | null;
  marker: number;
  y: number;
  /** The place's own props, built once; `move(k)` shows the run's progress, 0 to 1. */
  props?: (g: Group) => { move(k: number): void };
  /** Where the camera stands, when the props want another view than the plain one. */
  pose?: Pose;
}

const cyl = (r: number, h: number, color: number): Mesh =>
  new Mesh(new CylinderGeometry(r, r, h, 16), ink(nearest(color)));

/** A tavern table, two forearms locked on it; the player's arm presses the other down as the hits run. */
function armTable(g: Group) {
  const top = box(0.9, 0.05, 0.6, 0x6b4a2e);
  top.position.set(0, 0.75, -0.2);
  g.add(top);
  for (const [x, z] of [
    [-0.4, -0.45],
    [0.4, -0.45],
    [-0.4, 0.05],
    [0.4, 0.05],
  ] as const) {
    const leg = box(0.05, 0.75, 0.05, 0x4a321f);
    leg.position.set(x, 0.375, z);
    g.add(leg);
  }
  // The elbows meet on the table; the clasped hands lean toward the loser.
  const pivot = new Group();
  pivot.position.set(0, 0.8, -0.2);
  g.add(pivot);
  const mine = box(0.08, 0.32, 0.08, 0xc99a74);
  mine.position.set(0.09, 0.15, 0.05);
  mine.rotation.z = 0.35;
  const theirs = box(0.09, 0.32, 0.09, 0x8f6446);
  theirs.position.set(-0.09, 0.15, -0.05);
  theirs.rotation.z = -0.35;
  const fists = box(0.12, 0.08, 0.1, 0xb5866a);
  fists.position.set(0, 0.31, 0);
  pivot.add(mine, theirs, fists);
  return { move: (k: number) => (pivot.rotation.z = 0.9 * k) };
}

/** A market stall: a counter of goods under a striped awning; each good offer shaves a crate off the asking. */
function stall(g: Group) {
  const counter = box(1.2, 0.85, 0.4, 0x7a5a3a);
  counter.position.set(0, 0.425, -0.3);
  g.add(counter);
  for (const x of [-0.6, 0.6]) {
    const post = box(0.05, 1.9, 0.05, 0x5a4028);
    post.position.set(x, 0.95, -0.12);
    g.add(post);
  }
  for (let i = 0; i < 6; i++) {
    const strip = box(0.21, 0.03, 0.5, i % 2 ? 0xe9e1cf : 0xa63d32);
    strip.position.set(-0.525 + i * 0.21, 1.9, -0.3);
    strip.rotation.x = 0.25;
    g.add(strip);
  }
  const goods = [0xc9a046, 0x8a3b2e, 0x6f8b3a, 0xd8b26a].map((c, i) => {
    const b = box(0.2, 0.12, 0.2, c);
    b.position.set(-0.39 + i * 0.26, 0.91, -0.32);
    g.add(b);
    return b;
  });
  return { move: (k: number) => goods.forEach((b, i) => (b.visible = i >= Math.round(k * goods.length))) };
}

/** The jail's barbell on its rack: the bar rises a little with each lift in a row. */
function barbell(g: Group) {
  const rack = box(1.0, 0.05, 0.1, 0x3a3d42);
  rack.position.set(0, 0.6, -0.3);
  g.add(rack);
  for (const x of [-0.45, 0.45]) {
    const upright = box(0.05, 0.6, 0.05, 0x3a3d42);
    upright.position.set(x, 0.3, -0.3);
    g.add(upright);
  }
  const bar = new Group();
  const rod = cyl(0.015, 1.2, 0x9a9a9a);
  rod.rotation.z = Math.PI / 2;
  bar.add(rod);
  for (const x of [-0.5, -0.44, 0.44, 0.5]) {
    const plate = cyl(0.13, 0.04, 0x1d1e22);
    plate.rotation.z = Math.PI / 2;
    plate.position.set(x, 0, 0);
    bar.add(plate);
  }
  g.add(bar);
  void wear(bar, 'iron_barbell'); // the 3D barbell rides the lifted bar (models.ts)
  return { move: (k: number) => bar.position.set(0, 0.68 + 0.45 * k, -0.3) };
}

const DRESS: Record<string, Dress> = {
  letterTap: {
    goal: 'Deliver the letter',
    what: 'pin the letter',
    board: 0x2f2a24,
    marker: 0xf2efe6,
    y: 1.6,
  },
  armWrestle: {
    goal: 'Arm wrestle',
    what: 'heave',
    board: null,
    marker: 0xf2efe6,
    y: 1.25,
    props: armTable,
  },
  haggle: {
    goal: 'Haggle at the stall',
    what: 'press your offer',
    board: null,
    marker: 0xf2efe6,
    y: 1.35,
    props: stall,
    pose: { eye: [0, 1.6, 2.1], look: [0, 1.25, 0], fov: 60 },
  },
  jailGym: {
    goal: 'Work out at the weights',
    what: 'lift',
    board: null,
    marker: 0xf2efe6,
    y: 1.4,
    props: barbell,
  },
  // Crafting (`practice/craft.ts`): the anvil, struck in time.
  craftAnvil: { goal: 'Hammer it on the anvil', what: 'strike', board: 0x2b2826, marker: 0xffb347, y: 1.1 },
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
  if (d.board !== null) {
    const board = new Mesh(
      new CircleGeometry(0.4, 48),
      atBoard ? plate('darts', 'front') : ink(nearest(d.board)),
    );
    board.position.set(0, d.y, -0.03);
    g.add(board);
  }
  const props = d.props?.(g);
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
  // At the anvil the marker is the 3D hammer, and the anvil stands below the track (models.ts, once loaded).
  if (ctx.dress === 'craftAnvil') {
    void wear(marker, 'smith_hammer', { turn: [0, 0, Math.PI / 2], scale: 3 });
    void setModel(g, 'anvil', [0, 0, -0.25], 0.8);
  }

  const place = () => {
    track.set(hand.band, pub.bandFrac, hand.marker);
    marker.position.set((hand.marker - 0.5) * LEN, d.y + 0.07, 0.02);
    pins.forEach((p, i) => (p.visible = i < hand.hits));
    props?.move(hand.hits / pub.steps);
  };
  place();

  return {
    pose: () =>
      d.pose ??
      (d.props
        ? { eye: [0, d.y + 0.15, stand + 0.5], look: [0, d.y - 0.3, 0], fov: 55 }
        : { eye: [0, d.y, stand], look: [0, d.y, 0], fov: 50 }),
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
