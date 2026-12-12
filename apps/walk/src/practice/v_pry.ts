// Pry in the walk (GDD 3.36, approved A625; the rule is `rules/pry.ts`). A nailed crate and a crowbar under the lid: hold
// A to lean, the lid creaks up the gauge; let go in the give band before the slip line, nail by nail.
import { Group } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { Gauge, box, cyl, flat, lit, machineView } from './kit';
import { PryMachine, type PryPublic } from './rules/pry';

export const stand = 1.1;

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as PryPublic;
  const m = new PryMachine(p);
  const g = ctx.group;
  const H = 0.5;
  const body = box(0.8, H, 0.55, lit(0x9a7a52), [0, H / 2, 0]);
  const slats = [0.1, 0.25, 0.4].map((yy) => box(0.81, 0.02, 0.56, lit(0x7d6040), [0, yy, 0]));
  g.add(body, ...slats);
  // The lid hinges at the back and lifts at the front, where the bar is.
  const lid = new Group();
  lid.position.set(0, H, -0.275);
  lid.add(box(0.82, 0.04, 0.57, lit(0xa98658), [0, 0.02, 0.285]));
  const nails = Array.from({ length: p.nails }, (_, i) => {
    const n = cyl(0.012, 0.03, flat(0x2a2a2a), [-0.32 + (0.64 * (i + 0.5)) / p.nails, 0.05, 0.53], 8);
    lid.add(n);
    return n;
  });
  g.add(lid);
  const bar = new Group();
  bar.add(box(0.025, 0.025, 0.55, lit(0x3d4a5a), [0, 0, 0.27]));
  bar.position.set(0.18, H + 0.01, 0.27);
  g.add(bar);
  // The 3D crate under the drawn lid and its nails, and the 3D crowbar on the drawn bar (models.ts, once loaded).
  void wear(body, 'nailed_crate', { also: slats });
  void wear(bar, 'crowbar');
  const gauge = new Gauge(g, 0.55, 0.2, 0.6, 0xd9c7a0);

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0, H + 0.55, stand], look: [0.08, H, 0], fov: 55 }),
    draw() {
      lid.rotation.x = -m.gauge * 0.45;
      bar.rotation.x = -0.25 + m.gauge * 0.5;
      nails.forEach((n, i) => (n.visible = i >= m.nail));
      gauge.set(m.gauge, m.give, m.give + p.band, !m.done);
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'The lid comes off.'
          : 'The bar slips again and the crate splits.'
        : m.holding
          ? 'Leaning... let go inside the green band.'
          : m.last === 'slipped'
            ? 'It slipped. Hold A to lean again; let go in the green.'
            : m.last === 'short'
              ? 'Not enough: the lid sinks back. Hold A to lean.'
              : 'Hold A to lean on the bar; let go inside the green band.';
      return {
        goal: `Draw the nails: ${m.nail} of ${p.nails} · slips ${m.slips} of ${p.slipsAt}`,
        keys: 'Hold A (Space) to lean',
        line,
        data: {
          nail: m.nail,
          nails: p.nails,
          slips: m.slips,
          gauge: Number(m.gauge.toFixed(4)),
          lo: m.give,
          hi: Number((m.give + p.band).toFixed(4)),
          holding: m.holding,
          last: m.last ?? '',
        },
      };
    },
  });
}
