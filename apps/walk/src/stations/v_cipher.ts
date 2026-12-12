// The wire at the telegraph desk (DECISIONS A623; the rule is GDD 3.35 `cipher`, `@wdi/shared`
// `rules/minigames/cipher.ts`). The player sits at the desk: on the board, the word as it came over the line and, under
// each letter, the glass that shows what it reads with the wheels as they stand; a pencilled letter is one already
// known. Below the board the brass wheels, one per colour, each turning only its own letters. Left and right pick a
// wheel, up and down turn it (held, it runs on), A works the key and sends the word in clear: one guess of the lamps,
// and a wrong send leaves the letters that came through right lit and their wheel set. The record is every send with
// the wheels as they stood, as the 2.5D widget's model keeps it; `checkStation` replays it.
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group as Holder,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SphereGeometry,
  type Group,
  type Material,
} from 'three';
import {
  CIPHER_LETTERS as LETTERS,
  MAX_LIST,
  cipherDecode,
  cipherLetter as letter,
  cipherWheelOf,
  type CipherPublic,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import type { StationView, ViewCtx } from './registry';
import { PAL, RAMP, nearest, surface } from './look';
import { place, wear } from './models';

export const stand = 0.7;
const DESK_Y = 0.78;
/** A held turn waits this long, then runs on a place every `REPEAT_S`. */
const HOLD_S = 0.35;
const REPEAT_S = 0.09;
const KEY_S = 0.2;
// The wheels and the set mark in the game palette (look.ts, A632), as the 2.5D widget colours them.
const hex = (s: string): number => parseInt(s.slice(1), 16);
const WHEEL_COLORS = [PAL.mustard, PAL.fog, PAL.magenta, RAMP.brass[1]!, RAMP.bone[3]!].map(hex);
const SET_COLOR = hex(PAL.teal);
const css = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
const mod = (n: number): number => ((n % LETTERS) + LETTERS) % LETTERS;

export type SendResult = 'wait' | 'right' | 'wrong';

/** The wire as played: the wheels, the sends and the wheels a send has proved, as the 2.5D model keeps them. */
export class CipherHand {
  readonly wheels: number[];
  readonly sends: { t: number; key: number[] }[] = [];
  readonly set = new Set<number>();
  selected = 0;
  solved = false;
  elapsed = 0;

  constructor(readonly pub: CipherPublic) {
    this.wheels = Array.from({ length: pub.wheels }, () => 0);
  }

  get guessesLeft(): number {
    return Math.max(0, this.pub.maxGuesses - this.sends.length);
  }

  get done(): boolean {
    return this.solved || this.guessesLeft === 0 || this.elapsed >= this.pub.timeLimitS;
  }

  read(): number[] {
    return cipherDecode(this.pub.cipher, this.wheels);
  }

  select(by: number): void {
    this.selected = Math.min(this.pub.wheels - 1, Math.max(0, this.selected + by));
  }

  /** Turns the picked wheel; a set wheel and a finished board do not turn. */
  turn(by: number): boolean {
    const w = this.selected;
    if (this.done || this.set.has(w)) return false;
    this.wheels[w] = mod(this.wheels[w]! + by);
    return true;
  }

  /** The key. The same wheels twice in a row say nothing new and are not a guess. */
  send(): SendResult {
    if (this.done || this.sends.length >= MAX_LIST) return 'wait';
    const last = this.sends[this.sends.length - 1];
    if (last?.key.every((k, i) => k === this.wheels[i])) return 'wait';
    this.sends.push({ t: Math.round(this.elapsed * 1000) / 1000, key: [...this.wheels] });
    const read = this.read();
    for (let w = 0; w < this.pub.wheels; w++)
      if (
        this.pub.cipher.every(
          (_, i) => cipherWheelOf(i, this.pub.wheels) !== w || read[i] === this.pub.clear[i],
        )
      )
        this.set.add(w);
    this.solved = this.set.size === this.pub.wheels;
    return this.solved ? 'right' : 'wrong';
  }

  tick(dt: number): void {
    if (!this.done) this.elapsed = Math.min(this.pub.timeLimitS, this.elapsed + dt);
  }
}

/** The board's face: the wire, the glasses and the pencil, redrawn when anything on it changes. */
function boardFace(hand: CipherHand): { mat: MeshBasicMaterial; draw(): void } {
  if (typeof document === 'undefined')
    return { mat: new MeshBasicMaterial({ toneMapped: false, color: nearest(0xd9cfb8) }), draw() {} };
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  const { pub } = hand;
  const n = pub.cipher.length;
  const cell = 150;
  const x0 = (1024 - n * cell) / 2;
  const draw = () => {
    g.fillStyle = RAMP.plaster[3]!;
    g.fillRect(0, 0, 1024, 512);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = RAMP.wood[2]!;
    g.font = 'bold 30px serif';
    g.fillText('AS IT CAME OVER THE WIRE', 512, 36);
    g.fillText('WHAT IT READS', 512, 222);
    const read = hand.read();
    for (let i = 0; i < n; i++) {
      const cx = x0 + cell * i + cell / 2;
      const w = cipherWheelOf(i, pub.wheels);
      const known = hand.set.has(w);
      // The tape: the cipher letter.
      g.fillStyle = RAMP.bone[3]!;
      g.fillRect(cx - 55, 62, 110, 110);
      g.fillStyle = PAL.ink;
      g.font = 'bold 84px monospace';
      g.fillText(letter(pub.cipher[i]!), cx, 120);
      // The glass: what it reads, in its wheel's colour (teal once its wheel is set); the picked wheel's are framed.
      g.fillStyle = PAL.ink;
      g.fillRect(cx - 58, 248, 116, 116);
      if (w === hand.selected && !hand.done) {
        g.strokeStyle = RAMP.bone[3]!;
        g.lineWidth = 8;
        g.strokeRect(cx - 62, 244, 124, 124);
      }
      g.fillStyle = css(known ? SET_COLOR : WHEEL_COLORS[w % WHEEL_COLORS.length]!);
      g.fillText(letter(read[i]!), cx, 308);
      // The pencil: a known letter, under its glass.
      if (pub.cribs.includes(i)) {
        g.fillStyle = RAMP.stone[2]!;
        g.font = 'italic 54px serif';
        g.fillText(letter(pub.clear[i]!), cx, 410);
      }
      g.fillStyle = RAMP.bone[0]!;
      g.font = '26px sans-serif';
      g.fillText(`wheel ${w + 1}`, cx, 470);
    }
    tex.needsUpdate = true;
  };
  draw();
  return { mat: new MeshBasicMaterial({ toneMapped: false, map: tex }), draw };
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as CipherPublic;
  const hand = new CipherHand(pub);
  const g: Group = ctx.group;

  const desk = new Mesh(new BoxGeometry(1.4, 0.06, 0.8), surface('wood', 51));
  desk.position.set(0, DESK_Y - 0.03, 0.1);
  const legs = [-0.62, 0.62].map((x) => {
    const m = new Mesh(
      new BoxGeometry(0.08, DESK_Y - 0.06, 0.7),
      new MeshBasicMaterial({ toneMapped: false, color: nearest(0x3b2a1c) }),
    );
    m.position.set(x, (DESK_Y - 0.06) / 2, 0.1);
    return m;
  });
  // The board stands at the back of the desk, leaned toward the player.
  const face = boardFace(hand);
  const board = new Mesh(new PlaneGeometry(0.96, 0.48), face.mat);
  board.position.set(0, DESK_Y + 0.27, -0.18);
  board.rotation.x = -0.25;
  // The wheels: brass drums in a row on the desk, a notch on each to show it turn.
  const wheels = Array.from({ length: pub.wheels }, (_, w) => {
    const drum = new Mesh(
      new CylinderGeometry(0.045, 0.045, 0.08, 20),
      new MeshBasicMaterial({ toneMapped: false, color: WHEEL_COLORS[w % WHEEL_COLORS.length]! }),
    );
    drum.rotation.z = Math.PI / 2;
    const notch = new Mesh(
      new BoxGeometry(0.03, 0.084, 0.012),
      new MeshBasicMaterial({ toneMapped: false, color: nearest(0x1b1a1f) }),
    );
    notch.position.z = 0.045;
    const holder = new Holder();
    holder.add(drum, notch);
    holder.position.set((w - (pub.wheels - 1) / 2) * 0.13 - 0.12, DESK_Y + 0.05, 0.12);
    return holder;
  });
  // The key on the right and the lamps: one per guess left.
  const key = new Mesh(
    new BoxGeometry(0.06, 0.02, 0.16),
    new MeshBasicMaterial({ toneMapped: false, color: nearest(0x2a2a2e) }),
  );
  key.position.set(0.42, DESK_Y + 0.05, 0.14);
  const knob = new Mesh(
    new SphereGeometry(0.022, 12, 8),
    new MeshBasicMaterial({ toneMapped: false, color: nearest(0x1b1a1f) }),
  );
  knob.position.set(0, 0.02, 0.07);
  key.add(knob);
  const lamps = Array.from({ length: pub.maxGuesses }, (_, i) => {
    const m = new Mesh(
      new SphereGeometry(0.018, 12, 8),
      new MeshBasicMaterial({ toneMapped: false, color: nearest(0xf0c75e) }),
    );
    m.position.set(0.32 + (i % 3) * 0.06, DESK_Y + 0.03, -0.02 + Math.floor(i / 3) * 0.06);
    return m;
  });
  g.add(desk, ...legs, board, ...wheels, key, ...lamps);
  // The 3D key rides the drawn one; a sounder stands by (models.ts, once loaded). The drums keep their colours.
  void wear(key, 'telegraph_key', { turn: [0, Math.PI / 2, 0] });
  void place(g, 'telegraph_sounder', [-0.55, DESK_Y + 0.03, -0.18], 0.16);

  let held: { by: number; t: number } | null = null;
  let keyT = KEY_S;
  let last: SendResult | 'none' = 'none';
  const show = () => {
    face.draw();
    wheels.forEach((h, w) => {
      h.rotation.x = (hand.wheels[w]! / LETTERS) * Math.PI * 2;
      h.position.y = DESK_Y + 0.05 + (w === hand.selected && !hand.done ? 0.02 : 0);
      const drum = h.children[0] as Mesh;
      (drum.material as MeshBasicMaterial).color.set(
        nearest(hand.set.has(w) ? SET_COLOR : WHEEL_COLORS[w % WHEEL_COLORS.length]!),
      );
    });
    lamps.forEach((m, i) =>
      (m.material as MeshBasicMaterial).color.set(nearest(i < hand.guessesLeft ? 0xf0c75e : 0x3a3a40)),
    );
  };
  show();
  const turns: Partial<Record<Action, number>> = { up: 1, down: -1 };

  return {
    pose: () => ({ eye: [0, 1.32, stand], look: [0, DESK_Y + 0.26, -0.1], fov: 52 }),
    input(action, down) {
      const by = turns[action];
      if (by !== undefined) {
        if (down) {
          hand.turn(by);
          held = { by, t: 0 };
        } else if (held?.by === by) held = null;
      } else if (!down) return;
      else if (action === 'left' || action === 'right') hand.select(action === 'left' ? -1 : 1);
      else if (action === 'a') {
        const r = hand.send();
        if (r !== 'wait') {
          last = r;
          keyT = 0;
        }
      }
      show();
    },
    update(dt) {
      hand.tick(dt);
      keyT += dt;
      key.rotation.x = keyT < KEY_S ? 0.25 : 0;
      if (held) {
        const before = held.t;
        held.t += dt;
        // Each repeat period crossed past the hold runs the wheel one place.
        const runs = (t: number) => (t < HOLD_S ? 0 : Math.floor((t - HOLD_S) / REPEAT_S) + 1);
        const n = runs(held.t) - runs(before);
        for (let i = 0; i < n; i++) hand.turn(held.by);
        if (n > 0) show();
      }
    },
    record: () => ({ sends: hand.sends.map((s) => ({ t: s.t, key: [...s.key] })) }),
    over: () => hand.done,
    hud() {
      const right = hand
        .read()
        .filter((l, i) => l === pub.clear[i] && hand.set.has(cipherWheelOf(i, pub.wheels)));
      const line = hand.solved
        ? 'Sent in clear. The wire is read.'
        : hand.done
          ? hand.guessesLeft === 0
            ? 'No guesses left. The line closes.'
            : 'The line has closed.'
          : last === 'wrong'
            ? `Wrong: ${right.length} of ${pub.cipher.length} came through. ${hand.guessesLeft} guesses left.`
            : 'Left and right pick a wheel, up and down turn it, A sends.';
      return {
        goal: `Send the word in clear · ${hand.guessesLeft} of ${pub.maxGuesses} guesses · ${Math.max(0, Math.ceil(pub.timeLimitS - hand.elapsed))} s`,
        line,
        data: {
          wheels: pub.wheels,
          selected: hand.selected,
          positions: hand.wheels.join(','),
          reads: hand.read().map(letter).join(''),
          set: hand.set.size,
          sends: hand.sends.length,
          guessesLeft: hand.guessesLeft,
          solved: hand.solved,
          done: hand.done,
        },
      };
    },
    destroy() {
      g.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as Material & { map?: { dispose(): void } | null };
        mat.map?.dispose();
        mat.dispose();
      });
    },
  };
}
