// The `darts` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `darts.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// The game: the throwing hand sways over the board. The player steadies it (a drag anywhere on the board moves the
// held aim, as do the arrow keys) and lets a dart go (a tap on the board, the Throw control, Space or Enter). The dart
// lands where the held aim plus the sway stood at that moment. Each dart has a sway of its own and starts from a rest
// place off the bull, so every throw is brought in and timed afresh. The record is each throw's time and held aim,
// which the server replays (`rules/minigames/darts.ts`); this model repeats that replay so the board can show the
// score, and `darts.test.ts` holds the two to the same verdict.
import type { DartsAnswer, DartsPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop } from './draw';

type Sway = DartsPublic['sways'][number];
type Throw = DartsAnswer['throws'][number];

/** A finished board holds this long before it reports, so the last dart is seen to land. */
const END_HOLD_MS = 700;
/** How fast the arrow keys move the held aim, in board radii a second. */
const KEY_SPEED = 0.9;
/** A press that moves less than this (art pixels) and lifts within `TAP_MS` is a throw, not a drag. */
const TAP_SLOP = 2;
const TAP_MS = 300;
/** The dart's flight on the screen and how long a score stays beside it, in seconds. */
const FLIGHT_S = 0.16;
const POP_S = 0.9;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp = (n: number, lim: number): number => Math.max(-lim, Math.min(lim, n));

function wavesAt(waves: Sway['x'], t: number): number {
  let sum = 0;
  for (const w of waves) sum += w.amp * Math.sin(2 * Math.PI * (t / w.periodS + w.phase));
  return sum;
}

/** Where the sway stands at `t`, as the rule reads it (`dartsSwayAt`). */
export const swayAt = (sway: Sway, t: number): { x: number; y: number } => ({
  x: wavesAt(sway.x, t),
  y: wavesAt(sway.y, t),
});

/** What a dart at (`x`, `y`) scores, as the rule reads it (`dartsScoreAt`). */
export function scoreAt(pub: DartsPublic, x: number, y: number): number {
  const r = Math.hypot(x, y);
  if (r <= pub.bullFrac) return pub.bullScore;
  if (r <= pub.ringFrac) return pub.ringScore;
  return r <= 1 ? pub.boardScore : 0;
}

export interface Landed {
  x: number;
  y: number;
  score: number;
  /** The model's clock when it left the hand. */
  t: number;
}

/** The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays. */
export class DartsModel {
  /** Seconds since the first tick. */
  elapsed = 0;
  /** The held aim, in board radii from the bull. */
  aim: { x: number; y: number };
  readonly throws: Throw[] = [];
  readonly landed: Landed[] = [];
  private lastT = 0;

  constructor(readonly pub: DartsPublic) {
    this.aim = { ...(pub.sways[0]?.rest ?? { x: 0, y: 0 }) };
  }

  get total(): number {
    return this.landed.reduce((a, d) => a + d.score, 0);
  }

  get left(): number {
    return this.pub.throws - this.throws.length;
  }

  get won(): boolean {
    return this.total >= this.pub.targetScore;
  }

  get timeLeft(): number {
    return Math.max(0, this.pub.timeLimitS - this.elapsed);
  }

  get done(): boolean {
    return this.won || this.left <= 0 || this.elapsed >= this.pub.timeLimitS;
  }

  /** Whether the arm is back from the last throw. */
  get ready(): boolean {
    return !this.done && round3(this.elapsed) >= this.lastT + this.pub.gapS;
  }

  /** Where a dart let go now would land: the held aim plus the sway. */
  get cross(): { x: number; y: number } {
    const sway = this.pub.sways[Math.min(this.throws.length, this.pub.sways.length - 1)];
    if (sway === undefined) return { ...this.aim };
    const off = swayAt(sway, this.elapsed);
    return { x: this.aim.x + off.x, y: this.aim.y + off.y };
  }

  /** Moves the held aim, inside the board's reach. */
  moveAim(dx: number, dy: number): void {
    if (this.done) return;
    this.aim = {
      x: clamp(this.aim.x + dx, this.pub.reach),
      y: clamp(this.aim.y + dy, this.pub.reach),
    };
  }

  /** Lets a dart go now: what it scored, or null while the arm is not back. */
  throw(): number | null {
    if (!this.ready) return null;
    const sway = this.pub.sways[this.throws.length];
    if (sway === undefined) return null;
    const th: Throw = { t: round3(this.elapsed), x: round3(this.aim.x), y: round3(this.aim.y) };
    if (th.t > this.pub.timeLimitS) return null;
    const off = swayAt(sway, th.t);
    const at = { x: th.x + off.x, y: th.y + off.y };
    const score = scoreAt(this.pub, at.x, at.y);
    this.throws.push(th);
    this.landed.push({ ...at, score, t: th.t });
    this.lastT = th.t;
    const next = this.pub.sways[this.throws.length];
    if (next !== undefined) this.aim = { ...next.rest };
    return score;
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed = Math.min(this.pub.timeLimitS, this.elapsed + dt);
  }

  answer(): DartsAnswer {
    return { throws: this.throws.map((t) => ({ ...t })) };
  }
}

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const dartsGame: MiniGameFactory = (host) => {
  const pub = host.pub as DartsPublic;
  const model = new DartsModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.darts;
  const still = reducedMotion();
  const stage = createStage(host.root);
  stage.canvas.dataset.testid = 'minigame-darts-board';
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-darts-hint' },
    fill(C['minigame.darts.hint'], { station: skin.station, piece: skin.pieces[0] ?? '' }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-darts-act' },
    C['minigame.darts.act'],
  );
  act.style.touchAction = 'none';
  act.style.minHeight = '48px';
  act.style.minWidth = '50%';
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-darts-status', role: 'status' });
  host.root.append(hint, act, status);

  // The board: its bull at (CX, CY), R art pixels to the edge. The slate beside it keeps the darts, score and time.
  const CX = 56;
  const CY = 50;
  const R = 37;
  const SLATE = { x: 110, y: 8, w: 44, h: 84 };
  const px = (p: { x: number; y: number }) => ({ x: CX + p.x * R, y: CY + p.y * R });

  const say = () => {
    status.textContent = `${model.total} / ${pub.targetScore}`;
    status.dataset.total = String(model.total);
    status.dataset.left = String(model.left);
    status.dataset.state = model.done ? (model.won ? 'won' : 'lost') : model.ready ? 'ready' : 'wait';
  };

  const disc = (g: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string) => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  const dart = (g: CanvasRenderingContext2D, x: number, y: number, colour: string) => {
    g.fillStyle = COLORS.ink;
    g.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 5);
    g.fillStyle = colour;
    g.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3);
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    // The board: a dark rim, the face, the ring and the bull, with the wires of its beds.
    disc(g, CX, CY, R + 3, COLORS.ink);
    disc(g, CX, CY, R, COLORS.fog);
    g.strokeStyle = COLORS.slate;
    g.lineWidth = 1;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI + Math.PI / 20;
      g.beginPath();
      g.moveTo(CX - Math.cos(a) * R, CY - Math.sin(a) * R);
      g.lineTo(CX + Math.cos(a) * R, CY + Math.sin(a) * R);
      g.stroke();
    }
    disc(g, CX, CY, pub.ringFrac * R + 1, COLORS.ink);
    disc(g, CX, CY, pub.ringFrac * R, COLORS.bone);
    disc(g, CX, CY, Math.max(2, pub.bullFrac * R) + 1, COLORS.ink);
    disc(g, CX, CY, Math.max(2, pub.bullFrac * R), COLORS.blood);

    // The darts that have landed; the last one flies in and shows what it scored.
    for (const d of model.landed) {
      const at = px(d);
      const age = model.elapsed - d.t;
      // The clock stops with the board, so a finished board draws the dart as landed.
      if (!still && !model.done && age < FLIGHT_S)
        disc(g, at.x, at.y, 2 + 8 * (1 - age / FLIGHT_S), COLORS.ink);
      dart(g, at.x, at.y, d.score > 0 ? COLORS.mustard : COLORS.fog);
      if (d === model.landed[model.landed.length - 1] && (age < POP_S || model.done)) {
        g.font = '8px sans-serif';
        const rise = still ? 0 : Math.min(1, age / POP_S) * 4;
        const tx = Math.min(at.x + 5, 96);
        const ty = Math.max(9, at.y - 3 - rise);
        g.fillStyle = COLORS.ink;
        g.fillText(`+${d.score}`, tx + 1, ty + 1);
        g.fillStyle = COLORS.lantern;
        g.fillText(`+${d.score}`, tx, ty);
      }
    }

    // The hand: a ring where the aim is held, and the cross where a dart would land now.
    if (!model.done) {
      const held = px(model.aim);
      g.strokeStyle = COLORS.moon;
      g.strokeRect(Math.round(held.x) - 2.5, Math.round(held.y) - 2.5, 5, 5);
      const c = px(model.cross);
      const x = Math.round(c.x);
      const y = Math.round(c.y);
      g.fillStyle = COLORS.ink;
      g.fillRect(x - 6, y - 1, 13, 3);
      g.fillRect(x - 1, y - 6, 3, 13);
      g.fillStyle = model.ready ? COLORS.lantern : COLORS.fog;
      g.fillRect(x - 5, y, 11, 1);
      g.fillRect(x, y - 5, 1, 11);
    }

    // The slate: the station, the darts still in hand, the score against the target, the time.
    box(g, SLATE, COLORS.ink, '');
    g.fillStyle = COLORS.bone;
    g.font = '6px sans-serif';
    g.fillText(skin.station, SLATE.x + 4, SLATE.y + 9, SLATE.w - 8);
    for (let i = 0; i < pub.throws; i++) {
      const x = SLATE.x + 6 + i * 12;
      const inHand = i >= model.throws.length;
      g.fillStyle = inHand ? COLORS.mustard : COLORS.slate;
      g.fillRect(x, SLATE.y + 16, 2, 12);
      g.fillRect(x - 2, SLATE.y + 16, 6, 3);
    }
    g.fillStyle = model.won ? COLORS.teal : COLORS.bone;
    g.font = '14px sans-serif';
    g.fillText(String(model.total), SLATE.x + 4, SLATE.y + 50, SLATE.w - 8);
    g.fillStyle = COLORS.fog;
    g.font = '8px sans-serif';
    g.fillText(`/ ${pub.targetScore}`, SLATE.x + 4, SLATE.y + 62, SLATE.w - 8);
    const share = model.timeLeft / pub.timeLimitS;
    g.fillStyle = COLORS.slate;
    g.fillRect(SLATE.x + 4, SLATE.y + 72, SLATE.w - 8, 5);
    g.fillStyle = share < 0.2 ? COLORS.blood : COLORS.teal;
    g.fillRect(SLATE.x + 4, SLATE.y + 72, Math.round((SLATE.w - 8) * share), 5);

    const c = model.cross;
    stage.canvas.dataset.x = String(Math.round(c.x * 1000));
    stage.canvas.dataset.y = String(Math.round(c.y * 1000));
    say();
  };

  const letGo = () => {
    if (model.throw() !== null) navigator.vibrate?.(15);
  };

  // A drag anywhere on the board moves the held aim by as much (so a finger never has to cover the bull); a tap throws.
  let drag: { id: number; x: number; y: number; moved: number; at: number } | null = null;
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = stage.toArt(e);
    drag = { id: e.pointerId, x: p.x, y: p.y, moved: 0, at: performance.now() };
    stage.canvas.setPointerCapture?.(e.pointerId);
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    if (drag === null || e.pointerId !== drag.id) return;
    const p = stage.toArt(e);
    const dx = p.x - drag.x;
    const dy = p.y - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = p.x;
    drag.y = p.y;
    model.moveAim(dx / R, dy / R);
  });
  stage.canvas.addEventListener('pointerup', (e) => {
    if (drag === null || e.pointerId !== drag.id) return;
    const tap = drag.moved <= TAP_SLOP && performance.now() - drag.at <= TAP_MS;
    drag = null;
    if (tap) letGo();
  });
  const dropDrag = (e: PointerEvent) => {
    if (drag !== null && e.pointerId === drag.id) drag = null;
  };
  stage.canvas.addEventListener('pointercancel', dropDrag);
  stage.canvas.addEventListener('lostpointercapture', dropDrag);

  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    letGo();
  });
  // A control worked without a pointer (a switch, a screen reader); after a pointer the arm is not back yet.
  act.addEventListener('click', letGo);

  const held = new Set<string>();
  const ARROWS: Record<string, readonly [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  /** A key pressed on another control (Step away) is that control's, not the board's. */
  const elsewhere = (e: KeyboardEvent) =>
    e.target !== act &&
    e.target instanceof Element &&
    e.target.closest('button, a, input, select, textarea') !== null;
  const keydown = (e: KeyboardEvent) => {
    if ((e.key === ' ' || e.key === 'Enter') && elsewhere(e)) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) letGo();
    } else if (e.key in ARROWS) {
      e.preventDefault();
      held.add(e.key);
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if ((e.key === ' ' || e.key === 'Enter') && !elsewhere(e)) e.preventDefault();
    held.delete(e.key);
  };
  const blur = () => held.clear();
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', blur);

  let reported = false;
  let hold = 0;
  // The board's clock is the wall's, however slowly the frames come (`loop` caps a frame's step): the server holds
  // the round to its seconds, and the record's times are seconds since the board opened.
  let then = performance.now();
  const halt = loop(() => {
    const now = performance.now();
    const dt = Math.max(0, (now - then) / 1000);
    then = now;
    for (const key of held) {
      const dir = ARROWS[key];
      if (dir) model.moveAim(dir[0] * KEY_SPEED * dt, dir[1] * KEY_SPEED * dt);
    }
    model.tick(dt);
    draw();
    if (model.done && !reported) {
      reported = true;
      act.disabled = true;
      hold = window.setTimeout(() => host.onDone(), END_HOLD_MS);
    }
  });
  draw();
  return {
    answer: () => model.answer(),
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      stage.destroy();
      hint.remove();
      act.remove();
      status.remove();
    },
  };
};
