// Cracking the safe (DECISIONS A623; the rule is GDD 3.35 `safe`, `@wdi/shared` `rules/minigames/safe.ts`). The player
// kneels at the safe's door, the dial at eye height. Left and right turn the dial a mark (held, it goes on turning; X
// held turns it fast). The wheel in hand is felt through the dial and never drawn: the lever over the dial dips a
// little at a shallow notch and hard where the true gate sits deep, and the HUD says which. Turning back the other way
// is the stop: on the true gate the wheel sets and the next is in hand, anywhere else every wheel drops. The record is
// the dial's movements, kept exactly as the 2.5D widget's `SafeModel` keeps them and replayed by `safeRead`.
import { BoxGeometry, CircleGeometry, CylinderGeometry, Group, Mesh, type MeshBasicMaterial } from 'three';
import { SAFE_MAX_LAPS, safeDist, safeFeel, type SafeAnswer, type SafePublic } from '@wdi/shared/rules';
import type { Action } from './actions';
import type { StationView, ViewCtx } from './registry';
import { PAL, RAMP, hideWorldProp, surface } from './look';
import { wear } from './models';
import { drawn, flat, freeGroup } from './tavern_kit';

export const stand = 0.62;
const DIAL_Y = 0.62;
/** A held direction turns one mark, waits, then one mark every `REPEAT_S` (`FAST_S` with X held). */
const REPEAT_WAIT_S = 0.35;
const REPEAT_S = 0.13;
const FAST_S = 0.05;

const mod = (n: number, m: number): number => ((n % m) + m) % m;
const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** The lock as the hand plays it: the dial's mark, the wheels set and every stop so far (the record). */
export class SafeHand {
  elapsed = 0;
  pos = 0;
  set = 0;
  turned = 0;
  opened = false;
  readonly stops: { t: number; turn: number }[] = [];
  private lastStop = 0;

  constructor(readonly pub: SafePublic) {}

  get state(): 'play' | 'open' | 'shut' {
    if (this.opened) return 'open';
    const spent = this.stops.length >= this.pub.maxAttempts || this.elapsed >= this.pub.timeLimitS;
    return spent ? 'shut' : 'play';
  }

  get feel(): 0 | 1 | 2 {
    return this.opened ? 0 : safeFeel(this.pub, this.set, this.pos);
  }

  /** One mark, clockwise for 1; turning back from a movement is its stop. */
  turn(way: 1 | -1): 'turn' | 'bind' | 'set' | 'drop' | 'open' | 'done' {
    if (this.state !== 'play') return 'done';
    const p = this.pub;
    if (this.turned === 0 || Math.sign(this.turned) === way) {
      if (Math.abs(this.turned) >= p.numbers * SAFE_MAX_LAPS) return 'bind';
      this.pos = mod(this.pos + way, p.numbers);
      this.turned += way;
      return 'turn';
    }
    const t = ms(this.elapsed);
    if (t - this.lastStop < p.minTurnS) return 'bind';
    this.stops.push({ t, turn: this.turned });
    this.lastStop = t;
    this.turned = 0;
    const hit = safeDist(this.pos, p.gates[this.set]!, p.numbers) <= p.toleranceTicks;
    this.set = hit ? this.set + 1 : 0;
    if (this.set >= p.wheels) {
      this.opened = true;
      return 'open';
    }
    // The mark that turned back is the first of the next movement, unless the record is full.
    if (this.state === 'play') {
      this.pos = mod(this.pos + way, p.numbers);
      this.turned = way;
    }
    return hit ? 'set' : 'drop';
  }

  tick(dt: number): void {
    if (this.state === 'play') this.elapsed += dt;
  }

  answer(): SafeAnswer {
    return { stops: this.stops.map((s) => ({ ...s })) };
  }
}

function dialFace(numbers: number): MeshBasicMaterial {
  return drawn(256, 256, (g) => {
    g.fillStyle = PAL.ink;
    g.beginPath();
    g.arc(128, 128, 127, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = RAMP.bone[2]!;
    g.fillStyle = RAMP.bone[2]!;
    g.font = 'bold 18px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let m = 0; m < numbers; m++) {
      // Mark m stands m steps anticlockwise from the top, so turning clockwise brings higher marks up. The cylinder's
      // cap shows the canvas a quarter turn clockwise, so the canvas's left is the dial's top.
      const a = -Math.PI - (m / numbers) * Math.PI * 2;
      const long = m % 5 === 0;
      g.lineWidth = long ? 3 : 1.5;
      g.beginPath();
      g.moveTo(128 + Math.cos(a) * 122, 128 + Math.sin(a) * 122);
      g.lineTo(128 + Math.cos(a) * (long ? 104 : 112), 128 + Math.sin(a) * (long ? 104 : 112));
      g.stroke();
      if (long) g.fillText(String(m), 128 + Math.cos(a) * 88, 128 + Math.sin(a) * 88);
    }
    g.fillStyle = PAL.slate;
    g.beginPath();
    g.arc(128, 128, 58, 0, Math.PI * 2);
    g.fill();
  });
}

const FEEL = ['Smooth metal.', 'A shallow notch.', 'It sits deep: turn back to set it.'];

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as SafePublic;
  const hand = new SafeHand(pub);
  const g = ctx.group;
  const held = new Set<Action>();
  let wait = 0;
  let jolt = 0;
  let news = '';

  // A strongbox in the lodge's footlocker colours: dark boards, an iron door, brass fittings (look.ts).
  const unhide = hideWorldProp(g, ['footlocker']);
  const body = new Mesh(new BoxGeometry(0.7, 0.9, 0.6), surface('wood', 3, RAMP.wood[1]));
  body.position.set(0, 0.45, -0.3);
  const door = new Mesh(new BoxGeometry(0.56, 0.74, 0.02), surface('iron', 4, RAMP.slate[0]));
  door.position.set(0, 0.46, 0.005);
  const dial = new Mesh(new CylinderGeometry(0.085, 0.09, 0.03, 48), [
    flat(RAMP.brass[0]!),
    dialFace(pub.numbers),
    flat(RAMP.brass[0]!),
  ]);
  dial.rotation.x = Math.PI / 2;
  const dialHolder = new Group();
  dialHolder.position.set(0, DIAL_Y, 0.03);
  dialHolder.add(dial);
  const index = new Mesh(new CircleGeometry(0.008, 3), flat(PAL.mustard));
  index.position.set(0, DIAL_Y + 0.1, 0.017);
  index.rotation.z = -Math.PI / 2;
  const lever = new Mesh(new BoxGeometry(0.09, 0.012, 0.012), flat(PAL.fog));
  const handle = new Mesh(new CylinderGeometry(0.012, 0.012, 0.14, 12), flat(RAMP.brass[1]!));
  handle.position.set(0.19, DIAL_Y - 0.02, 0.04);
  const lamps = Array.from({ length: pub.wheels }, (_, i) => {
    const l = new Mesh(new CircleGeometry(0.012, 16), flat(PAL.slate));
    l.position.set((i - (pub.wheels - 1) / 2) * 0.04, DIAL_Y - 0.14, 0.017);
    g.add(l);
    return l;
  });
  g.add(body, door, dialHolder, index, lever, handle);
  // The 3D strongbox takes the body's place once loaded (models.ts); door, dial and lamps stay drawn to be read.
  void wear(body, 'strongbox_safe');

  const turn = (way: 1 | -1) => {
    const r = hand.turn(way);
    if (r === 'set' || r === 'drop' || r === 'open') {
      jolt = 0.3;
      news = r === 'set' ? 'A wheel sets.' : r === 'drop' ? 'Every wheel drops.' : '';
    }
  };
  const dir = (): 1 | -1 | 0 =>
    held.has('right') && !held.has('left') ? 1 : held.has('left') && !held.has('right') ? -1 : 0;

  return {
    pose: () => ({ eye: [0, DIAL_Y + 0.04, stand], look: [0, DIAL_Y, 0], fov: 40 }),
    input(action, down) {
      if (down) held.add(action);
      else held.delete(action);
      if (down && (action === 'left' || action === 'right')) {
        turn(action === 'right' ? 1 : -1);
        wait = REPEAT_WAIT_S;
      }
    },
    update(dt) {
      hand.tick(dt);
      const way = dir();
      if (way !== 0 && hand.state === 'play') {
        wait -= dt;
        while (wait <= 0 && hand.state === 'play') {
          turn(way);
          wait += held.has('x') ? FAST_S : REPEAT_S;
        }
      }
      jolt = Math.max(0, jolt - dt);
      dial.rotation.y = -(hand.pos / pub.numbers) * Math.PI * 2; // clockwise as the player sees it
      const feel = hand.feel;
      lever.position.set(0, DIAL_Y + 0.13 - feel * 0.012, 0.03);
      lever.rotation.z = ctx.still ? 0 : -feel * 0.12 + (jolt > 0 ? Math.sin(jolt * 60) * 0.05 : 0);
      (lever.material as MeshBasicMaterial).color.set([PAL.fog, PAL.mustard, PAL.teal][feel]!);
      lamps.forEach((l, i) =>
        (l.material as MeshBasicMaterial).color.set(i < hand.set || hand.opened ? PAL.teal : PAL.slate),
      );
      door.position.x = hand.opened ? 0.02 : 0;
      door.rotation.y = hand.opened ? -0.25 : 0;
    },
    record: () => hand.answer(),
    over: () => hand.state !== 'play',
    hud() {
      const s = hand.state;
      const left = Math.max(0, Math.ceil(pub.timeLimitS - hand.elapsed));
      return {
        goal: `Set ${pub.wheels} wheels and open the door · ${hand.set} of ${pub.wheels} set · ${s === 'play' ? `${left} s left` : s === 'open' ? 'the door gives' : 'it stays shut'}`,
        line:
          s !== 'play'
            ? s === 'open'
              ? 'The door gives.'
              : 'It stays shut.'
            : `On ${hand.pos}. ${FEEL[hand.feel]} ${news} · left or right turns (X fast); turning back is the stop`,
        data: {
          state: s,
          pos: hand.pos,
          feel: hand.feel,
          set: hand.set,
          way: Math.sign(hand.turned),
          stops: hand.stops.length,
          elapsed: Number(hand.elapsed.toFixed(2)),
        },
      };
    },
    destroy() {
      unhide();
      freeGroup(g);
    },
  };
}
