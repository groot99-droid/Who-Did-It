// Chop in the walk (GDD 3.36, approved A625; the rule is `rules/chop.ts`). A trunk with a glowing notch on one side, the
// axe raised by a swing meter: Left or Right picks the side, A held raises the axe, let go in the band at the top.
import { Group } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { Gauge, box, cap, cyl, flat, lit, machineView } from './kit';
import { ChopMachine, type ChopPublic } from './rules/chop';

export const stand = 1.3;

/** The trunk by the row: a stump is low, a thick log is wide. */
const TRUNK: Record<string, { r: number; h: number }> = {
  grubStump: { r: 0.22, h: 0.5 },
  fellThickLog: { r: 0.3, h: 1.1 },
};

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as ChopPublic;
  const m = new ChopMachine(p);
  const g = ctx.group;
  const t = TRUNK[ctx.dress ?? ''] ?? { r: 0.2, h: 1.0 };
  const y = t.h * 0.75;
  g.add(
    cyl(t.r, t.h, lit(0x6b4a2b), [0, t.h / 2, 0]),
    cyl(t.r * 0.92, 0.01, lit(0xc8a77a), [0, t.h + 0.005, 0]),
  );
  const notch = [-1, 1].map((sd) => {
    // On the trunk's face, toward its left or right edge, where the player can see it.
    const n = box(0.08, 0.14, 0.05, flat(0xffb347), [sd * t.r * 0.72, y, t.r * 0.72]);
    n.rotation.y = sd * 0.78;
    g.add(n);
    return n;
  });
  const aim = [-1, 1].map((sd) => {
    const a = box(0.12, 0.03, 0.03, flat(0xf2efe6), [sd * (t.r + 0.16), y, 0.1]);
    g.add(a);
    return a;
  });
  // The axe pivots at the player's hands, in front of the trunk.
  const axe = new Group();
  axe.add(
    box(0.03, 0.6, 0.03, lit(0x8a6a48), [0, 0.3, 0]),
    box(0.16, 0.09, 0.02, lit(0x8d939a), [0.06, 0.58, 0]),
  );
  axe.position.set(0, y - 0.35, 0.3);
  g.add(axe);
  void wear(axe, 'woodcutter_axe', { turn: [0, -Math.PI / 2, 0], sit: 'base' }); // the 3D axe swings (models.ts)
  const meter = new Gauge(g, t.r + 0.45, y - 0.35, 0.7, 0xe0c050);
  let flash = 0;
  let seen = 0;

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0, y + 0.5, stand + 0.4], look: [0.1, y - 0.15, 0], fov: 50 }),
    draw(dt) {
      const k = m.cut + m.glances;
      if (k !== seen) [seen, flash] = [k, 0.3];
      flash = Math.max(0, flash - dt);
      notch.forEach((n, i) => {
        n.visible = (i === 0 ? -1 : 1) === m.notch && !m.done;
        n.scale.setScalar(ctx.still ? 1 : 1 + 0.15 * Math.sin(performance.now() / 120));
      });
      aim.forEach((a, i) => (a.visible = (i === 0 ? -1 : 1) === m.side));
      // Raised over the shoulder as the meter rises; brought down for a moment after a blow.
      axe.rotation.z = (m.side || 1) * (flash > 0 ? -0.6 : 0.2 + m.meter * 1.6);
      axe.position.x = (m.side || 1) * (t.r + 0.2);
      meter.set(m.meter, 1 - p.band, 1);
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'It comes apart.'
          : 'The axe sticks fast.'
        : m.swinging
          ? 'Let go of A inside the green band.'
          : m.last && m.last !== 'clean'
            ? `${cap(m.last)}: a glancing blow. Pick the glowing side, hold A, let go at the top.`
            : 'Pick the glowing side with Left or Right, then hold A and let go at the top.';
      return {
        goal: `Clean cuts ${m.cut} of ${p.cuts} · glancing blows ${m.glances} of ${p.sticksAt}`,
        keys: 'Left/Right pick the side · hold A (Space) to swing',
        line,
        data: {
          cut: m.cut,
          cuts: p.cuts,
          glances: m.glances,
          notch: m.notch,
          side: m.side,
          meter: Number(m.meter.toFixed(4)),
          band: p.band,
          swinging: m.swinging,
          last: m.last ?? '',
        },
      };
    },
  });
}
