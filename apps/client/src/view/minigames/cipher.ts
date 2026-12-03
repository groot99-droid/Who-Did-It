// The `cipher` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `cipher.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// The wire (autumn 1931: a telegraph, no computers). The tape across the top is the word as it came over the line;
// under each of its letters a glass shows what that letter reads with the wheels as they stand. Every letter is
// wired to one wheel, and each wheel turns its own letters only. A pencilled note under a glass is a letter the
// operator already knows: turn that wheel until the glass agrees, read what the word is becoming, and turn the other
// wheels until it is a word. The key sends it: a send is one guess (the lamps), and a wrong send leaves the letters
// that came through right lit and their wheel set. The record is every send with the wheels as they stood.
import {
  CIPHER_LETTERS as LETTERS,
  cipherDecode,
  cipherLetter as letter,
  cipherWheelOf,
  type CipherAnswer,
  type CipherPublic,
} from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import { ART_H, ART_W, COLORS, createStage, inside, loop, type Rect } from './draw';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';

const mod = (n: number): number => ((n % LETTERS) + LETTERS) % LETTERS;

export type SendResult = 'wait' | 'right' | 'wrong';

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays. A send
 * notes the time and the wheels; the model repeats the server's reading so the board knows when it is over.
 */
export class CipherModel {
  /** Where each wheel stands, 0 to 25: a letter reads its cipher letter less its wheel. */
  readonly wheels: number[];
  readonly sends: Array<{ t: number; key: number[] }> = [];
  /** Wheels a send has proved right: they are set and turn no more. */
  readonly set = new Set<number>();
  selected = 0;
  solved = false;
  /** Seconds since the board opened. */
  elapsed = 0;

  constructor(readonly pub: CipherPublic) {
    this.wheels = Array.from({ length: pub.wheels }, () => 0);
  }

  get guessesLeft(): number {
    return Math.max(0, this.pub.maxGuesses - this.sends.length);
  }

  get timeLeft(): number {
    return Math.max(0, this.pub.timeLimitS - this.elapsed);
  }

  /** Over: sent in clear, out of guesses, or the line has closed. */
  get done(): boolean {
    return this.solved || this.guessesLeft === 0 || this.timeLeft === 0;
  }

  wheelOf(i: number): number {
    return cipherWheelOf(i, this.pub.wheels);
  }

  /** What the word reads now. */
  read(): number[] {
    return cipherDecode(this.pub.cipher, this.wheels);
  }

  /** Whether letter `i` reads its clear letter now. The widget shows it only for a crib or after a send. */
  reads(i: number): boolean {
    return this.read()[i] === this.pub.clear[i];
  }

  select(wheel: number): void {
    this.selected = Math.min(this.pub.wheels - 1, Math.max(0, wheel));
  }

  /** Turns a wheel to a place; a set wheel and a finished board do not turn. */
  turnTo(wheel: number, to: number): void {
    if (this.done || this.set.has(wheel) || wheel < 0 || wheel >= this.pub.wheels) return;
    this.wheels[wheel] = mod(Math.round(to));
  }

  turn(wheel: number, by: number): void {
    this.turnTo(wheel, (this.wheels[wheel] ?? 0) + by);
  }

  /** The key: sends the word as it reads. The same wheels twice in a row say nothing new and are not a guess. */
  send(): SendResult {
    if (this.done) return 'wait';
    const last = this.sends[this.sends.length - 1];
    if (last?.key.every((k, i) => k === this.wheels[i])) return 'wait';
    this.sends.push({ t: Math.round(this.elapsed * 1000) / 1000, key: [...this.wheels] });
    for (let w = 0; w < this.pub.wheels; w++)
      if (this.pub.cipher.every((_, i) => this.wheelOf(i) !== w || this.reads(i))) this.set.add(w);
    this.solved = this.set.size === this.pub.wheels;
    return this.solved ? 'right' : 'wrong';
  }

  /** Advances the clock; the line closes at the time limit. */
  tick(dt: number): void {
    if (!this.done) this.elapsed = Math.min(this.pub.timeLimitS, this.elapsed + dt);
  }

  answer(): CipherAnswer {
    return { sends: this.sends.map((s) => ({ t: s.t, key: [...s.key] })) };
  }
}

/** One wheel per colour; a set wheel turns teal. */
const WHEEL_COLORS = [COLORS.lantern, COLORS.moon, COLORS.magenta, COLORS.mustard, COLORS.bone];
/** Art pixels of drag that turn a wheel one place. */
const NOTCH = 6;
/** Seconds between two letters going down the line, and how long the last marks stay before the board reports. */
const STRIKE_S = 0.13;
const HOLD_MS = 1100;

/** A short click when the browser has sound; a phone also buzzes. Failures are ignored. */
function click(hz: number): void {
  try {
    const Ctx = window.AudioContext;
    if (Ctx !== undefined) {
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.06);
      osc.onended = () => void ctx.close();
    }
    navigator.vibrate?.(12);
  } catch {
    // No sound is fine: the marks on the tape carry the same news.
  }
}

export const cipherGame: MiniGameFactory = (host) => {
  const pub = host.pub as CipherPublic;
  const model = new CipherModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.cipher;
  const still = reducedMotion();
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-cipher-hint' },
    fill(C['minigame.cipher.hint'], { station: skin.station, piece: skin.pieces[0] ?? '' }),
  );
  const stage = createStage(host.root);
  stage.canvas.dataset.testid = 'minigame-cipher-board';
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-cipher-act' },
    C['minigame.cipher.act'],
  );
  // The board in letters, for a screen reader and the tests: the tape, what it reads, the wheels, the guesses left.
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-cipher-status', role: 'status' });
  host.root.append(hint, act, status);

  // The pixel face of the game's type, where the page has it.
  let face = 'monospace';
  try {
    const v = getComputedStyle(host.root).getPropertyValue('--wdi-font-pixel-display').trim();
    if (v !== '') face = v;
    void document.fonts?.load(`8px ${face}`);
  } catch {
    // The fallback face draws the same board.
  }

  // The layout, in art pixels.
  const n = pub.cipher.length;
  const gap = 3;
  const cw = Math.min(26, Math.floor((ART_W - 12 - gap * (n - 1)) / n));
  const x0 = Math.round((ART_W - (cw * n + gap * (n - 1))) / 2);
  const cellX = (i: number): number => x0 + i * (cw + gap);
  const glass = (i: number): Rect => ({ x: cellX(i), y: 27, w: cw, h: 20 });
  const dw = 30;
  const dgap = pub.wheels > 3 ? 4 : 14;
  const d0 = Math.round((ART_W - (dw * pub.wheels + dgap * (pub.wheels - 1))) / 2);
  const drum = (w: number): Rect => ({ x: d0 + w * (dw + dgap), y: 66, w: dw, h: 32 });
  /** A wheel's touch target: its drum and the gutter around it. */
  const reach = (w: number): Rect => ({ x: drum(w).x - dgap / 2, y: 60, w: dw + dgap, h: ART_H - 60 });

  /** The last send as the tape shows it: which letters came through, and how far down the word the key has got. */
  let fx: { at: number; right: boolean[]; struck: number } | null = null;
  let clock = 0;

  const text = (s: string, x: number, y: number, px: number, color: string) => {
    const g = stage.ctx;
    g.font = `${px}px ${face}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(s, Math.round(x), Math.round(y) + 1);
  };
  const frame = (r: Rect, color: string, lw = 1) => {
    const g = stage.ctx;
    g.strokeStyle = color;
    g.lineWidth = lw;
    g.strokeRect(r.x + lw / 2, r.y + lw / 2, r.w - lw, r.h - lw);
  };
  const colorOf = (w: number): string =>
    model.set.has(w) ? COLORS.teal : WHEEL_COLORS[w % WHEEL_COLORS.length]!;

  const draw = () => {
    const g = stage.ctx;
    const read = model.read();
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);

    // The lamps: one per guess left. The line: how long it stays open.
    for (let i = 0; i < pub.maxGuesses; i++) {
      const r = { x: 6 + i * 7, y: 2, w: 5, h: 5 };
      if (i < model.guessesLeft) {
        g.fillStyle = COLORS.lantern;
        g.fillRect(r.x, r.y, r.w, r.h);
      } else frame(r, COLORS.fog);
    }
    const lineX = 6 + pub.maxGuesses * 7 + 6;
    const lineW = ART_W - 6 - lineX;
    const left = model.timeLeft / pub.timeLimitS;
    g.fillStyle = COLORS.slate;
    g.fillRect(lineX, 3, lineW, 3);
    g.fillStyle = left < 0.25 ? COLORS.mustard : COLORS.bone;
    g.fillRect(lineX, 3, Math.round(lineW * left), 3);

    // The tape: the word as it came over the wire.
    g.fillStyle = COLORS.bone;
    g.fillRect(x0 - 5, 10, cw * n + gap * (n - 1) + 10, 13);
    g.fillStyle = COLORS.fog;
    for (let x = x0 - 3; x < x0 + cw * n + gap * (n - 1) + 4; x += 6) g.fillRect(x, 11, 2, 1);
    for (let i = 0; i < n; i++) text(letter(pub.cipher[i]!), cellX(i) + cw / 2, 17, 8, COLORS.ink);

    // The wires: every letter to its wheel, in the wheel's colour.
    for (let i = 0; i < n; i++) {
      const w = model.wheelOf(i);
      const cx = Math.round(cellX(i) + cw / 2);
      const dx = Math.round(drum(w).x + dw / 2);
      const bus = 59 + w * 2;
      g.fillStyle = colorOf(w);
      g.fillRect(cx - 1, 23, 2, 4);
      g.fillRect(cx, 47, 1, bus - 47);
      g.fillRect(Math.min(cx, dx), bus, Math.abs(cx - dx) + 1, 1);
      g.fillRect(dx, bus, 1, 66 - bus);
    }

    // The glasses: what each letter reads with the wheels as they stand.
    for (let i = 0; i < n; i++) {
      const r = glass(i);
      const w = model.wheelOf(i);
      const struck = fx !== null && i < fx.struck;
      const proved = model.set.has(w) && (fx === null || struck);
      const missed = struck && fx !== null && !fx.right[i];
      g.fillStyle = proved ? COLORS.teal : COLORS.slate;
      g.fillRect(r.x, r.y, r.w, r.h);
      frame(r, missed ? COLORS.blood : colorOf(w), w === model.selected && !model.done ? 2 : 1);
      text(letter(read[i]!), r.x + r.w / 2, r.y + r.h / 2, 16, proved ? COLORS.ink : COLORS.bone);
    }

    // The pencilled notes: a letter the operator knows. It turns teal when its glass agrees.
    for (const i of pub.cribs) {
      const cx = Math.round(cellX(i) + cw / 2);
      const met = model.reads(i);
      g.fillStyle = met ? COLORS.teal : COLORS.mustard;
      g.fillRect(cx - 6, 48, 12, 10);
      g.fillRect(cx - 1, 46, 2, 2);
      text(letter(pub.clear[i]!), cx, 53, 8, COLORS.ink);
    }

    // The wheels: the place in the window, the next one above and the last one below.
    for (let w = 0; w < pub.wheels; w++) {
      const r = drum(w);
      const at = model.wheels[w]!;
      const isSet = model.set.has(w);
      g.fillStyle = COLORS.slate;
      g.fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle = isSet ? COLORS.teal : COLORS.bone;
      g.fillRect(r.x + 2, r.y + 11, r.w - 4, 11);
      text(String(at), r.x + r.w / 2, r.y + 16, 8, COLORS.ink);
      if (!isSet) {
        text(String(mod(at + 1)), r.x + r.w / 2, r.y + 5, 8, COLORS.fog);
        text(String(mod(at - 1)), r.x + r.w / 2, r.y + 25, 8, COLORS.fog);
      }
      frame(r, colorOf(w), w === model.selected && !model.done ? 2 : 1);
    }
  };

  const tell = () => {
    status.textContent = `${pub.cipher.map(letter).join('')} > ${model.read().map(letter).join('')}  [${model.wheels.join(' ')}]  ${model.guessesLeft}/${pub.maxGuesses}`;
    status.dataset.state = model.solved ? 'clear' : model.done ? 'closed' : 'open';
  };

  /** A wheel moved: the marks of the last send no longer describe the tape. */
  const moved = () => {
    if (fx !== null && fx.struck >= n) fx = null;
    click(900);
    tell();
  };
  const turn = (wheel: number, by: number) => {
    const was = model.wheels[wheel];
    model.select(wheel);
    model.turn(wheel, by);
    if (model.wheels[wheel] !== was) moved();
  };
  const send = () => {
    const r = model.send();
    if (r === 'wait') return;
    const right = pub.cipher.map((_, i) => model.reads(i));
    fx = { at: clock, right, struck: still ? n : 0 };
    click(r === 'right' ? 1500 : 500);
    tell();
  };

  // Touch and mouse: drag a wheel, or tap the number above or below its window; tap a glass to pick its wheel.
  let drag: { id: number; wheel: number; y: number; from: number; moved: boolean } | null = null;
  const wheelAt = (x: number, y: number): number => {
    for (let w = 0; w < pub.wheels; w++) if (inside(reach(w), x, y)) return w;
    return -1;
  };
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = stage.toArt(e);
    const w = wheelAt(p.x, p.y);
    if (w >= 0) {
      model.select(w);
      drag = { id: e.pointerId, wheel: w, y: p.y, from: model.wheels[w]!, moved: false };
      try {
        stage.canvas.setPointerCapture(e.pointerId);
      } catch {
        // A pointer that cannot be captured still drags inside the board.
      }
      return;
    }
    for (let i = 0; i < n; i++) if (inside(glass(i), p.x, p.y)) model.select(model.wheelOf(i));
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    if (drag === null || e.pointerId !== drag.id) return;
    const steps = Math.round((stage.toArt(e).y - drag.y) / NOTCH);
    if (steps !== 0) drag.moved = true;
    const was = model.wheels[drag.wheel];
    model.turnTo(drag.wheel, drag.from + steps);
    if (model.wheels[drag.wheel] !== was) moved();
  });
  const drop = (e: PointerEvent, tap: boolean) => {
    if (drag === null || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!tap || d.moved) return;
    // A tap on the number above the window brings it in; so does a tap on the one below.
    const mid = drum(d.wheel).y + 16;
    if (d.y < mid - 5) turn(d.wheel, 1);
    else if (d.y > mid + 5) turn(d.wheel, -1);
  };
  stage.canvas.addEventListener('pointerup', (e) => drop(e, true));
  stage.canvas.addEventListener('pointercancel', (e) => drop(e, false));
  act.addEventListener('click', send);

  // Keys: left and right pick a wheel, up and down turn it, Enter or Space is the key.
  const keydown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      model.select(model.selected + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      turn(model.selected, e.key === 'ArrowUp' ? 1 : -1);
    } else if ((e.key === 'Enter' || e.key === ' ') && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      if (!e.repeat) send();
    }
  };
  window.addEventListener('keydown', keydown);

  let reported = false;
  let hold = 0;
  // The line's clock is the wall's: a slow frame or a tab put away does not hold the line open.
  let last = performance.now();
  const halt = loop((dt) => {
    clock += dt;
    const now = performance.now();
    model.tick(Math.max(0, now - last) / 1000);
    last = now;
    if (fx !== null && fx.struck < n) {
      const struck = Math.min(n, Math.floor((clock - fx.at) / STRIKE_S) + 1);
      if (struck > fx.struck) click(fx.right[struck - 1] ? 1500 : 500);
      fx.struck = struck;
    }
    draw();
    if (model.done && !reported) {
      reported = true;
      act.disabled = true;
      tell();
      // The last marks stay long enough to be read before the board sends its record.
      hold = window.setTimeout(() => host.onDone(), HOLD_MS);
    }
  });
  tell();
  draw();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.done && !model.solved,
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      stage.destroy();
      hint.remove();
      act.remove();
      status.remove();
    },
  };
};
