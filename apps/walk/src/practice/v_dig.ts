// Dig in the walk (GDD 3.36, approved A625; the rule is `rules/dig.ts`). A cut through the ground shows the soil and the
// vein: hold A and the spade goes down; let go with it in the ore band; past the band the vein breaks.
import { Group } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { box, flat, lit, machineView, tint } from './kit';
import { DigMachine, type DigPublic } from './rules/dig';

export const stand = 1.2;

/** The section's height in metres: depth 0 is its top, depth 1 its foot. */
const D = 0.9;
const TOP = 1.0;

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as DigPublic;
  const m = new DigMachine(p);
  const g = ctx.group;
  g.add(box(0.9, D, 0.3, lit(0x5b4632), [0, TOP - D / 2, -0.2]));
  g.add(box(0.95, 0.04, 0.35, lit(0x4f6b35), [0, TOP + 0.02, -0.2]));
  const vein = box(0.92, 1, 0.02, flat(0xb9b6a8, 0.9));
  const hole = box(0.16, 1, 0.02, flat(0x241a12));
  const spade = new Group();
  spade.add(
    box(0.03, 0.55, 0.03, lit(0x8a6a48), [0, 0.3, 0]),
    box(0.14, 0.18, 0.015, lit(0x8d939a), [0, -0.06, 0]),
  );
  g.add(vein, hole, spade);
  void wear(spade, 'spade', { fit: 'height' }); // the 3D spade digs as the drawn one (models.ts)
  const tally = Array.from({ length: p.holes }, (_, i) => {
    const t = box(0.06, 0.06, 0.06, flat(0x3a3a3a), [-0.4 + i * 0.09, TOP + 0.1, 0.05]);
    g.add(t);
    return t;
  });

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0, TOP + 0.1, stand + 0.5], look: [0, TOP - D * 0.45, 0], fov: 55 }),
    draw() {
      vein.scale.y = p.band * D;
      vein.position.set(0, TOP - (m.ore + p.band / 2) * D, -0.04);
      vein.visible = !m.done;
      const d = Math.max(0.002, m.depth);
      hole.scale.y = d * D;
      hole.position.set(0, TOP - (d * D) / 2, -0.03);
      spade.position.set(0, TOP - d * D + 0.04, 0.0);
      tally.forEach((t, i) => tint(t, i < m.got ? 0xd8d2b0 : 0x3a3a3a));
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'Ore lifted out.'
          : 'The vein breaks again; nothing to lift.'
        : m.holding
          ? 'Digging... let go when the spade is in the pale band.'
          : m.last === 'broke'
            ? 'Too deep: the vein broke. A new hole: hold A to dig.'
            : m.last === 'short'
              ? 'Not deep enough yet: hold A to dig on.'
              : 'Hold A to dig; let go with the spade in the pale ore band.';
      return {
        goal: `Dig out the ore: ${m.got} of ${p.holes} · broken veins ${m.breaks} of ${p.breaksAt}`,
        keys: 'Hold A (Space) to dig',
        line,
        data: {
          got: m.got,
          holes: p.holes,
          breaks: m.breaks,
          depth: Number(m.depth.toFixed(4)),
          lo: m.ore,
          hi: Number((m.ore + p.band).toFixed(4)),
          holding: m.holding,
          last: m.last ?? '',
        },
      };
    },
  });
}
