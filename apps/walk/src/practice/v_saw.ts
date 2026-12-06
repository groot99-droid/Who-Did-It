// Saw in the walk (GDD 3.36, approved A625; the rule is `rules/saw.ts`). A log across the horse (or the head saw's
// carriage); Left and Right push and pull the blade in turn, on the beat the pendulum swings.
import { Group } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { box, cyl, flat, lit, machineView, tint } from './kit';
import { SawMachine, type SawPublic } from './rules/saw';

export const stand = 1.2;
const Y = 0.8;

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as SawPublic;
  const m = new SawMachine(p);
  const g = ctx.group;
  const logR = p.hand ? 0.13 : 0.18;
  const log = cyl(logR, 1.3, lit(0x7a5634), [0, Y, 0]);
  log.rotation.z = Math.PI / 2;
  g.add(log);
  if (p.hand) for (const x of [-0.45, 0.45]) g.add(box(0.06, Y, 0.4, lit(0x5a4028), [x, Y / 2, 0]));
  else
    g.add(
      box(1.5, 0.08, 0.6, lit(0x4a4a4a), [0, Y - logR - 0.04, 0]),
      box(1.5, Y - logR - 0.08, 0.1, lit(0x3a3a3a), [0, (Y - logR - 0.08) / 2, 0]),
    );
  const kerf = box(0.02, 1, 0.02, flat(0x1a120b), [0, 0, logR + 0.002]);
  const saw = new Group();
  saw.add(box(p.hand ? 0.5 : 0.9, 0.1, 0.008, lit(0xa4aab0), [0, 0, 0]));
  saw.add(box(0.06, 0.12, 0.04, lit(0x8a6a48), [p.hand ? 0.27 : 0.47, 0.02, 0]));
  saw.rotation.y = Math.PI / 2;
  // The beat: a bob that swings once a stroke.
  const bob = cyl(0.04, 0.02, flat(0xe0c050), [0, 0, 0], 16);
  bob.rotation.x = Math.PI / 2;
  g.add(kerf, saw, bob);
  if (p.hand) void wear(saw, 'bow_saw'); // the 3D bow saw strokes as the drawn one (models.ts)
  let x = 0;

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0.35, Y + 0.45, stand], look: [0, Y - 0.05, 0], fov: 55 }),
    draw(dt) {
      const f = m.cut / p.strokes;
      kerf.scale.y = Math.max(0.002, f * logR * 2);
      kerf.position.y = Y + logR - (f * logR * 2) / 2;
      const want = m.lastSide * 0.18;
      x += (want - x) * Math.min(1, dt * 18);
      saw.position.set(0, Y + logR + 0.04 - f * logR * 2, 0.02 + x);
      const ph = m.lastSide === 0 ? 0 : ((m.tick - m.lastTick) * p.dt) / p.strokeS;
      bob.position.set(0.7, Y + 0.3, 0);
      tint(bob, m.lastSide !== 0 && Math.abs(ph - 1) <= p.band ? 0x5fb36a : 0xe0c050);
      bob.position.x = 0.7 + (ctx.still ? 0 : 0.08 * Math.sin(Math.PI * Math.min(ph, 2)));
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'Sawn through.'
          : 'The blade binds fast.'
        : m.last === 'stroke' || m.last === 'start'
          ? `${m.lastSide < 0 ? 'Right' : 'Left'} next, when the bob turns green.`
          : m.last && m.last !== 'stopped'
            ? `The blade binds (${m.last}). Start again: Left or Right, then the other on the beat.`
            : 'Left and Right in turn, one stroke each time the bob turns green.';
      return {
        goal: `Saw through: ${m.cut} of ${p.strokes} strokes · binds ${m.jams} of ${p.jamsAt}`,
        keys: 'Left/Right in turn, on the beat',
        line,
        data: {
          cut: m.cut,
          strokes: p.strokes,
          jams: m.jams,
          lastSide: m.lastSide,
          sinceS: m.lastSide === 0 ? -1 : Number(((m.tick - m.lastTick) * p.dt).toFixed(4)),
          strokeS: p.strokeS,
          band: p.band,
          hand: p.hand,
          last: m.last ?? '',
        },
      };
    },
  });
}
