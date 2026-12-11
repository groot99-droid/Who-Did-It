// The pour board in the walk (DECISIONS A624; the rule is GDD 3.16 `pour`, `@wdi/shared` `checkMinigame`). Hold A
// to pour into the vessel and let go with the level inside the marked band, once per step. Past the rim, or let go
// above the band, the vessel empties; let go below it and the level stays. The record is the hold of each pour that
// landed (`holdsS`), as the 2.5D widget's. The row that opened it dresses it: a lantern's oil, a bowl's water, wax into
// the votive at the rack, water into the jail's scrub pail.
import { CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, type Group } from 'three';
import type { PourPublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { RAMP, disposeGroup, hideWorldProp, ink, nearest, platePlane, surface } from './look';
import { place as setModel, wear } from './models';
import { box } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 0.85;

/** How a row dresses the pour: what fills, what holds it, and its colours. */
interface Dress {
  goal: string;
  what: string;
  vessel: number;
  liquid: number;
  /** The vessel's height above the floor, in metres. */
  y: number;
  /** The place's own props round the vessel; `lit(k)` shows the pours done, 0 to 1. */
  props?: (g: Group) => { lit(k: number): void };
}

/** The votive rack: stepped shelves of candles, one more lit with each pour that lands. */
function votives(g: Group) {
  const flames: Mesh[] = [];
  for (let row = 0; row < 2; row++) {
    const shelf = box(0.8, 0.04, 0.16, 0x4a3524);
    shelf.position.set(0, 0.8 + row * 0.16, -0.25 - row * 0.12);
    g.add(shelf);
    for (let i = 0; i < 6; i++) {
      const candle = box(0.04, 0.08, 0.04, 0xeee3c8);
      candle.position.set(-0.3 + i * 0.12, 0.86 + row * 0.16, -0.25 - row * 0.12);
      const flame = box(0.02, 0.035, 0.02, 0xffb457, true);
      flame.position.set(candle.position.x, candle.position.y + 0.06, candle.position.z);
      g.add(candle, flame);
      void wear(candle, 'votive_candle', { fit: 'height' }); // the 3D votive (models.ts)
      flames.push(flame);
    }
  }
  const legs = box(0.8, 0.8, 0.04, 0x3a2a1c);
  legs.position.set(0, 0.4, -0.4);
  g.add(legs);
  return { lit: (k: number) => flames.forEach((f, i) => (f.visible = i < 3 + Math.round(k * 9))) };
}

/** The jail's floor: flagstones, a brush and the wet patch that spreads as the pail is filled. */
function scrubFloor(g: Group) {
  const stones = box(1.4, 0.02, 1.0, 0x55575c);
  stones.position.set(0, 0.01, -0.1);
  const wet = box(1, 0.004, 1, 0x3a4652, true);
  const brush = box(0.22, 0.05, 0.08, 0x8a6a48);
  brush.position.set(-0.3, 0.045, 0.1);
  const bristles = box(0.2, 0.02, 0.07, 0xd9c79a);
  bristles.position.set(-0.3, 0.012, 0.1);
  g.add(stones, wet, brush, bristles);
  void wear(brush, 'scrub_brush', { also: [bristles], sit: 'base' }); // the 3D brush (models.ts)
  return {
    lit(k: number) {
      wet.scale.set(0.2 + 0.9 * k, 1, 0.15 + 0.6 * k);
      wet.position.set(0.15, 0.022, -0.05);
    },
  };
}
const DRESS: Record<string, Dress> = {
  lanternPour: { goal: 'Fill the lantern', what: 'oil', vessel: 0x2b2a2e, liquid: 0xd8a23a, y: 1.45 },
  doughPour: {
    goal: 'Mix the dough',
    what: 'flour, then water',
    vessel: 0x8a6a48,
    liquid: 0xe9e1cf,
    y: 0.95,
  },
  altarOffering: {
    goal: 'Make an offering',
    what: 'wax into the votive',
    vessel: 0x8a6a3a,
    liquid: 0xeee3c8,
    y: 1.0,
    props: votives,
  },
  jailScrub: {
    goal: 'Scrub the cells',
    what: 'water into the pail',
    vessel: 0x5a5f66,
    liquid: 0x7fa6c4,
    y: 0.4,
    props: scrubFloor,
  },
  // Crafting (`practice/craft.ts`): the basin's work, the mixer's dough.
  craftBasin: { goal: 'Work it at the basin', what: 'water', vessel: 0x5a5f66, liquid: 0x7fa6c4, y: 0.9 },
  craftDoughMixer: {
    goal: 'Mix at the dough mixer',
    what: 'flour and water',
    vessel: 0x9a9890,
    liquid: 0xe9e1cf,
    y: 0.95,
  },
};
const PLAIN: Dress = { goal: 'Pour to the line', what: 'water', vessel: 0x6a6a6a, liquid: 0x7fa6c4, y: 1.0 };
export const dressOf = (id: string): Dress => DRESS[id] ?? PLAIN;

/** The rule run live: the level, the step, and the hold of each pour that landed. */
export class PourHand {
  level = 0;
  step = 0;
  holding = false;
  readonly holdsS: number[] = [];
  last: 'poured' | 'spilled' | 'short' | null = null;

  constructor(readonly pub: PourPublic) {}

  get done(): boolean {
    return this.step >= this.pub.steps;
  }
  get band(): number {
    return this.pub.bands[Math.min(this.step, this.pub.steps - 1)]!;
  }

  press(): void {
    if (!this.done) this.holding = true;
  }

  tick(dt: number): void {
    if (!this.holding || this.done) return;
    this.level += this.pub.ratePerS * dt;
    if (this.level >= 1) [this.level, this.holding, this.last] = [0, false, 'spilled'];
  }

  release(): void {
    if (!this.holding) return;
    this.holding = false;
    const top = this.band + this.pub.bandFrac;
    if (this.level >= this.band && this.level <= top) {
      this.holdsS.push(this.level / this.pub.ratePerS);
      [this.step, this.level, this.last] = [this.step + 1, 0, 'poured'];
    } else if (this.level > top) [this.level, this.last] = [0, 'spilled'];
    else this.last = 'short';
  }
}

const H = 0.36;
const R = 0.11;

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as PourPublic;
  const d = dressOf(ctx.dress ?? '');
  const hand = new PourHand(pub);
  const g: Group = ctx.group;
  // Painted with tone mapping off in the game palette (look.ts, A625); the vessel's glass, the post's wood.
  const glassMat = ink(nearest(d.vessel), 0.35);
  glassMat.side = DoubleSide;
  const glass = new Mesh(new CylinderGeometry(R, R * 0.9, H, 24, 1, true), glassMat);
  glass.position.set(0, d.y + H / 2, 0);
  const base = new Mesh(new CylinderGeometry(R * 1.1, R * 1.1, 0.03, 24), ink(nearest(d.vessel)));
  base.position.set(0, d.y - 0.015, 0);
  const post = new Mesh(new CylinderGeometry(0.03, 0.04, d.y, 8), surface('wood', 61));
  post.position.set(0, d.y / 2, 0);
  const fill = new Mesh(new CylinderGeometry(R * 0.92, R * 0.86, 1, 24), ink(nearest(d.liquid)));
  const bandMesh = new Mesh(
    new CylinderGeometry(R * 1.04, R * 1.04, 1, 24, 1, true),
    new MeshBasicMaterial({
      color: RAMP.moss[4]!,
      transparent: true,
      opacity: 0.5,
      side: DoubleSide,
      toneMapped: false,
    }),
  );
  // The can that pours: it tips while A is held, and a stream runs from its spout.
  const can = new Mesh(new CylinderGeometry(0.05, 0.06, 0.16, 12), ink(RAMP.brass[1]!));
  const stream = new Mesh(new CylinderGeometry(0.008, 0.008, 1, 6), ink(nearest(d.liquid)));
  g.add(glass, base, post, fill, bandMesh, can, stream);
  // The dress's own place: the chapel's votive rack behind an offering (its plate), a lantern's brass rim.
  const unhide = hideWorldProp(g, ctx.dress === 'altarOffering' ? ['votive_rack'] : []);
  if (ctx.dress === 'altarOffering') {
    const rack = platePlane('pour', 'front', 0.9, 1.082);
    rack.position.set(0, 0.541, -0.35);
    // The chapel is dim: the plate takes its gloom.
    (rack.material as MeshBasicMaterial).color.set(RAMP.bone[0]!);
    g.add(rack);
  }
  if (ctx.dress === 'lanternPour') {
    // The lantern's brass rim, as the square's lanterns are trimmed.
    const ring = new Mesh(
      new CylinderGeometry(R * 1.12, R * 1.12, 0.025, 20, 1, true),
      ink(RAMP.lantern[1]!),
    );
    ring.position.set(0, d.y + H - 0.0125, 0);
    g.add(ring);
  }
  // The 3D pourer rides the drawn can; the vessel stays drawn, its level to be read (models.ts, once loaded).
  const oil = ctx.dress === 'lanternPour' || ctx.dress === 'altarOffering';
  void wear(can, oil ? 'oil_can' : 'water_jug', { fit: 'height', scale: 1.1 });
  if (ctx.dress === 'lanternPour') void setModel(g, 'storm_lantern', [0.42, 0, 0.05], 0.35, 0.4);
  if (ctx.dress === 'jailScrub') void setModel(g, 'scrub_brush', [0.36, 0, 0.18], 0.2, 0.9);
  const props = d.props?.(g);
  // The place's own things stand by (models.ts, once loaded); the lantern's is set above.
  const by = (
    {
      doughPour: ['mixing_bowl', 0.36],
      craftBasin: ['stone_basin', 0.6],
      craftDoughMixer: ['dough_tub', 0.7],
    } as Record<string, [string, number]>
  )[ctx.dress ?? ''];
  if (by) void setModel(g, by[0], [0.5, 0, 0.05], by[1], -0.3);
  let tilt = 0;

  const place = () => {
    const lv = Math.max(0.001, hand.level);
    fill.scale.set(1, lv * H, 1);
    fill.position.set(0, d.y + (lv * H) / 2, 0);
    bandMesh.scale.set(1, pub.bandFrac * H, 1);
    bandMesh.position.set(0, d.y + (hand.band + pub.bandFrac / 2) * H, 0);
    bandMesh.visible = !hand.done;
    can.position.set(0.12, d.y + H + 0.12, 0.02);
    can.rotation.z = (ctx.still ? (hand.holding ? 1 : 0) : tilt) * 1.1;
    stream.visible = hand.holding;
    const top = d.y + H + 0.05;
    const bottom = d.y + hand.level * H;
    stream.scale.set(1, Math.max(0.01, top - bottom), 1);
    stream.position.set(0.02, (top + bottom) / 2, 0.02);
    props?.lit(hand.step / pub.steps);
  };
  place();

  return {
    pose: () => ({ eye: [0, d.y + H + 0.2, stand], look: [0, d.y + H * 0.45, 0], fov: 55 }),
    input(a: Action, down: boolean) {
      if (a !== 'a') return;
      if (down) hand.press();
      else hand.release();
    },
    update(dt: number) {
      hand.tick(dt);
      tilt += ((hand.holding ? 1 : 0) - tilt) * Math.min(1, dt * 10);
      place();
    },
    record: () => ({ holdsS: [...hand.holdsS] }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? 'Full to the line.'
        : hand.last === 'spilled'
          ? 'Too much: it is empty again. Hold A to pour.'
          : hand.holding
            ? 'Pouring... let go inside the green band.'
            : hand.last === 'short'
              ? 'Short of the band: hold A to pour on.'
              : `Hold A to pour ${d.what}; let go inside the green band.`;
      return {
        goal: `${d.goal} · pour ${Math.min(hand.step + 1, pub.steps)} of ${pub.steps}`,
        line,
        keys: 'Hold A (Space) to pour',
        data: {
          step: hand.step,
          steps: pub.steps,
          level: Number(hand.level.toFixed(4)),
          band: Number(hand.band.toFixed(4)),
          bandFrac: pub.bandFrac,
          rate: pub.ratePerS,
          holding: hand.holding,
          last: hand.last ?? '',
        },
      };
    },
    destroy() {
      unhide();
      disposeGroup(g);
    },
  };
}
