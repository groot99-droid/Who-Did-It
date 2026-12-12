// Break in the walk (GDD 3.36, approved A625; the rule is `rules/break.ts`). A rock face with a wandering crack; the arrows
// steer a ring, A swings the pick (or a fist on rubble), and the blow lands where the ring is when it comes down.
import { Group, Mesh, RingGeometry } from 'three';
import { wear } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { ball, box, flat, lit, machineView } from './kit';
import { BreakMachine, type BreakPublic } from './rules/break';

export const stand = 1.25;

const ROCK: Record<string, number> = { breakOre: 0x6f6a5e, stone: 0x77746e, breakBoulder: 0x7d7a74 };
/** Half the face's width and height, in metres; the rule's -1..1 maps onto it. */
const FX = 0.5;
const FY = 0.4;
const Y = 0.85;

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as BreakPublic;
  const m = new BreakMachine(p);
  const g = ctx.group;
  const rock = ball(0.7, lit(ROCK[ctx.dress ?? ''] ?? 0x6e6a64), [0, Y, -0.45]);
  rock.scale.set(1, 0.85, 0.7);
  g.add(rock);
  if (ctx.dress === 'breakOre')
    for (let i = 0; i < 9; i++)
      g.add(
        box(0.05, 0.04, 0.02, flat(0xc9c2a8), [Math.sin(i * 2.3) * 0.45, Y + Math.cos(i * 1.7) * 0.3, 0.03]),
      );
  const crack = new Group();
  for (let i = 0; i < 4; i++) {
    const seg = box(0.09, 0.016, 0.01, flat(0x14110e), [(i - 1.5) * 0.07, (i % 2 ? 1 : -1) * 0.015, 0]);
    seg.rotation.z = i % 2 ? 0.5 : -0.5;
    crack.add(seg);
  }
  const ring = new Mesh(new RingGeometry(0.92, 1, 32), flat(0xf2efe6, 0.9));
  ring.scale.setScalar(p.radius * FX);
  const dot = box(0.015, 0.015, 0.01, flat(0xf2efe6));
  g.add(crack, ring, dot);
  const pick = new Group();
  if (p.bare) pick.add(ball(0.07, lit(0xc9a27e), [0, 0.3, 0]));
  else
    pick.add(
      box(0.03, 0.55, 0.03, lit(0x8a6a48), [0, 0.27, 0]),
      box(0.34, 0.04, 0.03, lit(0x8d939a), [0, 0.55, 0]),
    );
  g.add(pick);
  // The 3D rock and pick take the drawn ones' places; the cracks, ring and dot stay drawn (models.ts, once loaded).
  void wear(rock, ctx.dress === 'breakOre' ? 'tin_ore_rock' : 'granite_boulder');
  if (!p.bare) void wear(pick, 'pickaxe', { turn: [0, Math.PI / 2, 0], sit: 'base' });
  let seen = 0;
  let shake = 0;

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0, Y + 0.15, stand], look: [0, Y - 0.05, 0], fov: 55 }),
    draw(dt) {
      const c = m.crack;
      crack.position.set(c.x * FX, Y + c.y * FY, 0.03);
      crack.visible = !m.done;
      ring.position.set(m.rx * FX, Y + m.ry * FY, 0.05);
      dot.position.copy(ring.position);
      if (m.hit + m.misses !== seen) [seen, shake] = [m.hit + m.misses, 0.25];
      shake = Math.max(0, shake - dt);
      const s = m.swingT < 0 ? 0 : m.swingT / p.swingS;
      pick.position.set(0.5 + m.rx * FX * 0.4, Y - 0.6 + m.ry * FY * 0.4, 0.2);
      pick.rotation.x = m.swingT < 0 ? 0.4 : 0.4 - s * 1.3;
      rock.position.x = ctx.still ? 0 : Math.sin(shake * 90) * shake * 0.05;
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'It splits.'
          : 'Your arms give out.'
        : m.swingT >= 0
          ? 'Keep the ring on the crack...'
          : m.last === 'miss'
            ? 'Missed the crack. Steer the ring onto it and swing.'
            : 'Steer the ring onto the crack with the arrows; A swings.';
      return {
        goal: `Split it: hits ${m.hit} of ${p.hits} · misses ${m.misses} of ${p.missesAt}`,
        keys: `Arrows aim · A (Space) ${p.bare ? 'strikes' : 'swings the pick'}`,
        line,
        data: {
          hit: m.hit,
          hits: p.hits,
          misses: m.misses,
          rx: Number(m.rx.toFixed(4)),
          ry: Number(m.ry.toFixed(4)),
          cx: Number(m.crack.x.toFixed(4)),
          cy: Number(m.crack.y.toFixed(4)),
          radius: p.radius,
          swinging: m.swingT >= 0,
          bare: p.bare,
          last: m.last ?? '',
        },
      };
    },
  });
}
