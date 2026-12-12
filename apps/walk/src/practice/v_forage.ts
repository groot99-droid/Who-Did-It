// Forage in the walk (GDD 3.36, approved A625; the rule is `rules/forage.ts`). A patch in two rows and the true plant on a
// slate beside it; the arrows move the marker, A picks. A look-alike's colour and shape stray from the true one by the
// board's tell, less at a higher level.
import { Color, Group } from 'three';
import { place } from '../stations/models';
import type { StationView, ViewCtx } from '../stations/registry';
import { ball, box, cyl, flat, lit, machineView } from './kit';
import { ForageMachine, type ForagePublic } from './rules/forage';

export const stand = 1.0;

/** The plant by the node: its leaf or fruit colour, and whether it is a cap (mushroom) or a sprig. */
const PLANT: Record<string, { c: number; cap?: boolean; word: string }> = {
  herb: { c: 0x5f9a45, word: 'herbs' },
  berries: { c: 0xa3243a, word: 'berries' },
  mushroom: { c: 0xc9a36b, cap: true, word: 'mushrooms' },
  resin: { c: 0xd89a2a, word: 'resin beads' },
};

function plant(kind: { c: number; cap?: boolean }, fake: boolean, tell: number): Group {
  const p = new Group();
  const col = new Color(kind.c);
  if (fake) col.offsetHSL(0.09 * tell, -0.2 * tell, 0.1 * tell);
  if (kind.cap) {
    p.add(cyl(0.015, 0.06, lit(0xe8e0cc), [0, 0.03, 0], 8));
    const cap = ball(0.045, lit(col.getHex()), [0, 0.07, 0]);
    cap.scale.y = fake ? 0.6 + 0.4 * (1 - tell) : 0.6;
    p.add(cap);
    if (fake) p.add(ball(0.012, flat(0xf2efe6), [0.02, 0.09, 0.02]));
  } else {
    p.add(cyl(0.006, 0.14, lit(0x3d5a2a), [0, 0.07, 0], 6));
    const n = fake ? 3 : 4;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      p.add(ball(0.025, lit(col.getHex()), [Math.cos(a) * 0.035, 0.1 + (i % 2) * 0.03, Math.sin(a) * 0.035]));
    }
  }
  return p;
}

export function build(ctx: ViewCtx): StationView {
  const p = ctx.pub as ForagePublic;
  const m = new ForageMachine(p);
  const g = ctx.group;
  const kind = PLANT[ctx.dress ?? ''] ?? PLANT.herb!;
  const gap = 0.16;
  const w = p.cols * gap;
  g.add(box(w + 0.2, 0.04, 0.5, lit(0x4b3a26), [0, 0.02, 0]));
  const spots = p.plants.map((x, i) => {
    const r = Math.floor(i / p.cols);
    const pl = plant(kind, x === 0, p.tell);
    pl.position.set(-w / 2 + gap * ((i % p.cols) + 0.5), 0.04, -0.1 + r * 0.2);
    g.add(pl);
    return pl;
  });
  // The slate: the true plant, to compare.
  g.add(box(0.2, 0.26, 0.02, lit(0x2f2f33), [w / 2 + 0.24, 0.17, -0.05]));
  const ref = plant(kind, false, 0);
  ref.position.set(w / 2 + 0.24, 0.08, -0.02);
  g.add(ref);
  // 3D plants grow by the bed (models.ts, once loaded); the bed's own stay drawn, their tells to be read.
  const wild =
    ctx.dress === 'mushroom' ? ['mushroom_cluster', 'herb_sorrel'] : ['herb_foxglove', 'herb_nettle'];
  void place(g, wild[0]!, [-w / 2 - 0.22, 0, -0.12], 0.25, 0.5);
  void place(g, wild[1]!, [-w / 2 - 0.2, 0, 0.14], 0.2, 1.7);
  const marker = box(0.12, 0.012, 0.12, flat(0xf2efe6, 0.8));
  g.add(marker);

  return machineView(g, m, p.dt, {
    pose: () => ({ eye: [0.05, 0.75, stand * 0.75], look: [0.05, 0.05, -0.02], fov: 55 }),
    draw() {
      spots.forEach((s, i) => (s.visible = !m.picked[i]));
      const c = spots[m.cursor]!.position;
      marker.position.set(c.x, 0.045, c.z);
    },
    hud() {
      const line = m.done
        ? m.won
          ? 'A good handful.'
          : 'Too few true ones left.'
        : m.last === 'spoiled'
          ? 'A look-alike: it spoiled one you had. Compare with the slate.'
          : 'Move with the arrows; A picks. Match the plant on the slate.';
      return {
        goal: `Pick ${p.need} true ${kind.word}: ${m.gathered} of ${p.need}`,
        keys: 'Arrows move · A (Space) picks',
        line,
        data: {
          cursor: m.cursor,
          cols: p.cols,
          plants: p.plants.join(''),
          picked: m.picked.map((x) => (x ? 1 : 0)).join(''),
          gathered: m.gathered,
          need: p.need,
          spoiled: m.spoiled,
          last: m.last ?? '',
        },
      };
    },
  });
}
