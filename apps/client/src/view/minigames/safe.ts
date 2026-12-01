// The `safe` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `safe.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// A dial to turn and a lock to feel. Drag the dial round, or nudge it with the control or the arrow keys. The wheel
// in hand is felt through the dial and never drawn: the lever over the dial dips, the dial clicks and a phone buzzes,
// lightly for a shallow notch and hard where the true gate sits deep. Turning back the other way is the stop: on the
// true gate the wheel sets and the next is in hand, anywhere else every wheel drops. The record is the dial's
// movements, which the server replays (`rules/minigames/safe.ts`, `safeRead`); `SafeModel` repeats that replay.
import type { SafeAnswer, SafePublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop, type Rect } from './draw';

/** No single movement is longer than this many whole turns of the dial (the rule's own bound). */
const MAX_LAPS = 8;
/** A dragged dial turns back only after this many marks the other way, so a shaking finger is no stop. */
const BACK_MARKS = 1.5;
/** A held control turns one mark, waits, then one mark every `REPEAT_MS`. */
const REPEAT_WAIT_MS = 350;
const REPEAT_MS = 130;
/** A finished board holds this long before it reports, so the door is seen. */
const OPEN_HOLD_MS = 700;
const SHUT_HOLD_MS = 1100;

/** What one mark of turning did. `bind`: the dial would not move (too soon after a stop, or wound too far). */
export type SafeTurn = 'turn' | 'bind' | 'set' | 'drop' | 'open' | 'done';
export type SafeState = 'play' | 'open' | 'shut';

const mod = (n: number, m: number): number => ((n % m) + m) % m;
const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** The lock as the widget plays it: built from the server's `public`, it keeps the record `check` replays. */
export class SafeModel {
  /** Seconds since the first tick. */
  elapsed = 0;
  /** The mark under the index. */
  pos = 0;
  /** Wheels set; the wheel in hand is this one. */
  set = 0;
  /** Marks turned since the last stop, clockwise positive. */
  turned = 0;
  opened = false;
  /** Every stop so far: the answer. */
  readonly stops: Array<{ t: number; turn: number }> = [];
  private lastStop = 0;

  constructor(readonly pub: SafePublic) {}

  get state(): SafeState {
    if (this.opened) return 'open';
    const spent = this.stops.length >= this.pub.maxAttempts || this.elapsed >= this.pub.timeLimitS;
    return spent ? 'shut' : 'play';
  }

  get done(): boolean {
    return this.state !== 'play';
  }

  /** The way the dial last turned: 1 clockwise, -1 the other way, 0 before the first mark. */
  get way(): number {
    return Math.sign(this.turned);
  }

  private dist(a: number, b: number): number {
    const d = mod(a - b, this.pub.numbers);
    return Math.min(d, this.pub.numbers - d);
  }

  /** What the hand feels now: 2 the true gate sitting deep, 1 a shallow notch, 0 smooth metal. */
  get feel(): 0 | 1 | 2 {
    const p = this.pub;
    const gate = p.gates[this.set];
    if (this.opened || gate === undefined) return 0;
    const d = this.dist(this.pos, gate);
    if (d <= p.toleranceTicks) return 2;
    if (d <= p.feelTicks) return 1;
    return (p.falseGates[this.set] ?? []).some((f) => this.dist(this.pos, f) <= p.toleranceTicks) ? 1 : 0;
  }

  /** Turns the dial one mark, clockwise for 1. Turning back from a movement is its stop. */
  turn(way: 1 | -1): SafeTurn {
    if (this.done) return 'done';
    const p = this.pub;
    if (this.turned === 0 || Math.sign(this.turned) === way) {
      if (Math.abs(this.turned) >= p.numbers * MAX_LAPS) return 'bind';
      this.pos = mod(this.pos + way, p.numbers);
      this.turned += way;
      return 'turn';
    }
    const t = ms(this.elapsed);
    if (t - this.lastStop < p.minTurnS) return 'bind';
    this.stops.push({ t, turn: this.turned });
    this.lastStop = t;
    this.turned = 0;
    const hit = this.dist(this.pos, p.gates[this.set]!) <= p.toleranceTicks;
    this.set = hit ? this.set + 1 : 0;
    if (this.set >= p.wheels) {
      this.opened = true;
      return 'open';
    }
    // The mark that turned back is the first of the next movement, unless the record is full.
    if (!this.done) {
      this.pos = mod(this.pos + way, p.numbers);
      this.turned = way;
    }
    return hit ? 'set' : 'drop';
  }

  tick(dt: number): void {
    if (!this.done) this.elapsed += dt;
  }

  answer(): SafeAnswer {
    return { stops: this.stops.map((s) => ({ ...s })) };
  }
}

/** A click through the Web Audio API when the browser has one; a phone also buzzes. Failures are ignored. */
function click(hz: number, lastsS: number, buzzMs: number): void {
  try {
    const Ctx = window.AudioContext;
    if (Ctx !== undefined) {
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + lastsS);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + lastsS + 0.01);
      osc.onended = () => void ctx.close().catch(() => undefined);
    }
    navigator.vibrate?.(buzzMs);
  } catch {
    // No sound is fine: the lever on the board carries the same news.
  }
}

const stillOnly = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export const safeGame: MiniGameFactory = (host) => {
  const pub = host.pub as SafePublic;
  const model = new SafeModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.safe;
  const piece = skin.pieces[0] ?? '';
  const still = stillOnly();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-safe-hint' },
    fill(C['minigame.safe.hint'], { station: skin.station, piece }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-safe-act' },
    C['minigame.safe.act'],
  );
  act.style.touchAction = 'none';
  // The mark under the index as text, for a reader that does not see the board.
  const mark = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-safe-mark', role: 'status' });
  host.root.append(hint, act, mark);

  const pixel = getComputedStyle(host.root).getPropertyValue('--wdi-font-pixel-text').trim() || 'sans-serif';
  const door: Rect = { x: 4, y: 2, w: 108, h: 90 };
  const cx = 58;
  const cy = 50;
  const R = 36;
  const step = (Math.PI * 2) / pub.numbers;
  let joltS = 0;
  let dropS = 0;
  let lastFeel = 0;

  const say = () => {
    mark.textContent = String(model.pos);
    mark.dataset.state = model.state;
    mark.dataset.feel = String(model.feel);
    mark.dataset.set = String(model.set);
    mark.dataset.way = String(model.way);
  };

  const drawDial = (g: CanvasRenderingContext2D) => {
    box(g, door, model.opened ? COLORS.teal : COLORS.fog, skin.station);
    const shake = !still && (joltS > 0 || dropS > 0) ? Math.round(Math.sin(model.elapsed * 90) * 1.2) : 0;
    g.save();
    g.translate(cx + shake, cy);
    g.fillStyle = COLORS.ink;
    g.beginPath();
    g.arc(0, 0, R + 2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = COLORS.slate;
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();
    // The marks turn with the dial: mark `pos` is under the index at the top, and a clockwise turn raises it.
    g.font = `8px ${pixel}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let k = 0; k < pub.numbers; k++) {
      const a = -Math.PI / 2 - (k - model.pos) * step;
      const long = k % 5 === 0;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.strokeStyle = long ? COLORS.bone : COLORS.fog;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(c * (R - 1), s * (R - 1));
      g.lineTo(c * (R - (long ? 7 : 4)), s * (R - (long ? 7 : 4)));
      g.stroke();
      if (k % 10 === 0) {
        g.fillStyle = COLORS.bone;
        g.fillText(String(k), c * (R - 14), s * (R - 14));
      }
    }
    // The knob, with a grip line that turns with the marks.
    g.fillStyle = COLORS.fog;
    g.beginPath();
    g.arc(0, 0, 10, 0, Math.PI * 2);
    g.fill();
    g.rotate(model.pos * step);
    g.fillStyle = COLORS.ink;
    g.fillRect(-1, -9, 2, 8);
    g.restore();
    g.textAlign = 'start';
    g.textBaseline = 'alphabetic';
    // The index, and beside it the lever that rides the wheel in hand: it dips where the hand feels a notch.
    g.fillStyle = COLORS.mustard;
    g.fillRect(cx - 1, cy - R - 4, 3, 7);
    const dip = model.feel === 2 ? 5 : model.feel === 1 ? 2 : 0;
    g.fillStyle = COLORS.ink;
    g.fillRect(cx + 5, cy - R - 5, 5, 4 + dip + 1);
    g.fillStyle = COLORS.bone;
    g.fillRect(cx + 6, cy - R - 4, 3, 3 + dip);
  };

  const drawSide = (g: CanvasRenderingContext2D) => {
    // The wheels, top to bottom: set, in hand, to come. A drop flashes them all.
    for (let w = 0; w < pub.wheels; w++) {
      const tone =
        dropS > 0 ? COLORS.magenta : w < model.set ? COLORS.teal : w === model.set ? COLORS.bone : COLORS.fog;
      box(g, { x: 120, y: 4 + w * 14, w: 34, h: 12 }, tone, w === model.set && dropS <= 0 ? piece : '');
    }
    // The mark under the index, large.
    g.fillStyle = COLORS.bone;
    g.font = `16px ${pixel}`;
    g.fillText(String(model.pos), 122, 70, 32);
    // The way the dial is turning: turning back is the stop.
    if (model.way !== 0) {
      const tip = model.way > 0 ? 146 : 126;
      g.fillStyle = COLORS.mustard;
      g.fillRect(Math.min(tip, tip - model.way * 18), 81, 18, 2);
      // The head: three columns, the shortest at the tip.
      for (let i = 0; i < 3; i++) g.fillRect(tip - model.way * i * 2, 81 - i, 2, 2 + i * 2);
    }
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    drawDial(g);
    drawSide(g);
    const left = Math.max(0, 1 - model.elapsed / pub.timeLimitS);
    g.fillStyle = COLORS.ink;
    g.fillRect(4, 94, ART_W - 8, 4);
    g.fillStyle = left < 0.25 ? COLORS.magenta : COLORS.lantern;
    g.fillRect(4, 94, Math.round((ART_W - 8) * left), 4);
    say();
  };

  /** One mark of turning, and what the hand is told of it. */
  const turn = (way: 1 | -1) => {
    const r = model.turn(way);
    if (r === 'done' || r === 'bind') return;
    if (r === 'drop') {
      dropS = 0.5;
      click(160, 0.2, 60);
    } else if (r === 'set' || r === 'open') click(520, 0.25, 50);
    const feel = model.feel;
    if (feel !== lastFeel && feel > 0 && r === 'turn') {
      joltS = feel === 2 ? 0.2 : 0.08;
      click(feel === 2 ? 700 : 1500, feel === 2 ? 0.09 : 0.03, feel === 2 ? 35 : 10);
    }
    lastFeel = feel;
    // The text keeps step with the hand, not with the next frame.
    say();
  };

  // Dragging the dial: the angle the pointer sweeps round the knob, a mark at a time.
  let dragging = false;
  let lastAngle: number | null = null;
  let carry = 0;
  const angleOf = (e: PointerEvent): number | null => {
    const p = stage.toArt(e);
    const dx = p.x - cx;
    const dy = p.y - cy;
    return dx * dx + dy * dy < 36 ? null : Math.atan2(dy, dx);
  };
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragging = true;
    lastAngle = angleOf(e);
    carry = 0;
    stage.canvas.setPointerCapture?.(e.pointerId);
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const a = angleOf(e);
    // Over the knob's middle the angle means nothing: the sweep picks up again on the far side.
    if (a === null || lastAngle === null) {
      lastAngle = a;
      return;
    }
    let d = a - lastAngle;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    lastAngle = a;
    carry += d / step;
    for (;;) {
      const way = carry > 0 ? 1 : -1;
      const need = model.way !== 0 && model.way !== way ? BACK_MARKS : 1;
      if (Math.abs(carry) < need) break;
      carry -= way * need;
      turn(way);
    }
  });
  const drop = () => {
    dragging = false;
    lastAngle = null;
    carry = 0;
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    stage.canvas.addEventListener(type, drop);

  // The control: a mark the way the dial is going (clockwise to begin with), and more while it is held.
  let repeat = 0;
  const nudge = () => turn(model.way < 0 ? -1 : 1);
  const stopRepeat = () => {
    window.clearTimeout(repeat);
    window.clearInterval(repeat);
    repeat = 0;
  };
  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopRepeat();
    nudge();
    repeat = window.setTimeout(() => {
      repeat = window.setInterval(nudge, REPEAT_MS);
    }, REPEAT_WAIT_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const)
    act.addEventListener(type, stopRepeat);
  const keydown = (e: KeyboardEvent) => {
    const arrow =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? -1
          : 0;
    if (arrow !== 0) {
      e.preventDefault();
      turn(arrow);
    } else if (e.key === ' ' || e.key === 'Enter') {
      // Another control of the dialog keeps its own keys.
      const on = e.target instanceof Element ? e.target.closest('button') : null;
      if (on !== null && on !== act) return;
      e.preventDefault();
      nudge();
    }
  };
  window.addEventListener('keydown', keydown);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    model.tick(dt);
    joltS = Math.max(0, joltS - dt);
    dropS = Math.max(0, dropS - dt);
    draw();
    if (model.done && !reported) {
      reported = true;
      stopRepeat();
      act.disabled = true;
      hold = window.setTimeout(() => host.onDone(), model.opened ? OPEN_HOLD_MS : SHUT_HOLD_MS);
    }
  });
  draw();
  return {
    answer: () => model.answer(),
    destroy() {
      window.clearTimeout(hold);
      stopRepeat();
      halt();
      window.removeEventListener('keydown', keydown);
      stage.destroy();
      hint.remove();
      act.remove();
      mark.remove();
    },
  };
};
