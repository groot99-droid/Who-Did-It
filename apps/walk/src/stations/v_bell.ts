// Ringing the hours in the belfry (DECISIONS A623; the rule is GDD 3.35 `bell`, `@wdi/shared` `rules/minigames/bell.ts`).
// The player stands under the bell with both hands on the rope and looks up at it swinging side to side in its frame.
// At each end of its arc it hangs for a moment; A pulls the rope, and a pull in that moment rings a stroke (Perfect in
// the middle of it, Good at its edges). A pull at any other time is Early, Late or Already rung: a weak pull, and only
// a few are forgiven. The end the bell is heading to is marked, teal while a pull would ring. The record is the time of
// every pull, read by the rule's own `bellJudge` as the 2.5D widget's model reads it; `checkStation` replays it.
import {
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Group as Pivot,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type Group,
  type Material,
} from 'three';
import { MAX_LIST, bellJudge, type BellPublic, type BellVerdict } from '@wdi/shared/rules';
import type { StationView, ViewCtx } from './registry';
import { nearest, surface } from './look';
import { wear } from './models';

export const stand = 1.5;
/** The bell's pivot above the floor, and the widest it swings from the plumb line, in radians. */
const PIVOT_Y = 3.4;
const SWING = 0.95;
/** A pull's verdict stays in the line this long. */
const CALL_S = 1.3;
const ROPE_S = 0.22;
const UP = new Vector3(0, 1, 0);

const ms = (t: number): number => Math.round(t * 1000) / 1000;

export type BellState = 'play' | 'rung' | 'spoiled' | 'late';

/** The ring as played: every pull judged by the rule as it is made. */
export class BellHand {
  elapsed = 0;
  readonly pulls: number[] = [];
  readonly verdicts: BellVerdict[] = [];
  strokes = 0;
  perfect = 0;
  weak = 0;
  rungTop = -1;

  constructor(readonly pub: BellPublic) {}

  get state(): BellState {
    if (this.weak > this.pub.maxWeak) return 'spoiled';
    if (this.strokes >= this.pub.strokes) return 'rung';
    return this.elapsed >= this.pub.timeLimitS ? 'late' : 'play';
  }

  /** The first top not yet rung whose moment has not ended: the end the bell is heading to. */
  get next(): number {
    const { tops, bandS } = this.pub;
    for (let i = Math.max(0, this.rungTop + 1); i < tops.length; i++)
      if (tops[i]! + bandS / 2 >= this.elapsed) return i;
    return tops.length - 1;
  }

  /** Whether a pull now would ring a stroke. */
  get onSwing(): boolean {
    const v = bellJudge(this.pub, this.rungTop, this.elapsed).verdict;
    return v === 'perfect' || v === 'good';
  }

  /** Where the bell hangs at `t`, -1 to 1: +1 at the first top, alternating ends. */
  lean(t = this.elapsed): number {
    const { tops, periodS } = this.pub;
    const first = tops[0] ?? 0;
    if (t <= first) return Math.cos(Math.PI * Math.min(1, (first - t) / periodS));
    let k = 0;
    while (k + 1 < tops.length && tops[k + 1]! <= t) k++;
    const gap = (tops[k + 1] ?? tops[k]! + periodS) - tops[k]!;
    return Math.cos(Math.PI * (k + Math.min(1, (t - tops[k]!) / gap)));
  }

  pull(): BellVerdict | null {
    const t = ms(this.elapsed);
    const last = this.pulls[this.pulls.length - 1];
    if (this.state !== 'play' || this.pulls.length >= MAX_LIST || (last !== undefined && t <= last))
      return null;
    const j = bellJudge(this.pub, this.rungTop, t);
    this.pulls.push(t);
    this.verdicts.push(j.verdict);
    if (j.verdict === 'perfect' || j.verdict === 'good') {
      this.rungTop = j.top;
      this.strokes += 1;
      if (j.verdict === 'perfect') this.perfect += 1;
    } else this.weak += 1;
    return j.verdict;
  }

  tick(dt: number): void {
    if (this.state === 'play') this.elapsed = Math.min(this.pub.timeLimitS, this.elapsed + dt);
  }
}

// Colours snap to the game palette (look.ts, A625); the frame is the chapel's dark oak.
const basic = (color: number): MeshBasicMaterial =>
  new MeshBasicMaterial({ toneMapped: false, color: nearest(color) });
const WORDS: Record<BellVerdict, string> = {
  perfect: 'Perfect',
  good: 'Good',
  early: 'Early: a weak pull',
  late: 'Late: a weak pull',
  again: 'Already rung: a weak pull',
};

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as BellPublic;
  const hand = new BellHand(pub);
  const g: Group = ctx.group;

  // The frame: two posts and the beam the bell hangs from.
  const postL = new Mesh(new BoxGeometry(0.18, PIVOT_Y + 0.3, 0.18), surface('wood', 31));
  postL.position.set(-1.3, (PIVOT_Y + 0.3) / 2, 0);
  const postR = new Mesh(new BoxGeometry(0.18, PIVOT_Y + 0.3, 0.18), surface('wood', 31));
  postR.position.set(1.3, (PIVOT_Y + 0.3) / 2, 0);
  const beam = new Mesh(new BoxGeometry(2.8, 0.2, 0.22), surface('wood', 33));
  beam.position.set(0, PIVOT_Y + 0.2, 0);
  // The bell on its headstock, turning about the beam.
  const pivot = new Pivot();
  pivot.position.set(0, PIVOT_Y, 0);
  const profile = [
    [0.05, 0],
    [0.22, -0.05],
    [0.28, -0.2],
    [0.33, -0.5],
    [0.46, -0.75],
    [0.5, -0.8],
  ].map(([x, y]) => new Vector2(x, y));
  const bell = new Mesh(new LatheGeometry(profile, 32), basic(0xa8782f));
  (bell.material as MeshBasicMaterial).side = DoubleSide; // both sides: the bell's mouth is seen from below
  const stock = new Mesh(new BoxGeometry(0.7, 0.14, 0.18), basic(0x3b2a1c));
  stock.position.y = 0.05;
  const clapper = new Mesh(new SphereGeometry(0.06, 10, 8), basic(0x2a2a2e));
  clapper.position.y = -0.7;
  // The wheel's rope: from the headstock's end down to the player's hands.
  const rope = new Mesh(new CylinderGeometry(0.014, 0.014, 1, 6), basic(0xd9c49a));
  pivot.add(bell, stock, clapper);
  // The ends of the arc: a lamp at each, teal when a pull would ring there.
  const ends = [1, -1].map((side) => {
    const m = new Mesh(new SphereGeometry(0.07, 12, 8), basic(0x55555c));
    m.position.set(side * Math.sin(SWING) * 0.85, PIVOT_Y - Math.cos(SWING) * 0.85, 0.15);
    return m;
  });
  g.add(postL, postR, beam, pivot, rope, ...ends);
  // The 3D bell swings with the drawn one and takes its ring glow (models.ts, once loaded).
  void wear(bell, 'church_bell', { fit: 'height', scale: 1.45 });

  let ropeT = ROPE_S;
  let call: { word: string; t: number } | null = null;
  const hands = [0, 1.15, stand - 0.35] as const;

  return {
    pose: () => ({ eye: [0, 1.6, stand], look: [0, 2.85, 0], fov: 62 }),
    input(action, down) {
      if (action !== 'a' || !down) return;
      const v = hand.pull();
      if (v === null) return;
      ropeT = 0;
      call = { word: WORDS[v], t: 0 };
    },
    update(dt) {
      hand.tick(dt);
      ropeT += dt;
      if (call && (call.t += dt) > CALL_S) call = null;
      const lean = hand.lean();
      pivot.rotation.z = lean * SWING;
      // The rope runs from the stock's end (which way the bell leans) down to the hands; a pull draws it down.
      const s = Math.sin(pivot.rotation.z);
      const top = [0.35 * Math.cos(pivot.rotation.z), PIVOT_Y + 0.05 + 0.35 * s, 0.1] as const;
      const drop = ctx.still ? 0 : Math.max(0, 1 - ropeT / ROPE_S) * 0.12;
      const bottom = [hands[0], hands[1] - drop, hands[2]] as const;
      const dx = top[0] - bottom[0];
      const dy = top[1] - bottom[1];
      const dz = top[2] - bottom[2];
      const len = Math.hypot(dx, dy, dz);
      rope.position.set((top[0] + bottom[0]) / 2, (top[1] + bottom[1]) / 2, (top[2] + bottom[2]) / 2);
      rope.scale.set(1, len, 1);
      rope.quaternion.setFromUnitVectors(UP, new Vector3(dx / len, dy / len, dz / len));
      // The end the bell is heading to: mustard while it travels, teal while a pull would ring.
      const live = hand.state === 'play';
      const side = hand.next % 2 === 0 ? 0 : 1;
      ends.forEach((m, i) =>
        (m.material as MeshBasicMaterial).color.set(
          nearest(!live || i !== side ? 0x55555c : hand.onSwing ? 0x4fb3a6 : 0xf0c75e),
        ),
      );
      (bell.material as MeshBasicMaterial).color.set(
        nearest(call && call.t < 0.25 && !ctx.still ? 0xe0b25a : 0xa8782f),
      );
    },
    record: () => ({ pulls: [...hand.pulls] }),
    over: () => hand.state !== 'play',
    hud() {
      const st = hand.state;
      const line =
        st === 'rung'
          ? `The hour is rung: ${pub.strokes} strokes on the swing.`
          : st === 'spoiled'
            ? 'Too many weak pulls. The ring is spoiled.'
            : st === 'late'
              ? 'The hour has passed before it was rung out.'
              : call
                ? call.word
                : hand.onSwing
                  ? 'Ring now: press A.'
                  : 'Watch the swing: pull with A when it reaches the lit end.';
      return {
        goal: `Ring ${pub.strokes} strokes on the swing · ${hand.strokes} rung · weak ${hand.weak} of ${pub.maxWeak}`,
        line,
        data: {
          state: st,
          strokes: hand.strokes,
          perfect: hand.perfect,
          weak: hand.weak,
          needed: pub.strokes,
          onSwing: hand.onSwing,
          lean: Number(hand.lean().toFixed(3)),
          last: hand.verdicts[hand.verdicts.length - 1] ?? 'none',
          elapsed: Number(hand.elapsed.toFixed(3)),
        },
      };
    },
    destroy() {
      g.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (m.material as Material).dispose();
      });
    },
  };
}
