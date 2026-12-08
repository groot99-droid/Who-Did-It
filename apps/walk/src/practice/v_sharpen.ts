// Sharpen in the walk (GDD 3.36, approved A625; the rule is `rules/sharpen.ts`). The grindstone turns, the blade on it
// tips with the wobble; Left and Right hold the needle in the green, and the edge comes only while it is there.
import { Group, Mesh, RingGeometry } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { Gauge, box, cyl, flat, lit, machineView, tint } from './kit';
import { SharpenMachine, type SharpenPublic } from './rules/sharpen';

export const stand = 1.1;
const Y = 0.85;

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as SharpenPublic;
  const m = new SharpenMachine(p);
  const g = ctx.group;
  const wheel = cyl(0.3, 0.1, lit(0x9c968a), [0, Y, -0.1], 28);
  wheel.rotation.z = Math.PI / 2;
  const legs = [-0.12, 0.12].map((x) => box(0.08, Y - 0.25, 0.08, lit(0x5a4028), [x, (Y - 0.25) / 2, -0.1]));
  // The wheel and its legs are one stand-in for the 3D grindstone (models.ts, once loaded).
  const stone = new Group();
  stone.add(wheel, ...legs);
  g.add(stone);
  void wear(stone, 'grindstone', { turn: [0, Math.PI / 2, 0], fit: 'height', sit: 'base' });
  const blade = new Group();
  blade.add(
    box(0.4, 0.05, 0.01, lit(0xb8bec4), [0, 0, 0]),
    box(0.14, 0.04, 0.03, lit(0x6b4a2b), [0.26, 0, 0]),
  );
  blade.position.set(0.1, Y + 0.3, 0.05);
  g.add(blade);
  // The dial: a half ring, its green arc, and the needle.
  const dial = new Group();
  dial.position.set(0, Y + 0.48, 0.1);
  dial.add(new Mesh(new RingGeometry(0.15, 0.17, 32, 1, 0, Math.PI), flat(0x2a2420)));
  dial.add(
    new Mesh(
      new RingGeometry(0.14, 0.18, 32, 1, Math.PI / 2 - p.band * (Math.PI / 2), p.band * Math.PI),
      flat(0x5fb36a),
    ),
  );
  const needle = box(0.012, 0.17, 0.01, flat(0xf2efe6), [0, 0.085, 0.01]);
  const pivot = new Group();
  pivot.add(needle);
  dial.add(pivot);
  g.add(dial);
  const time = new Gauge(g, 0.45, Y - 0.1, 0.5, 0xe0c050, 0.04);

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0, Y + 0.55, stand + 0.3], look: [0, Y + 0.3, 0], fov: 55 }),
    draw(dt) {
      if (!ctx.still) wheel.rotation.x += dt * 8;
      blade.rotation.z = m.angle * 0.6;
      pivot.rotation.z = -m.angle * (Math.PI / 2);
      tint(needle, m.inBand ? 0x5fb36a : 0xe06a4a);
      time.set(m.inS / p.needS, 0, 0, false);
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'A good edge.'
          : 'The wheel ran on and the edge is uneven.'
        : m.inBand
          ? 'On the edge: keep the needle in the green.'
          : 'Off the edge: lean with Left or Right to bring the needle back.';
      return {
        goal: `Hold the angle: ${m.inS.toFixed(1)} of ${p.needS} s · ${Math.max(0, p.limitS - m.t).toFixed(0)} s left`,
        keys: 'Left/Right lean the blade',
        line,
        data: {
          angle: Number(m.angle.toFixed(4)),
          band: p.band,
          inS: Number(m.inS.toFixed(3)),
          needS: p.needS,
          t: Number(m.t.toFixed(3)),
          limitS: p.limitS,
        },
      };
    },
  });
}
