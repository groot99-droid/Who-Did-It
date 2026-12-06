// The stoke board in the walk (DECISIONS A624; the rule is GDD 3.16 `stoke`, `@wdi/shared` `checkMinigame`). Each A
// feeds the fire `stokePerTap` of heat, it cools `ratePerS` a second, and the heat must stay in the green band for
// `holdS` seconds running; leaving the band starts the count again, as the 2.5D widget's `StokeModel`. The record is
// every feed's time (`taps`). The row dresses it: oak into the brick oven, charcoal into the forge with a blade on the
// anvil, billets into the Collier's kiln.
import { CylinderGeometry, Mesh, type Group, type MeshBasicMaterial } from 'three';
import type { StokePublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { ink, nearest, surface } from './look';
import { model, place as setModel, wear } from './models';
import { box, dispose, gauge } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.2;

interface Dress {
  goal: string;
  fuel: string;
  body: number;
  /** What holds the heat, for the HUD's last line. */
  what: string;
  /** The place's own props; `heat(k)` shows the heat, 0 to 1. */
  props?: (g: Group) => { heat(k: number): void };
}

/** The forge: an anvil beside the hearth, a blade on it that glows with the heat. */
function anvil(g: Group) {
  const foot = box(0.16, 0.4, 0.16, 0x2b2c30);
  foot.position.set(-0.6, 0.2, 0.05);
  const top = box(0.36, 0.1, 0.14, 0x3a3c42);
  top.position.set(-0.6, 0.45, 0.05);
  const blade = box(0.3, 0.012, 0.05, 0x6a6a6a, true);
  blade.position.set(-0.6, 0.506, 0.05);
  g.add(foot, top, blade);
  // The 3D anvil sits on the drawn foot; the blade goes up onto its face (models.ts, once loaded).
  void wear(top, 'anvil', { sit: 'base', scale: 1.6 }).then((m) => {
    if (m) blade.position.y = 0.625;
  });
  return {
    heat: (k: number) =>
      (blade.material as MeshBasicMaterial).color.setRGB(0.4 + 0.6 * k, 0.4 + 0.15 * k, 0.4 - 0.3 * k),
  };
}

/** The Collier's kiln: a round brick drum with a chimney, smoke thickening with the heat. */
function drum(g: Group) {
  const body = new Mesh(new CylinderGeometry(0.5, 0.55, 0.9, 20), ink(nearest(0x7a5440)));
  body.position.set(0, 0.45, -0.95);
  const chimney = box(0.14, 0.5, 0.14, 0x5a3e30);
  chimney.position.set(0.15, 1.1, -1.05);
  const smoke = box(0.18, 0.3, 0.18, 0x9a9a9a, true);
  g.add(body, chimney, smoke);
  // Once the 3D kiln stands in front (build, models.ts) the drawn drum is not needed; the smoke stays.
  void model('brick_kiln').then((m) => {
    if (m) body.visible = chimney.visible = false;
  });
  return {
    heat(k: number) {
      smoke.scale.set(0.6 + k, 0.4 + 1.6 * k, 0.6 + k);
      smoke.position.set(0.15, 1.4 + 0.25 * k, -1.05);
    },
  };
}

const DRESS: Record<string, Dress> = {
  ovenStoke: { goal: 'Stoke the oven', fuel: 'oak', body: 0x8a4b36, what: 'The oven' },
  temper: { goal: 'Temper your tools', fuel: 'charcoal', body: 0x3a3330, what: 'The forge', props: anvil },
  fireKiln: { goal: 'Fire the kiln', fuel: 'billets', body: 0x7a5440, what: 'The kiln', props: drum },
  // Crafting (`practice/craft.ts`): the heat each station's recipes are made in.
  craftOven: { goal: 'Bake it in the oven', fuel: 'wood', body: 0x5f5a55, what: 'The oven' },
  craftBrickOven: { goal: 'Bake it in the brick oven', fuel: 'oak', body: 0x8a4b36, what: 'The brick oven' },
  craftKiln: { goal: 'Fire the kiln', fuel: 'charcoal', body: 0x6e6258, what: 'The kiln' },
  craftForge: { goal: 'Heat the forge', fuel: 'charcoal', body: 0x3c3633, what: 'The forge' },
};
const PLAIN: Dress = { goal: 'Keep the fire', fuel: 'wood', body: 0x6a6a6a, what: 'The fire' };

/** The rule run live: the heat, the time held in the band, the clock and every feed's time. */
export class StokeHand {
  heat = 0;
  held = 0;
  elapsed = 0;
  readonly taps: number[] = [];

  constructor(readonly pub: StokePublic) {}

  get inBand(): boolean {
    return this.heat >= this.pub.bandStart && this.heat <= this.pub.bandStart + this.pub.bandFrac;
  }
  get done(): boolean {
    return this.held >= this.pub.holdS;
  }
  feed(): void {
    if (this.done) return;
    this.heat = Math.min(1, this.heat + this.pub.stokePerTap);
    this.taps.push(Math.round(this.elapsed * 1000) / 1000);
  }
  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    this.heat = Math.max(0, this.heat - this.pub.ratePerS * dt);
    this.held = this.inBand ? this.held + dt : 0;
  }
}

const GAUGE = 0.6;

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as StokePublic;
  const d = DRESS[ctx.dress ?? ''] ?? PLAIN;
  const hand = new StokeHand(pub);
  const g: Group = ctx.group;
  const body = box(0.7, 0.8, 0.5, d.body);
  body.position.set(0, 0.4, -0.25);
  // A brick oven's body is brick (look.ts, A625).
  if (ctx.dress === 'ovenStoke' || ctx.dress === 'craftOven' || ctx.dress === 'craftBrickOven') {
    (body.material as MeshBasicMaterial).dispose();
    body.material = surface('brick', 71);
  }
  let front = 0;
  const mouth = box(0.36, 0.26, 0.02, 0x140c08, true);
  mouth.position.set(0, 0.42, 0.005);
  const fire = box(0.3, 0.2, 0.01, 0xff7a1a, true);
  const logs = [0, 1, 2].map((i) => {
    const l = box(0.08, 0.06, 0.3, 0x5b3a22);
    l.position.set(0.5, 0.03 + i * 0.06, 0.1);
    return l;
  });
  g.add(body, mouth, fire, ...logs);
  // The 3D logs ride the drawn ones; the brick oven takes the body's place, mouth and fire drawn on it (models.ts).
  for (const l of logs) void wear(l, 'oak_billet');
  // The 3D oven, forge or kiln takes the body's place; it is deeper than the drawn body, so its mouth and fire come
  // out to its face once loaded (models.ts).
  const shell = (
    {
      ovenStoke: ['small_brick_oven', 0.2],
      temper: ['smith_forge', 0.15],
      craftOven: ['small_brick_oven', 0.2],
      craftBrickOven: ['small_brick_oven', 0.2],
      craftForge: ['smith_forge', 0.15],
      craftKiln: ['brick_kiln', 0.2],
      fireKiln: ['brick_kiln', 0.2],
    } as Record<string, [string, number]>
  )[ctx.dress ?? ''];
  if (shell)
    void wear(body, shell[0], { fit: 'height' }).then((m) => {
      if (m) front = shell[1];
    });
  if (ctx.dress === 'ovenStoke') void setModel(g, 'charcoal_sack', [0.8, 0, -0.2], 0.45, -0.3);
  const dial = gauge(g, GAUGE, 'y');
  dial.group.position.set(0.5, 0.35, 0.1);
  const lamp = box(0.06, 0.06, 0.02, 0x333333, true);
  lamp.position.set(0.5, 0.3 + GAUGE + 0.12, 0.1);
  g.add(lamp);
  const props = d.props?.(g);

  const place = () => {
    const k = Math.max(0.02, hand.heat);
    fire.scale.set(1, k, 1);
    fire.position.set(0, 0.3 + (0.2 * k) / 2, front + 0.012);
    mouth.position.z = front + 0.005;
    dial.set(pub.bandStart, pub.bandFrac, hand.heat);
    const lit = hand.held / pub.holdS;
    // The lamp above the gauge fills from dark to green as the heat is held.
    (lamp.material as MeshBasicMaterial).color.setRGB(0.2, 0.2 + 0.5 * lit, 0.2);
    props?.heat(hand.heat);
  };
  place();

  return {
    pose: () => ({ eye: [0.15, 1.1, stand], look: [0.2, 0.55, 0], fov: 55 }),
    input(a: Action, down: boolean) {
      if (a === 'a' && down) hand.feed();
    },
    update(dt: number) {
      hand.tick(dt);
      place();
    },
    record: () => ({ taps: [...hand.taps] }),
    over: () => hand.done,
    hud() {
      const line = hand.done
        ? `${d.what} holds its heat.`
        : hand.inBand
          ? `In the band: hold it there (${hand.held.toFixed(1)} of ${pub.holdS} s).`
          : hand.heat > pub.bandStart
            ? 'Too hot: let it cool into the band.'
            : `Too cold: A feeds the fire ${d.fuel}.`;
      return {
        goal: `${d.goal} · hold the heat in the green band`,
        line,
        keys: 'A (Space) feeds the fire',
        data: {
          heat: Number(hand.heat.toFixed(4)),
          band: Number(pub.bandStart.toFixed(4)),
          bandFrac: pub.bandFrac,
          held: Number(hand.held.toFixed(3)),
          holdS: pub.holdS,
          presses: hand.taps.length,
        },
      };
    },
    destroy: () => dispose(g),
  };
}
