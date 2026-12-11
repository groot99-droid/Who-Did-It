// Kneading at the trough (DECISIONS A623; the rule is GDD 3.35 `knead`, `@wdi/shared` `rules/minigames/knead.ts`). The
// player stands over the trough with the dough under the hands. Hold A: the heel of the hand pushes and a dot runs
// round the ring on the board; let go with it in the green. Then fold the way the arrow on the dough points: up (away),
// right, down (toward you) or left. Every cycle goes through the rule's own `kneadApply`, as the 2.5D widget does.
import { ConeGeometry, Mesh, RingGeometry, SphereGeometry, type Group } from 'three';
import {
  kneadApply,
  kneadFold,
  kneadGrade,
  kneadSpoiled,
  kneadStart,
  kneadWon,
  kneadZone,
  type KneadGrade,
  type KneadPublic,
  type KneadStroke,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import { box, dispose, mesh, tint } from './kit_bakery';
import { hideWorldProp, platePlane } from './look';
import { wear } from './models';
import type { StationView, ViewCtx } from './registry';

export const stand = 0.75;
const TOP = 0.86;
const RING_R = 0.26;
const WAY_KEY: Record<string, number> = { up: 0, right: 1, down: 2, left: 3 };
const WAY_WORD = ['away from you (up)', 'right', 'toward you (down)', 'left'];
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

export type KneadLast = 'none' | KneadGrade | 'misfold';

/** The board as the hands play it: the record, and each cycle through `kneadApply`. */
export class KneadHands {
  readonly strokes: KneadStroke[] = [];
  readonly state = kneadStart();
  phase: 'push' | 'hold' | 'fold' = 'push';
  elapsed = 0;
  last: KneadLast = 'none';
  lastAt = -Infinity;
  private from = 0;
  private pending: { pushS: number; t: number; grade: KneadGrade } | null = null;

  constructor(readonly pub: KneadPublic) {}

  get done(): boolean {
    return kneadWon(this.pub, this.state) || kneadSpoiled(this.pub, this.state);
  }
  get held(): number {
    return this.phase === 'hold' ? this.elapsed - this.from : (this.pending?.pushS ?? 0);
  }
  get ring(): number {
    return Math.min(1, this.held / this.pub.ringS);
  }
  get zone(): number {
    return kneadZone(this.pub, this.state.n);
  }
  get way(): number {
    return kneadFold(this.pub, this.state.n);
  }
  get ready(): boolean {
    return this.phase === 'hold' && kneadGrade(this.pub, this.state.n, Math.max(0.001, this.held)) === 'good';
  }

  private note(l: KneadLast): void {
    this.last = l;
    this.lastAt = this.elapsed;
  }

  press(): void {
    if (this.done || this.phase !== 'push') return;
    this.phase = 'hold';
    this.from = this.elapsed;
  }

  release(): void {
    if (this.phase !== 'hold') return;
    const pushS = Math.min(this.pub.ringS, Math.max(0.001, r3(this.elapsed - this.from)));
    const t = r3(this.elapsed);
    const grade = kneadGrade(this.pub, this.state.n, pushS);
    if (grade === 'rushed' || grade === 'tough') {
      this.strokes.push({ t, pushS, fold: -1 });
      kneadApply(this.pub, this.state, pushS, -1);
      this.phase = 'push';
      return this.note(grade);
    }
    this.pending = { pushS, t, grade };
    this.phase = 'fold';
  }

  fold(way: number): void {
    if (this.phase !== 'fold' || !this.pending) return;
    const { pushS, t, grade } = this.pending;
    this.pending = null;
    this.strokes.push({ t, pushS, fold: way });
    const { foldOk } = kneadApply(this.pub, this.state, pushS, way);
    this.phase = 'push';
    this.note(foldOk ? grade : 'misfold');
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    // A hand held to the end of the ring lets go by itself, overworked.
    if (this.phase === 'hold' && this.elapsed - this.from >= this.pub.ringS) this.release();
  }
}

/** An arc of the ring from share `f0` to `f1`, clockwise from the far side as seen from above. */
function arc(f0: number, f1: number, color: number, inner: number, outer: number): Mesh {
  const m = mesh(
    new RingGeometry(inner, outer, 48, 1, Math.PI / 2 - 2 * Math.PI * f1, 2 * Math.PI * (f1 - f0)),
    color,
  );
  m.rotation.x = -Math.PI / 2;
  return m;
}

const LUMPS: readonly (readonly [number, number])[] = [
  [-0.12, -0.03],
  [-0.05, -0.08],
  [0.07, -0.07],
  [0.13, 0],
  [0.1, 0.06],
  [0.02, 0.08],
  [-0.08, 0.06],
  [-0.14, 0.03],
  [-0.02, -0.01],
  [0.05, 0.02],
];

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as KneadPublic;
  const hands = new KneadHands(pub);
  const g: Group = ctx.group;

  // The mixing room's own dough trough, front and inside (its plates, look.ts); it stands 0.855 m, the board's TOP.
  const unhide = hideWorldProp(g, ['dough_trough']);
  const front = platePlane('knead', 'front', 0.914, 0.855);
  front.position.set(0, 0.4275, 0.33);
  const inside = platePlane('knead', 'top', 0.914, 0.656);
  inside.position.set(0, TOP - 0.004, 0);
  g.add(front, inside, box(0.85, 0.02, 0.52, 0x8a6a44, 0, TOP + 0.005, 0));
  const ringY = TOP + 0.02;
  const track = arc(0, 1, 0x3b2c20, RING_R - 0.018, RING_R + 0.018);
  track.position.y = ringY;
  g.add(track);
  let zoneFor = -1;
  let zoneMeshes: Mesh[] = [];
  const dough = mesh(new SphereGeometry(1, 24, 12), 0xeedfbf);
  dough.scale.set(0.17, 0.05, 0.12);
  dough.position.set(0, TOP + 0.03, 0);
  const lumps = LUMPS.map(([x, z]) => {
    const l = mesh(new SphereGeometry(0.03, 10, 6), 0xd9c69e);
    l.position.set(x, TOP + 0.055, z);
    return l;
  });
  const dot = mesh(new SphereGeometry(0.022, 12, 8), 0xfff4d2);
  const arrow = mesh(new ConeGeometry(0.035, 0.09, 12), 0xf0c75e);
  g.add(dough, ...lumps, dot, arrow);
  void wear(dough, 'dough_ball'); // the 3D dough, pressed with the drawn one (models.ts)

  const zoneMesh = () => {
    if (zoneFor === hands.state.n) return;
    for (const m of zoneMeshes) {
      g.remove(m);
      dispose(m);
    }
    const z = hands.zone;
    const mg = pub.margin;
    zoneMeshes = [
      arc(Math.max(0, z - mg), Math.min(1, z + pub.zoneLen + mg), 0xb5832c, RING_R - 0.02, RING_R + 0.02),
      arc(z, z + pub.zoneLen, 0x3fae5a, RING_R - 0.026, RING_R + 0.026),
    ];
    zoneMeshes.forEach((m, i) => ((m.position.y = ringY + 0.002 * (i + 1)), g.add(m)));
    zoneFor = hands.state.n;
  };

  return {
    pose: () => ({ eye: [0, 1.5, stand], look: [0, TOP, -0.04], fov: 50 }),
    input(action: Action, down: boolean) {
      if (action === 'a') return down ? hands.press() : hands.release();
      if (down && action in WAY_KEY) hands.fold(WAY_KEY[action]!);
    },
    update(dt) {
      hands.tick(dt);
      zoneMesh();
      const a = Math.PI / 2 - 2 * Math.PI * hands.ring;
      dot.position.set(Math.cos(a) * RING_R, ringY + 0.02, -Math.sin(a) * RING_R);
      tint(dot, hands.ready ? 0x7ee08f : 0xfff4d2);
      const press = hands.phase === 'hold' ? hands.ring : 0;
      dough.scale.set(0.17 + press * 0.04, 0.05 - press * 0.02, 0.12 + press * 0.02);
      const smooth = hands.state.smooth / pub.goal;
      lumps.forEach((l, i) => (l.visible = i < Math.round(LUMPS.length * (1 - smooth))));
      const flash = hands.elapsed - hands.lastAt < 0.6;
      const bad = hands.last === 'rushed' || hands.last === 'tough' || hands.last === 'misfold';
      tint(dough, flash ? (bad ? 0xd98a7a : hands.last === 'good' ? 0xf4f0d8 : 0xe8d29a) : 0xeedfbf);
      arrow.visible = hands.phase === 'fold' && !hands.done;
      if (arrow.visible) {
        const w = hands.way;
        const dx = [0, 1, 0, -1][w]!;
        const dz = [-1, 0, 1, 0][w]!;
        const bob = ctx.still ? 0 : Math.sin(hands.elapsed * 8) * 0.015;
        arrow.position.set(dx * (0.1 + bob), TOP + 0.13, dz * (0.08 + bob));
        arrow.rotation.set(dz * (Math.PI / 2), 0, -dx * (Math.PI / 2));
      }
    },
    record: () => ({ strokes: hands.strokes.map((k) => ({ ...k })) }),
    over: () => hands.done,
    hud() {
      const s = hands.state;
      const outcome = kneadWon(pub, s) ? 'kneaded' : kneadSpoiled(pub, s) ? 'torn' : 'play';
      const recent = hands.elapsed - hands.lastAt < 1.5;
      const said: Record<KneadLast, string> = {
        none: '',
        good: 'A clean push. ',
        poor: 'Just off the green: a little smoother. ',
        rushed: 'Let go too soon: it tore. ',
        tough: 'Held too long: it tore. ',
        misfold: 'Folded the wrong way: it tore. ',
      };
      const line =
        outcome === 'kneaded'
          ? 'Smooth as a pillow: the dough is kneaded.'
          : outcome === 'torn'
            ? 'Torn too often: the dough is spoiled.'
            : (recent ? said[hands.last] : '') +
              (hands.phase === 'fold'
                ? `Fold it ${WAY_WORD[hands.way]}: press that arrow.`
                : hands.phase === 'hold'
                  ? hands.ready
                    ? 'In the green: let go!'
                    : 'Pushing... let go with the dot in the green.'
                  : 'Hold A to push the dough; let go in the green.');
      return {
        goal: `Knead the dough smooth: ${s.smooth} of ${pub.goal} · tears ${s.tears} of ${pub.spoilAt}`,
        line,
        data: {
          outcome,
          phase: hands.phase,
          smooth: s.smooth,
          tears: s.tears,
          cycle: s.n,
          ring: Number(hands.ring.toFixed(3)),
          ready: hands.ready,
          zoneFrom: hands.zone,
          zoneTo: r3(hands.zone + pub.zoneLen),
          fold: hands.way,
          last: hands.last,
        },
      };
    },
    destroy() {
      unhide();
      dispose(g);
    },
  };
}
