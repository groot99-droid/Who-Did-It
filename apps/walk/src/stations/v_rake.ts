// Rake and set at the brick oven (DECISIONS A623; the rule is GDD 3.35 `rake`, `@wdi/shared` `rules/minigames/rake.ts`).
// The player looks into the hearth at a bed of coal columns and the teal line across them. LEVEL: left and right put the
// rake over a column, up and down raise and lower its head, X turns it, A draws it: every coal above the head goes onto
// the next column. SET: when the bed is level, glowing spots show; left and right carry a billet along the bed (X held:
// finely) and A lets it go. Every stroke goes through the rule's `strokeAllowed` and `rakeStroke` and every billet
// through `spotAt`, as the 2.5D widget does.
import { BoxGeometry, ConeGeometry, CylinderGeometry, type Group, type Material, type Mesh } from 'three';
import {
  bedFlat,
  evenColumns,
  rakeStroke,
  spotAt,
  strokeAllowed,
  strokeMoves,
  type RakePublic,
  type RakeStroke,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import { box, dispose, mesh, tint } from './kit_bakery';
import { hideWorldProp, surface } from './look';
import { wear } from './models';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.35;
const W = 1.3;
const FLOOR = 0.78;
const U = 0.045;
const SLIDE = 0.35;
const FINE = 0.08;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export type RakeNote = 'ok' | 'nothing' | 'full' | 'edge' | 'set' | 'miss' | 'none';

/** The bed as the rake plays it: the record, and every stroke through the rule's own helpers. */
export class RakeHand {
  heaps: number[];
  readonly strokes: RakeStroke[] = [];
  readonly sets: number[] = [];
  readonly taken: boolean[];
  missed = 0;
  col = 0;
  leave: number;
  facing: -1 | 1 = 1;
  x = 0.5;
  note: RakeNote = 'none';

  constructor(readonly pub: RakePublic) {
    this.heaps = [...pub.heaps];
    this.taken = pub.spots.map(() => false);
    this.leave = pub.level;
    let top = 0;
    for (let i = 1; i < this.heaps.length; i++) if (this.heaps[i]! > this.heaps[top]!) top = i;
    this.col = top;
    this.facing = top >= this.heaps.length - 1 ? -1 : 1;
  }

  get flat(): boolean {
    return bedFlat(this.heaps, this.pub.level, this.pub.tolerance);
  }
  get strokesLeft(): number {
    return this.pub.strokes - this.strokes.length;
  }
  get setCount(): number {
    return this.taken.filter(Boolean).length;
  }
  get won(): boolean {
    return this.flat && this.setCount >= this.pub.timbers;
  }
  get outcome(): 'play' | 'set' | 'over' | 'spent' {
    if (this.won) return 'set';
    if (!this.flat && this.strokesLeft <= 0) return 'over';
    return this.missed > this.pub.spares ? 'spent' : 'play';
  }
  get moves(): number {
    return strokeMoves(this.heaps, this.col, this.leave);
  }

  pick(dir: -1 | 1): void {
    if (this.outcome !== 'play' || this.flat) return;
    this.col = clamp(this.col + dir, 0, this.heaps.length - 1);
  }
  raise(dir: -1 | 1): void {
    if (this.outcome !== 'play' || this.flat) return;
    this.leave = clamp(this.leave + dir, 0, this.pub.depth);
  }
  turn(): void {
    this.facing = this.facing === 1 ? -1 : 1;
  }

  draw(): RakeNote {
    if (this.outcome !== 'play' || this.flat) return 'none';
    const to = this.col + this.facing;
    if (to < 0 || to >= this.heaps.length) return (this.note = 'edge');
    if (this.moves <= 0) return (this.note = 'nothing');
    if (!strokeAllowed(this.heaps, this.pub.depth, this.col, to, this.leave)) return (this.note = 'full');
    this.strokes.push({ from: this.col, to, leave: this.leave });
    rakeStroke(this.heaps, this.col, to, this.leave);
    // The rake follows the coal, ready to carry it on.
    this.col = to;
    this.leave = this.pub.level;
    return (this.note = 'ok');
  }

  carry(dx: number): void {
    if (this.outcome === 'play' && this.flat) this.x = r3(clamp(this.x + dx, 0, 1));
  }

  drop(): RakeNote {
    if (this.outcome !== 'play' || !this.flat) return 'none';
    const at = spotAt(this.pub, this.x, this.taken);
    this.sets.push(this.x);
    if (at >= 0) this.taken[at] = true;
    else this.missed += 1;
    return (this.note = at >= 0 ? 'set' : 'miss');
  }
}

/** The crumb oven's brick, as its walls are built (look.ts): a box's flat paint swapped for a brick surface. */
function bricks(m: Mesh, seed: number): Mesh {
  (m.material as Material).dispose();
  m.material = surface('brick', seed);
  return m;
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as RakePublic;
  const hand = new RakeHand(pub);
  const held = new Set<Action>();
  const g: Group = ctx.group;
  const unhide = hideWorldProp(g, ['brick_oven']);
  const n = pub.heaps.length;
  const cw = W / n;
  const colX = (i: number) => -W / 2 + cw * (i + 0.5);
  const bedX = (x: number) => -W / 2 + x * W;
  let elapsed = 0;

  // The hearth: floor, back wall, sides and the arch's lintel, in brick.
  const wallH = pub.depth * U + 0.2;
  g.add(
    bricks(box(W + 0.4, FLOOR, 0.7, 0x7a3b2a, 0, FLOOR / 2, -0.05), 1),
    box(W, 0.01, 0.4, 0x2a1a14, 0, FLOOR + 0.005, -0.05),
    bricks(box(W + 0.4, wallH, 0.08, 0x8a4532, 0, FLOOR + wallH / 2, -0.3), 2),
    bricks(box(0.2, wallH, 0.7, 0x8a4532, -W / 2 - 0.1, FLOOR + wallH / 2, -0.05), 3),
    bricks(box(0.2, wallH, 0.7, 0x8a4532, W / 2 + 0.1, FLOOR + wallH / 2, -0.05), 4),
    bricks(box(W + 0.4, 0.14, 0.7, 0x6f3324, 0, FLOOR + wallH + 0.07, -0.05), 5),
  );
  // The tolerance either side of the line, a pale band on the back wall.
  const tol = mesh(new BoxGeometry(W, pub.tolerance * 2 * U + U, 0.004), 0x4fb3a6, 0.25);
  tol.position.set(0, FLOOR + pub.level * U, -0.24);
  const line = box(W, 0.008, 0.01, 0x4fb3a6, 0, FLOOR + pub.level * U, -0.23);
  g.add(tol, line);
  const coals: Mesh[][] = pub.heaps.map((_, i) =>
    Array.from({ length: pub.depth }, (_, k) => {
      const c = box(cw * 0.86, U * 0.9, 0.3, 0x2b2522, colX(i), FLOOR + U * (k + 0.5), -0.06);
      g.add(c);
      return c;
    }),
  );
  const marks = pub.heaps.map((_, i) => box(cw * 0.7, 0.012, 0.03, 0x777777, colX(i), FLOOR + 0.006, 0.17));
  g.add(...marks);
  // The rake: an iron head across the column and a handle back toward the player.
  const head = box(cw * 0.95, 0.025, 0.34, 0xb9b3a6);
  const handle = box(0.025, 0.025, 0.9, 0x7b5a36);
  const turn = mesh(new ConeGeometry(0.03, 0.08, 10), 0xf0c75e);
  g.add(head, handle, turn);
  const spots = pub.spots.map((s) => {
    const m = box(pub.spotHalf * 2 * W, 0.01, 0.28, 0xffc04a);
    m.position.set(bedX(s), FLOOR + pub.level * U + 0.006, -0.06);
    return m;
  });
  const billets = pub.spots.map(() => {
    const b = mesh(new CylinderGeometry(0.035, 0.035, 0.3, 10), 0x8b5a2b);
    b.rotation.x = Math.PI / 2;
    b.visible = false;
    return b;
  });
  const carried = mesh(new CylinderGeometry(0.035, 0.035, 0.3, 10), 0xa06a35);
  carried.rotation.x = Math.PI / 2;
  g.add(...spots, ...billets, carried);
  // The 3D rake rides the drawn handle (its head with it), the 3D billets the drawn ones (models.ts, once loaded).
  void wear(handle, 'coal_rake', { also: [head], scale: 1.2 });
  for (const b of [...billets, carried]) void wear(b, 'oak_billet', { turn: [Math.PI / 2, 0, 0] });

  return {
    pose: () => ({ eye: [0, 1.5, stand], look: [0, FLOOR + 0.18, -0.06], fov: 55 }),
    input(action: Action, down: boolean) {
      if (down) held.add(action);
      else held.delete(action);
      if (!down) return;
      if (hand.flat) {
        if (action === 'a') hand.drop();
        return;
      }
      if (action === 'left' || action === 'right') hand.pick(action === 'left' ? -1 : 1);
      else if (action === 'up' || action === 'down') hand.raise(action === 'up' ? 1 : -1);
      else if (action === 'x') hand.turn();
      else if (action === 'a') hand.draw();
    },
    update(dt) {
      elapsed += dt;
      const k = (held.has('x') ? FINE : SLIDE) * dt;
      hand.carry(((held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0)) * k);
      const flat = hand.flat;
      for (let i = 0; i < n; i++) {
        const h = hand.heaps[i]!;
        coals[i]!.forEach((c, j) => {
          c.visible = j < h;
          const lifted = !flat && i === hand.col && j >= hand.leave;
          tint(c, lifted ? 0xff8a2a : j === h - 1 ? 0xc2461c : 0x2b2522);
        });
        tint(marks[i]!, Math.abs(h - pub.level) <= pub.tolerance ? 0x4fb3a6 : 0xd0643a);
      }
      head.visible = handle.visible = turn.visible = !flat && hand.outcome === 'play';
      const hy = FLOOR + hand.leave * U + 0.013;
      head.position.set(colX(hand.col), hy, -0.06);
      handle.position.set(colX(hand.col), hy + 0.12, 0.4);
      handle.rotation.x = -0.28;
      const bob = ctx.still ? 0 : Math.sin(elapsed * 6) * 0.01;
      turn.position.set(colX(hand.col) + hand.facing * (cw / 2 + 0.02 + bob), hy + 0.05, 0.14);
      turn.rotation.z = -hand.facing * (Math.PI / 2);
      const lit = spotAt(pub, hand.x, hand.taken);
      spots.forEach((s, i) => {
        s.visible = flat && !hand.taken[i];
        const glow = ctx.still ? 0.5 : 0.5 + 0.5 * Math.sin(elapsed * 4 + i);
        tint(s, i === lit ? 0xfff07a : glow > 0.5 ? 0xffb43a : 0xe8962a);
      });
      billets.forEach((b, i) => {
        b.visible = hand.taken[i]!;
        b.position.set(bedX(pub.spots[i]!), FLOOR + pub.level * U + 0.04, -0.06);
      });
      carried.visible = flat && hand.outcome === 'play';
      carried.position.set(bedX(hand.x), FLOOR + pub.level * U + 0.16, -0.06);
      tint(carried, lit >= 0 ? 0xc0873f : 0x8b5a2b);
    },
    record: () => ({ strokes: hand.strokes.map((s) => ({ ...s })), sets: [...hand.sets] }),
    over: () => hand.outcome !== 'play',
    hud() {
      const o = hand.outcome;
      const even = evenColumns(hand.heaps, pub.level, pub.tolerance);
      const said: Record<RakeNote, string> = {
        ok: 'Raked. ',
        nothing: 'Nothing above the head to drag. ',
        full: 'No room on that column. ',
        edge: 'That is the wall: X turns the rake. ',
        set: 'The billet takes. ',
        miss: 'Off the glow: that billet is spent. ',
        none: '',
      };
      const way = hand.facing > 0 ? 'right' : 'left';
      const line =
        o === 'set'
          ? 'The coals are level and the billets set: the oven will draw.'
          : o === 'over'
            ? 'Out of strokes with the bed uneven.'
            : o === 'spent'
              ? 'Too many billets spent off the glow.'
              : said[hand.note] +
                (hand.flat
                  ? 'Carry the billet over a glow with left and right; A lets it go.'
                  : `Column ${hand.col + 1}, head at ${hand.leave}: A drags ${hand.moves} ${way}. Up/down the head, X turns.`);
      return {
        goal: hand.flat
          ? `Set ${pub.timbers} billets on the glow: ${hand.setCount} set · ${Math.max(0, pub.spares - hand.missed)} spare`
          : `Level the coals to the line: ${even} of ${n} even · ${hand.strokesLeft} strokes left`,
        line,
        data: {
          outcome: o,
          phase: hand.flat ? 'set' : 'level',
          col: hand.col,
          leave: hand.leave,
          facing: hand.facing,
          moves: hand.moves,
          strokesLeft: hand.strokesLeft,
          heaps: hand.heaps.join(','),
          x: hand.x,
          lit: spotAt(pub, hand.x, hand.taken),
          set: hand.setCount,
          missed: hand.missed,
          note: hand.note,
        },
      };
    },
    destroy() {
      unhide();
      dispose(g);
    },
  };
}
