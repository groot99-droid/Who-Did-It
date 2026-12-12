// The lock pick in the walk (DECISIONS A624; the rule is GDD 3.29, `@wdi/shared` `lockpickOutcome`). The model is the
// 2.5D screen's `LockpickModel` (`apps/client/src/view/minigames/lockpick.ts`), ported: left and right choose a pin, up
// and down lift it, and A held puts tension on the pick; letting A go records an attempt `{t, pin, lift, tension}`. A
// pin lifted into its band sets on the release; tension at the snap line snaps the pick. The set points are never
// drawn: a pin in its band under light tension clicks (a jolt, and the pin's cap turns warm). The record is the trace.
// The row dresses it: a locked door (`pickLock`) or a locked chest (`pickContainer`).
import type { Group, Mesh, MeshBasicMaterial } from 'three';
import type { LockAttempt, LockpickPublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import { nearest } from './look';
import { wear } from './models';
import { box, dispose } from './parts';
import type { StationView, ViewCtx } from './registry';

export const stand = 0.75;

/** Tension rises while the pick is pressed and falls back when it is let go, per second (the 2.5D screen's). */
const TENSION_UP = 0.6;
const TENSION_DOWN = 1.2;
/** Under this much tension the pins do not feel the pick. */
const FEEL_FROM = 0.15;
/** A tap of up or down moves the pin this far; held, it moves at `LIFT_RATE` a second. */
const LIFT_STEP = 0.02;
const LIFT_RATE = 0.3;

export type LockResult = 'wait' | 'miss' | 'set' | 'snap';

/** The 2.5D `LockpickModel`: the lifts, the trace, the pins set, the tension and the clock. */
export class LockHand {
  readonly lifts: number[];
  readonly trace: LockAttempt[] = [];
  readonly set = new Set<number>();
  selected = 0;
  tension = 0;
  pressed = false;
  snapped = false;
  elapsed = 0;
  last: LockResult | null = null;
  private lastT = -Infinity;
  private inBand = new Set<number>();

  constructor(readonly pub: LockpickPublic) {
    this.lifts = Array.from({ length: pub.pins }, () => 0);
  }

  get done(): boolean {
    return this.snapped || this.set.size === this.pub.pins || this.trace.length >= this.pub.maxAttempts;
  }
  /** Whether a release now would count (attempts keep `minAttemptS` apart). */
  get ready(): boolean {
    return this.elapsed - this.lastT >= this.pub.minAttemptS;
  }
  select(pin: number): void {
    this.selected = Math.min(this.pub.pins - 1, Math.max(0, pin));
  }
  lift(by: number): void {
    const pin = this.selected;
    if (this.done || this.set.has(pin)) return;
    this.lifts[pin] = Math.min(1, Math.max(0, this.lifts[pin]! + by));
  }
  press(): void {
    if (!this.done) this.pressed = true;
  }
  /** Lets the pick go: records the attempt with the tension reached. */
  release(): LockResult {
    this.pressed = false;
    const tension = this.tension;
    this.tension = 0;
    if (this.done || !this.ready) return (this.last = 'wait');
    const pin = this.selected;
    const lift = this.lifts[pin]!;
    this.lastT = this.elapsed;
    this.trace.push({
      t: Math.round(this.elapsed * 1000) / 1000,
      pin,
      lift: Math.round(lift * 1000) / 1000,
      tension: Math.round(tension * 1000) / 1000,
    });
    if (tension >= this.pub.snapAt) {
      this.snapped = true;
      return (this.last = 'snap');
    }
    if (Math.abs(lift - this.pub.setPoints[pin]!) <= this.pub.band) {
      this.set.add(pin);
      return (this.last = 'set');
    }
    return (this.last = 'miss');
  }
  private inBandNow(): boolean {
    return Math.abs(this.lifts[this.selected]! - this.pub.setPoints[this.selected]!) <= this.pub.band;
  }
  /** What the hand feels: the selected pin in its band under light tension. */
  get feels(): boolean {
    return this.pressed && this.tension >= FEEL_FROM && this.tension < this.pub.snapAt && this.inBandNow();
  }
  /** Advances the clock and the tension; true on the tick a pin first clicks. */
  tick(dt: number): boolean {
    if (this.done) return false;
    this.elapsed += dt;
    this.tension = this.pressed
      ? Math.min(1, this.tension + TENSION_UP * dt)
      : Math.max(0, this.tension - TENSION_DOWN * dt);
    if (this.pressed && this.tension >= this.pub.snapAt) this.release();
    const key = this.selected;
    if (this.feels && !this.inBand.has(key)) {
      this.inBand.add(key);
      return true;
    }
    if (!this.inBandNow()) this.inBand.delete(key);
    return false;
  }
}

/** A short click through Web Audio where there is one; failures are silent (the jolt carries the news). */
function click(): void {
  try {
    const Ctx = typeof window !== 'undefined' ? window.AudioContext : undefined;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 1400;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.06);
    osc.onended = () => void ctx.close();
  } catch {
    // No sound is fine.
  }
}

interface Dress {
  goal: string;
  /** The door or the chest, built round the lock at (0, y, 0). */
  y: number;
  /** How much further back and higher the camera stands than the door's view, to show the whole thing. */
  back: number;
  build(g: Group): void;
}
const DRESS: Record<string, Dress> = {
  pickContainer: {
    goal: 'Pick the chest',
    y: 0.32,
    back: 0.35,
    build(g) {
      const chest = box(0.9, 0.5, 0.5, 0x5b3d26);
      chest.position.set(0, 0.25, -0.27);
      const lid = box(0.92, 0.12, 0.52, 0x4a3020);
      lid.position.set(0, 0.56, -0.27);
      const bands = [-0.3, 0.3].map((x) => {
        const b = box(0.05, 0.64, 0.53, 0x2b2c30);
        b.position.set(x, 0.32, -0.27);
        return b;
      });
      g.add(chest, lid, ...bands);
      void wear(chest, 'oak_chest', { also: [lid, ...bands], sit: 'base' }); // the 3D chest (models.ts)
    },
  },
};
const DOOR: Dress = {
  goal: 'Pick the lock',
  y: 1.0,
  back: 0,
  build(g) {
    const door = box(0.95, 2.05, 0.07, 0x4a3324);
    door.position.set(0, 1.025, -0.06);
    for (const y of [0.45, 1.6]) {
      const strap = box(0.9, 0.06, 0.02, 0x2b2c30);
      strap.position.set(0, y, -0.015);
      g.add(strap);
    }
    const frame = box(1.15, 2.2, 0.05, 0x2f241b);
    frame.position.set(0, 1.1, -0.1);
    g.add(frame, door);
  },
};

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as LockpickPublic;
  const d = DRESS[ctx.dress ?? ''] ?? DOOR;
  const hand = new LockHand(pub);
  const g: Group = ctx.group;
  d.build(g);
  const y = d.y;
  // The lock's plate and keyhole, and over it a cut-away of the pins in their columns.
  const plate = box(0.34, 0.3, 0.02, 0x8a7448);
  plate.position.set(0, y, 0);
  const hole = box(0.025, 0.06, 0.01, 0x0c0a08, true);
  hole.position.set(0, y - 0.08, 0.012);
  g.add(plate, hole);
  const W = 0.26 / pub.pins;
  const COL_H = 0.16;
  const base = y - 0.05;
  const cols: Mesh[] = [];
  const caps: Mesh[] = [];
  for (let i = 0; i < pub.pins; i++) {
    const x = -0.13 + W * (i + 0.5);
    const col = box(W * 0.7, COL_H, 0.004, 0x2a2620, true);
    col.position.set(x, base + COL_H / 2, 0.012);
    const cap = box(W * 0.55, 0.025, 0.006, 0xd9d4c4, true);
    g.add(col, cap);
    cols.push(col);
    caps.push(cap);
  }
  // The tension gauge under the plate: a dark track, the fill, and the snap line.
  const TW = 0.3;
  const track = box(TW, 0.02, 0.004, 0x12141c, true);
  track.position.set(0, y - 0.13, 0.012);
  const fill = box(1, 0.02, 0.006, 0x5fb36a, true);
  const snap = box(0.006, 0.035, 0.008, 0xe0563c, true);
  snap.position.set(-TW / 2 + TW * pub.snapAt, y - 0.13, 0.014);
  // The pick in the keyhole: it tilts with the tension.
  const pick = box(0.16, 0.008, 0.008, 0xc0c4ca);
  g.add(track, fill, snap, pick);
  void wear(pick, 'lock_picks', { turn: [0, 0, Math.PI / 2] }); // the 3D picks ride the drawn one (models.ts)
  const held = { up: false, down: false };
  let jolt = 0;

  const place = () => {
    for (let i = 0; i < pub.pins; i++) {
      const sel = i === hand.selected;
      const shake = sel && jolt > 0 && !ctx.still ? Math.sin(hand.elapsed * 90) * 0.003 : 0;
      caps[i]!.position.set(
        cols[i]!.position.x + shake,
        base + 0.0125 + hand.lifts[i]! * (COL_H - 0.025),
        0.016,
      );
      const cap = caps[i]!.material as MeshBasicMaterial;
      cap.color.set(
        nearest(hand.set.has(i) ? 0x5fb36a : sel && hand.feels ? 0xffb457 : sel ? 0xf2efe6 : 0x9a958a),
      );
      (cols[i]!.material as MeshBasicMaterial).color.set(nearest(sel ? 0x4a4438 : 0x2a2620));
    }
    const k = Math.max(0.001, hand.tension);
    fill.scale.set(TW * k, 1, 1);
    fill.position.set(-TW / 2 + (TW * k) / 2, y - 0.13, 0.014);
    (fill.material as MeshBasicMaterial).color.set(
      nearest(hand.tension >= pub.snapAt * 0.8 ? 0xd8a23a : 0x5fb36a),
    );
    pick.position.set(0.08, y - 0.08, 0.02);
    pick.rotation.z = hand.snapped ? -0.6 : hand.tension * 0.25;
    pick.scale.set(hand.snapped ? 0.5 : 1, 1, 1);
  };
  place();

  return {
    pose: () => ({ eye: [0, y + 0.2 + d.back, stand + d.back], look: [0, y - 0.02, 0], fov: 42 }),
    input(a: Action, down: boolean) {
      if (a === 'left' || a === 'right') {
        if (down) hand.select(hand.selected + (a === 'right' ? 1 : -1));
      } else if (a === 'up' || a === 'down') {
        held[a] = down;
        if (down) hand.lift(a === 'up' ? LIFT_STEP : -LIFT_STEP);
      } else if (a === 'a') {
        if (down) hand.press();
        else if (hand.pressed) hand.release();
      }
    },
    update(dt: number) {
      if (held.up !== held.down) hand.lift((held.up ? 1 : -1) * LIFT_RATE * dt);
      if (hand.tick(dt)) {
        jolt = 0.2;
        click();
      }
      jolt = Math.max(0, jolt - dt);
      place();
    },
    record: () => ({ trace: hand.trace.map((t) => ({ ...t })) }),
    over: () => hand.done,
    hud() {
      const line = hand.snapped
        ? 'Snap: too much tension broke the pick.'
        : hand.set.size === pub.pins
          ? 'Every pin is set: the lock turns.'
          : hand.feels
            ? 'Click: this pin is at its set point. Let go of A to set it.'
            : hand.last === 'set'
              ? 'Set. Left and right choose the next pin.'
              : hand.last === 'miss'
                ? 'Nothing: lift it to another height and try again.'
                : 'Lift a pin with up and down; hold A for tension and feel for the click, then let go.';
      return {
        goal: `${d.goal} · ${hand.set.size} of ${pub.pins} pins set`,
        line,
        keys: 'Left and right choose a pin, up and down lift it, hold A (Space) for tension',
        data: {
          pins: pub.pins,
          set: hand.set.size,
          selected: hand.selected,
          lift: Number(hand.lifts[hand.selected]!.toFixed(4)),
          setPoint: pub.setPoints[hand.selected]!,
          band: pub.band,
          pinSet: hand.set.has(hand.selected),
          tension: Number(hand.tension.toFixed(4)),
          snapAt: pub.snapAt,
          pressed: hand.pressed,
          ready: hand.ready,
          feels: hand.feels,
          attempts: hand.trace.length,
          snapped: hand.snapped,
          last: hand.last ?? '',
        },
      };
    },
    destroy: () => dispose(g),
  };
}
