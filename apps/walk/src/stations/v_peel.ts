// The peel at the bakery ovens (DECISIONS A623; the rule is GDD 3.35 `peel`, `@wdi/shared` `rules/minigames/peel.ts`).
// The player stands before a row of oven mouths with the long peel. Left and right walk the peel along the row (each
// press queues one oven; the walk takes the rule's time); it sets a loaf in an empty oven it comes to, and at a baking
// one it walks by. A sets a loaf in the oven it stands at, or pulls the loaf there. The meter beside each mouth climbs
// pale, golden (the band), dark, burnt; pull nearest the band's middle line. Every act goes through `peelAct` at the
// view's clock, as the 2.5D widget does.
import { CylinderGeometry, SphereGeometry, type Group, type Material, type Mesh } from 'three';
import {
  loafState,
  peelAct,
  peelAge,
  peelAverage,
  peelStart,
  type LoafState,
  type PeelAct,
  type PeelPublic,
  type PeelResult,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import { box, dispose, label, mesh, tint } from './kit_bakery';
import { hideWorldProp, surface } from './look';
import { wear } from './models';
import type { StationView, ViewCtx } from './registry';

export const stand = 1.9;
const GAP = 0.85;
const MOUTH_Y = 1.0;
const METER_H = 0.5;
const ceil3 = (x: number): number => Math.max(0, Math.ceil(x * 1000 - 1e-9) / 1000);
const LOAF: Record<LoafState, number> = { pale: 0xead9a8, baked: 0xd99a3a, dark: 0x7a4a20, burnt: 0x1e1a18 };

/** The row as the peel works it: the walk, the record, and each act through `peelAct`. */
export class PeelHand {
  readonly st;
  readonly acts: PeelAct[] = [];
  pos = 0;
  route: number[] = [];
  elapsed = 0;
  last: PeelResult | 'none' = 'none';
  lastAt = -Infinity;
  lastGrade = 0;

  constructor(readonly pub: PeelPublic) {
    this.st = peelStart(pub);
  }

  get late(): boolean {
    return this.elapsed > this.pub.timeLimitS;
  }
  get outcome(): 'play' | 'baked' | 'spoiled' | 'weak' | 'late' {
    return this.st.outcome !== 'play' ? this.st.outcome : this.late ? 'late' : 'play';
  }
  get standing(): number | null {
    return Number.isInteger(this.pos) ? this.pos : null;
  }
  get walking(): boolean {
    return this.route.length > 0;
  }
  age(slot: number, t = this.elapsed): number {
    return peelAge(this.pub, this.st, slot, t);
  }
  state(slot: number): LoafState | 'empty' | 'pulled' {
    const f = this.st.fate[slot];
    return f === 0 ? 'empty' : f === 2 ? 'pulled' : loafState(this.pub, this.age(slot));
  }
  /** Seconds until the loaf at `slot` reaches the middle of its band; 0 past it or with none baking. */
  untilMiddle(slot: number): number {
    const at = this.st.inAt[slot];
    if (at === null || at === undefined) return 0;
    return Math.max(0, at + (this.pub.bakeS + this.pub.bandS / 2) / this.pub.heats[slot]! - this.elapsed);
  }

  private act(t: number, slot: number): PeelResult {
    const r = peelAct(this.pub, this.st, t, slot);
    if (r === 'set' || r === 'pull') this.acts.push({ t, slot });
    if (r === 'pull') this.lastGrade = this.st.grades[slot]!;
    if (r !== 'none' && r !== 'far') [this.last, this.lastAt] = [r, this.elapsed];
    return r;
  }

  tick(dt: number): void {
    if (this.outcome !== 'play') return;
    this.elapsed += dt;
    let now = this.elapsed - dt;
    let rem = dt;
    while (rem > 0 && this.route.length > 0) {
      const to = this.route[0]!;
      const need = Math.abs(to - this.pos) * this.pub.travelS;
      if (need > rem) {
        this.pos += (Math.sign(to - this.pos) * rem) / this.pub.travelS;
        break;
      }
      now += need;
      rem -= need;
      this.pos = to;
      this.route.shift();
      // An empty oven passed or come to gets its loaf; a baking one is passed by.
      if (this.st.fate[to] === 0) this.act(ceil3(now), to);
    }
    // A loaf left in past burning spoils the batch where it lies.
    for (let i = 0; i < this.pub.ovens; i++)
      if (this.st.fate[i] === 1 && this.state(i) === 'burnt') {
        this.st.outcome = 'spoiled';
        [this.last, this.lastAt] = ['burnt', this.elapsed];
      }
  }

  /** Queues one oven along from where the peel is going. */
  step(dir: -1 | 1): void {
    if (this.outcome !== 'play' || this.route.length >= 12) return;
    const end = this.route.length > 0 ? this.route[this.route.length - 1]! : Math.round(this.pos);
    const to = end + dir;
    if (to < 0 || to >= this.pub.ovens) return;
    this.route.push(to);
  }

  /** Works the oven the peel stands at: a loaf in, or the pull. */
  work(): void {
    const s = this.standing;
    if (this.outcome !== 'play' || s === null || this.walking) return;
    this.act(ceil3(this.elapsed), s);
  }
}

/** The bakery oven's brick (look.ts): a box's flat paint swapped for a brick surface. */
function bricks(m: Mesh, seed: number): Mesh {
  (m.material as Material).dispose();
  m.material = surface('brick', seed);
  return m;
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as PeelPublic;
  const hand = new PeelHand(pub);
  const g: Group = ctx.group;
  const unhide = hideWorldProp(g, ['oven']);
  const n = pub.ovens;
  const ox = (i: number) => (i - (n - 1) / 2) * GAP;
  const bandLo = pub.bakeS / pub.burnAfterS;
  const bandHi = (pub.bakeS + pub.bandS) / pub.burnAfterS;

  g.add(
    bricks(box(n * GAP + 0.4, 1.7, 0.7, 0x8a4532, 0, 0.85, -0.35), 6),
    box(n * GAP + 0.4, 0.08, 0.2, 0x5f2e20, 0, 0.74, 0.08),
  );
  const loaves: Mesh[] = [];
  const marks: Mesh[] = [];
  for (let i = 0; i < n; i++) {
    const x = ox(i);
    const mouth = box(0.5, 0.32, 0.02, 0x140c08, x, MOUTH_Y, 0.005);
    // The oven's floor runs out over the sill, where the loaf lies in the mouth's glow.
    const glow = box(0.44, 0.03, 0.16, 0xc4521c, x, MOUTH_Y - 0.15, 0.08);
    const loaf = mesh(new SphereGeometry(1, 16, 8), LOAF.pale);
    loaf.scale.set(0.13, 0.055, 0.09);
    loaf.position.set(x, MOUTH_Y - 0.1, 0.08);
    const meterX = x + 0.32;
    const track = box(0.05, METER_H, 0.02, 0x3b2c20, meterX, MOUTH_Y, 0.02);
    const gold = box(0.06, METER_H * (bandHi - bandLo), 0.022, 0xe8b04a, meterX, 0, 0.021);
    gold.position.y = MOUTH_Y - METER_H / 2 + METER_H * ((bandLo + bandHi) / 2);
    const mid = box(0.08, 0.006, 0.024, 0xfff4d2, meterX, gold.position.y, 0.022);
    const mark = box(0.09, 0.014, 0.03, 0xf4ecd8, meterX, MOUTH_Y - METER_H / 2, 0.03);
    const num = label([String(i + 1)], 0.14, 0.14);
    num.position.set(x, MOUTH_Y + 0.3, 0.005);
    loaves.push(loaf);
    marks.push(mark);
    g.add(mouth, glow, loaf, track, gold, mid, mark, num);
  }
  // The peel: a broad wooden blade at the mouth and its long handle back toward the player.
  const blade = box(0.3, 0.015, 0.34, 0xc9a26a);
  const shaft = mesh(new CylinderGeometry(0.014, 0.014, 1.3, 8), 0x8b6a3e);
  shaft.rotation.x = Math.PI / 2 - 0.2;
  const onPeel = mesh(new SphereGeometry(1, 16, 8), LOAF.baked);
  onPeel.scale.set(0.12, 0.05, 0.08);
  g.add(blade, shaft, onPeel);
  // The 3D peel rides the drawn shaft, blade and all (models.ts, once loaded); the loaves keep their baking colours.
  void wear(shaft, 'bread_peel', { turn: [Math.PI / 2, 0, 0], also: [blade], scale: 1.1 });

  return {
    pose: () => ({
      eye: [0, 1.6, Math.max(stand, n * 0.5)],
      look: [0, MOUTH_Y - 0.05, 0],
      fov: 50,
    }),
    input(action: Action, down: boolean) {
      if (!down) return;
      if (action === 'left' || action === 'right') hand.step(action === 'left' ? -1 : 1);
      else if (action === 'a') hand.work();
    },
    update(dt) {
      hand.tick(dt);
      for (let i = 0; i < n; i++) {
        const s = hand.state(i);
        loaves[i]!.visible = s !== 'empty' && s !== 'pulled';
        if (loaves[i]!.visible) tint(loaves[i]!, LOAF[s as LoafState]);
        const f = Math.min(1, hand.age(i) / pub.burnAfterS);
        marks[i]!.position.y = MOUTH_Y - METER_H / 2 + METER_H * f;
        tint(marks[i]!, s === 'baked' ? 0x7ee08f : s === 'dark' || s === 'burnt' ? 0xd0643a : 0xf4ecd8);
      }
      const x = ox(hand.pos);
      blade.position.set(x, MOUTH_Y - 0.16, 0.2);
      shaft.position.set(x, MOUTH_Y - 0.05, 0.85);
      onPeel.visible = hand.last === 'pull' && hand.elapsed - hand.lastAt < (ctx.still ? 1.5 : 0.8);
      onPeel.position.set(x, MOUTH_Y - 0.12, 0.2);
    },
    record: () => ({ acts: hand.acts.map((a) => ({ ...a })) }),
    over: () => hand.outcome !== 'play',
    hud() {
      const o = hand.outcome;
      const st = hand.st;
      const avg = Math.round(peelAverage(pub, st));
      const here = hand.standing;
      const hs = here === null ? null : hand.state(here);
      const recent = hand.elapsed - hand.lastAt < 1.5;
      const line =
        o === 'baked'
          ? `Every loaf out golden: average ${avg}. The batch is good.`
          : o === 'spoiled'
            ? 'A loaf burnt: the batch is lost.'
            : o === 'weak'
              ? `Every loaf out, but the average ${avg} falls short of ${pub.passScore}.`
              : o === 'late'
                ? 'Out of time.'
                : recent && hand.last === 'pull'
                  ? `Pulled: graded ${hand.lastGrade}.`
                  : recent && hand.last === 'raw'
                    ? 'Still pale: wait for the gold.'
                    : here === null || hand.walking
                      ? 'The peel walks...'
                      : st.set < n
                        ? hs === 'empty'
                          ? `A sets a loaf in oven ${here + 1}; then right to the next.`
                          : 'Walk on (left, right) to the empty ovens.'
                        : hs === 'pale'
                          ? `Oven ${here + 1} is baking: pull it at the line in the gold.`
                          : hs === 'baked'
                            ? `Golden: A pulls oven ${here + 1}!`
                            : hs === 'dark'
                              ? `Darkening: pull oven ${here + 1} now!`
                              : 'Walk to a baking oven (left, right).';
      return {
        goal: `Bake ${n} ${n === 1 ? 'loaf' : 'loaves'}: set each, pull each golden · ${st.pulled} of ${n} out · average ${avg}, ${pub.passScore} to pass`,
        line,
        data: {
          outcome: o,
          pos: Number(hand.pos.toFixed(3)),
          standing: here ?? -1,
          walking: hand.walking,
          set: st.set,
          pulled: st.pulled,
          avg,
          here: hs ?? 'walking',
          untilMid: here === null ? 0 : Number(hand.untilMiddle(here).toFixed(3)),
          states: Array.from({ length: n }, (_, i) => hand.state(i)).join(','),
          elapsed: Number(hand.elapsed.toFixed(2)),
        },
      };
    },
    destroy() {
      unhide();
      dispose(g);
    },
  };
}
