// The `darts` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `darts.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// The game: a board of four scored rings (the values are drawn on them) and a goal, "Score N or more with your
// darts", with the running total beside it. The aim is the player's and goes where the pointer is (or the arrow keys
// take it); nothing counts down per dart. The hand shakes: a ring round the aim shows how far a dart can fall from
// it, and a cross inside it shows where one let go now would land. The shake grows while the arm is held out; Steady
// (hold the button or Space, or hold the board) shrinks it and spends breath, which comes back while the hand rests.
// Throw (the button, Enter, or letting go of the board) lets the dart go. The record is what the hand did, in ticks;
// the server replays it through the rule's own step (`rules/minigames/darts.ts`), which this model runs live.
import {
  DARTS_OP as OP,
  DARTS_STEP,
  MAX_LIST,
  dartsAdvance,
  dartsLanding,
  dartsMove,
  dartsReady,
  dartsScoreAt,
  dartsStart,
  dartsSwayAt,
  type DartsAnswer,
  type DartsPublic,
  type DartsState,
} from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { COLORS, createStage, loop } from './draw';

/** The lines the board says, off the deck (`ui/copy/minigames.ts`, `minigame.darts.<name>`). */
const say = (name: string, values: Record<string, string | number> = {}): string =>
  fill((C as Record<string, string>)[`minigame.darts.${name}`] ?? '', values);

/** A finished board holds this long before it reports, so the last dart is seen to land and the line is read. */
const END_HOLD_MS = 1800;
/** How fast the arrow keys move the aim, in board radii a second; Shift is the fine step. */
const KEY_SPEED = 0.7;
const KEY_FINE = 0.2;
/** A finger covers the aim, so the aim of a touch sits this far above it, in board radii. */
const TOUCH_LIFT = 0.28;
/** The landing's ripple and how long its score stays beside the dart, in seconds. */
const RIPPLE_S = 0.3;
const POP_S = 1.3;

// The picture, in art pixels (it is shown at twice that where the room allows): the board on the left, the slate on
// the right with the score, the darts, the shake and the breath.
const W = 192;
const H = 120;
const CX = 64;
const CY = 60;
const R = 52;
const PANEL_X = 130;
const PANEL_W = 58;

export interface Landed {
  x: number;
  y: number;
  score: number;
  /** The model's clock, in seconds, when it left the hand. */
  t: number;
}

/**
 * The board as the widget plays it: the rule's own state, run live. Every move goes through the rule's `dartsMove` at
 * the model's tick and is written to the record only if the rule took it, so what `check` replays is what happened.
 */
export class DartsModel {
  /** Seconds since the board opened; the rule's clock is `tick`, whole steps of it. */
  elapsed = 0;
  readonly state: DartsState;
  /** Where the aim is put, in board radii from the bull. */
  aim = { x: 0, y: 0 };
  private readonly log: number[][] = [];

  constructor(readonly pub: DartsPublic) {
    this.state = dartsStart(pub);
  }

  get tick(): number {
    return this.state.tick;
  }

  get total(): number {
    return this.state.total;
  }

  get left(): number {
    return this.pub.throws - this.state.landed.length;
  }

  get tremor(): number {
    return this.state.tremor;
  }

  get breath(): number {
    return this.state.breath;
  }

  /** Steady is taken (the board shows it), and whether it is of use: not out of breath. */
  get held(): boolean {
    return this.state.held;
  }

  get winded(): boolean {
    return this.state.held && this.state.winded;
  }

  get won(): boolean {
    return this.state.outcome === 'won';
  }

  get done(): boolean {
    return this.state.outcome !== 'play';
  }

  get outcome(): DartsState['outcome'] {
    return this.state.outcome;
  }

  /** Whether the arm is back and a dart may go. */
  get ready(): boolean {
    return dartsReady(this.pub, this.state);
  }

  /** Seconds of the board's time left. */
  get timeLeft(): number {
    return Math.max(0, this.pub.timeLimitS - this.elapsed);
  }

  /** The darts that have landed, with the clock they left at. */
  get landed(): Landed[] {
    return this.state.landed.map((d) => ({ x: d.x, y: d.y, score: d.score, t: d.tick * DARTS_STEP }));
  }

  /** Where a dart let go now would land: the aim plus the shake's figure, scaled by the tremor. */
  get cross(): { x: number; y: number } {
    return dartsLanding(this.pub, this.state, this.aim.x, this.aim.y);
  }

  /** What every landing inside the shake's ring would score at least: the ring at its far edge. */
  get sure(): number {
    return dartsScoreAt(this.pub, Math.hypot(this.aim.x, this.aim.y) + this.state.tremor, 0);
  }

  /** Runs the board's clock on by `dt` seconds. */
  tick1(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    dartsAdvance(this.pub, this.state, Math.floor(this.elapsed / DARTS_STEP + 1e-9));
  }

  /** Puts the aim at (`x`, `y`), inside the board's reach. */
  setAim(x: number, y: number): void {
    if (this.done) return;
    const lim = this.pub.reach;
    this.aim = { x: Math.max(-lim, Math.min(lim, x)), y: Math.max(-lim, Math.min(lim, y)) };
  }

  moveAim(dx: number, dy: number): void {
    this.setAim(this.aim.x + dx, this.aim.y + dy);
  }

  private move(op: number, x = 0, y = 0): boolean {
    if (this.done || this.log.length >= MAX_LIST - this.pub.throws - 2) return false;
    dartsAdvance(this.pub, this.state, Math.floor(this.elapsed / DARTS_STEP + 1e-9));
    const tick = this.state.tick;
    const rx = Math.round(x * 1000) / 1000;
    const ry = Math.round(y * 1000) / 1000;
    if (!dartsMove(this.pub, this.state, tick, op, rx, ry)) return false;
    this.log.push(op === OP.throw ? [tick, op, rx, ry] : [tick, op]);
    return true;
  }

  /** Takes Steady (false with too little breath) or lets it go. */
  steady(on: boolean): boolean {
    return this.move(on ? OP.steady : OP.release);
  }

  /** Lets a dart go at the aim: what it scored, or null while the arm is not back. */
  throw(): number | null {
    const before = this.state.landed.length;
    if (this.held) this.steady(false);
    if (!this.move(OP.throw, this.aim.x, this.aim.y)) return null;
    return this.state.landed[before]?.score ?? null;
  }

  answer(): DartsAnswer {
    return { log: this.log.map((l) => [...l]) };
  }
}

type Ring = 'bull' | 'inner' | 'mid' | 'rim' | 'off';
/** The ring a point is in, for the line the board says. */
export function ringAt(pub: DartsPublic, x: number, y: number): Ring {
  const r = Math.hypot(x, y);
  if (r <= pub.bullFrac) return 'bull';
  if (r <= pub.ringFrac) return 'inner';
  if (r <= pub.midFrac) return 'mid';
  return r <= 1 ? 'rim' : 'off';
}

/** What the board tells the hand to do next, in words: a line of the deck. */
export function nextLine(m: DartsModel): string {
  if (m.done) {
    const name = m.outcome === 'won' ? 'won' : m.outcome === 'late' ? 'late' : 'lost';
    return say(name, { total: m.total, target: m.pub.targetScore });
  }
  if (!m.ready) return say('next.back');
  if (m.winded) return say('next.winded');
  const sure = m.sure;
  if (sure >= m.pub.bullScore) return say('next.bull');
  if (m.held) return say('next.calming');
  if (m.breath < m.pub.breathMin && sure < m.pub.ringScore) return say('next.rest');
  if (sure >= m.pub.ringScore) return say('next.sure', { score: sure });
  return say('next.shaky');
}

// A 3 by 5 pixel face for the words and figures the board draws, so they stay sharp at any scale.
const FACE: Record<string, string> = {
  A: '010101111101101',
  B: '110101110101110',
  C: '011100100100011',
  D: '110101101101110',
  E: '111100110100111',
  F: '111100110100100',
  G: '011100101101011',
  H: '101101111101101',
  I: '111010010010111',
  K: '101101110101101',
  L: '100100100100111',
  M: '101111111101101',
  N: '110101101101101',
  O: '010101101101010',
  P: '110101110100100',
  R: '110101110101101',
  S: '011100010001110',
  T: '111010010010010',
  U: '101101101101111',
  W: '101101111111101',
  Y: '101101010010010',
  '0': '111101101101111',
  '1': '010110010010111',
  '2': '110001010100111',
  '3': '110001010001110',
  '4': '101101111001001',
  '5': '111100110001110',
  '6': '011100111101111',
  '7': '111001010010010',
  '8': '111101111101111',
  '9': '111101111001110',
  '+': '000010111010000',
  '/': '001001010100100',
  ' ': '000000000000000',
};

/** Draws `text` in the pixel face at (`x`, `y`), `k` pixels to a dot; returns where it ends. */
function pix(g: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string, k = 1): number {
  g.fillStyle = colour;
  let cx = x;
  for (const ch of text.toUpperCase()) {
    const rows = FACE[ch] ?? FACE[' ']!;
    for (let i = 0; i < 15; i++)
      if (rows[i] === '1') g.fillRect(cx + (i % 3) * k, y + Math.floor(i / 3) * k, k, k);
    cx += 4 * k;
  }
  return cx - k;
}
const pixW = (text: string, k = 1): number => text.length * 4 * k - k;

/** A circle of single pixels, dashed when `dash` is more than 0 (the shake's ring). */
function ring(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  colour: string,
  dash = 0,
): void {
  g.fillStyle = colour;
  const n = Math.max(12, Math.ceil(r * 7));
  let last = '';
  for (let i = 0; i < n; i++) {
    if (dash > 0 && Math.floor((i / n) * ((2 * Math.PI * r) / dash)) % 2 === 1) continue;
    const a = (i / n) * Math.PI * 2;
    const px = Math.round(cx + Math.cos(a) * r);
    const py = Math.round(cy + Math.sin(a) * r);
    if (`${px},${py}` !== last) g.fillRect(px, py, 1, 1);
    last = `${px},${py}`;
  }
}

function disc(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string): void {
  g.fillStyle = colour;
  for (let y = -Math.ceil(r); y <= Math.ceil(r); y++) {
    const w = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)) + 0.5);
    if (w > 0 || Math.abs(y) <= r) g.fillRect(Math.round(cx) - w, Math.round(cy) + y, w * 2 + 1, 1);
  }
}

export const dartsGame: MiniGameFactory = (host) => {
  const pub = host.pub as DartsPublic;
  const model = new DartsModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.darts;
  const still = reducedMotion();
  const stage = createStage(host.root);
  stage.canvas.width = W;
  stage.canvas.height = H;
  stage.canvas.style.width = 'min(100%, 384px)';
  stage.canvas.style.height = 'auto';
  stage.canvas.style.display = 'block';
  stage.canvas.style.margin = '0 auto';
  stage.canvas.style.cursor = 'crosshair';
  // The overlay passes pointers through to the world (`styles.css`, `#overlay`), and only its controls take them back:
  // the board has to ask for its own, or a pointer never reaches it.
  stage.canvas.style.pointerEvents = 'auto';
  stage.canvas.dataset.testid = 'minigame-darts-board';
  stage.canvas.setAttribute('role', 'img');
  stage.canvas.setAttribute(
    'aria-label',
    `${skin.station}: ${say('goal', { target: pub.targetScore, throws: pub.throws })}`,
  );
  // The board takes the keys: it is focusable, and focused as it opens, so Space steadies and Enter throws at once
  // and a control the player used before it (the one that opened it) never takes them as its own click.
  stage.canvas.tabIndex = 0;
  stage.canvas.style.outline = 'none';
  stage.canvas.focus({ preventScroll: true });
  const g = stage.ctx;

  const goal = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-darts-goal', style: 'font-weight:700;margin:0 0 6px' },
    say('goal', { target: pub.targetScore, throws: pub.throws }),
  );
  const progress = h('p', {
    class: 'wdi-hint',
    'data-testid': 'minigame-darts-progress',
    style: 'margin:6px 0 0',
  });
  const steadyBtn = h(
    'button',
    { type: 'button', class: 'wdi-btn', 'data-testid': 'minigame-darts-steady', title: say('keys') },
    say('steady'),
  );
  const act = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--primary',
      'data-testid': 'minigame-darts-act',
      title: say('keys'),
    },
    C['minigame.darts.act'],
  );
  for (const b of [steadyBtn, act]) {
    b.style.touchAction = 'none';
    b.style.minHeight = '48px';
    b.style.flex = '1 1 0';
    b.style.userSelect = 'none';
  }
  const row = h('div', { style: 'display:flex;gap:8px;margin:8px 0 4px' }, steadyBtn, act);
  const status = h('p', {
    class: 'wdi-hint',
    'data-testid': 'minigame-darts-status',
    role: 'status',
    style: 'min-height:2.6em;margin:0',
  });
  const hint = h(
    'p',
    {
      class: 'wdi-hint',
      'data-testid': 'minigame-darts-hint',
      title: say('keys'),
      style: 'opacity:.8;margin:4px 0 0',
    },
    fill(C['minigame.darts.hint'], { station: skin.station, piece: skin.pieces[0] ?? '' }),
  );
  host.root.prepend(goal);
  host.root.append(progress, row, status, hint);

  const px = (p: { x: number; y: number }) => ({ x: CX + p.x * R, y: CY + p.y * R });
  const clampDraw = (p: { x: number; y: number }) => ({
    x: Math.max(3, Math.min(PANEL_X - 5, p.x)),
    y: Math.max(3, Math.min(H - 4, p.y)),
  });

  // What the board says; written only when it changes, so a screen reader is not read to every frame.
  const tell = () => {
    const lastDart = model.landed[model.landed.length - 1];
    const got = lastDart
      ? ` ${say('landed', {
          n: model.landed.length,
          ring: say(`ring.${ringAt(pub, lastDart.x, lastDart.y)}`),
          score: lastDart.score,
        })}`
      : '';
    const prog = `${say('progress', { total: model.total, target: pub.targetScore, left: model.left })}${got}`;
    if (progress.textContent !== prog) progress.textContent = prog;
    const next = nextLine(model);
    if (status.textContent !== next) status.textContent = next;
    const d = status.dataset;
    d.total = String(model.total);
    d.left = String(model.left);
    d.state = model.done ? (model.won ? 'won' : 'lost') : model.ready ? 'ready' : 'wait';
    d.outcome = model.outcome;
    d.held = String(model.held);
    d.winded = String(model.winded);
    d.tremor = model.tremor.toFixed(4);
    d.breath = model.breath.toFixed(4);
    d.sure = String(model.sure);
    const c = model.cross;
    const cd = stage.canvas.dataset;
    cd.x = String(Math.round(c.x * 1000));
    cd.y = String(Math.round(c.y * 1000));
    cd.aimX = String(Math.round(model.aim.x * 1000));
    cd.aimY = String(Math.round(model.aim.y * 1000));
    steadyBtn.setAttribute('aria-pressed', String(model.held));
    steadyBtn.classList.toggle('wdi-btn--primary', model.held && !model.winded);
    steadyBtn.disabled = model.done;
    act.disabled = model.done;
  };

  const bar = (x: number, y: number, w: number, frac: number, colour: string, marks: number[] = []) => {
    g.fillStyle = COLORS.ink;
    g.fillRect(x - 1, y - 1, w + 2, 8);
    g.fillStyle = COLORS.slate;
    g.fillRect(x, y, w, 6);
    g.fillStyle = colour;
    g.fillRect(x, y, Math.round(w * Math.max(0, Math.min(1, frac))), 6);
    g.fillStyle = COLORS.bone;
    for (const m of marks) g.fillRect(x + Math.round(w * m), y - 1, 1, 8);
  };

  const dartAt = (x: number, y: number, hit: boolean) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    g.fillStyle = COLORS.ink;
    for (const [dx, dy] of [
      [-1, -1],
      [-2, -2],
      [-3, -3],
      [-4, -4],
      [-3, -4],
      [-4, -3],
    ] as const)
      g.fillRect(ix + dx - 1, iy + dy - 1, 3, 3);
    g.fillRect(ix - 1, iy - 1, 3, 3);
    g.fillStyle = hit ? COLORS.bone : COLORS.fog;
    g.fillRect(ix, iy, 1, 1);
    g.fillStyle = COLORS.mustard;
    g.fillRect(ix - 1, iy - 1, 1, 1);
    g.fillRect(ix - 2, iy - 2, 1, 1);
    g.fillStyle = COLORS.teal;
    g.fillRect(ix - 3, iy - 3, 1, 1);
    g.fillRect(ix - 4, iy - 4, 1, 1);
    g.fillRect(ix - 3, iy - 4, 1, 1);
    g.fillRect(ix - 4, iy - 3, 1, 1);
  };

  const draw = () => {
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, W, H);
    // The board's own time, thin and quiet along the foot: no per-dart clock, only what the board lasts.
    g.fillStyle = COLORS.fog;
    g.fillRect(0, H - 1, Math.round(PANEL_X * (model.timeLeft / pub.timeLimitS)), 1);

    // The rings, outermost first, each with its value written on it at the top.
    disc(g, CX, CY, R + 3, COLORS.ink);
    const zones: Array<[number, string, number, string]> = [
      [1, COLORS.fog, pub.boardScore, COLORS.ink],
      [pub.midFrac, COLORS.bone, pub.midScore, COLORS.ink],
      [pub.ringFrac, COLORS.mustard, pub.ringScore, COLORS.ink],
      [pub.bullFrac, COLORS.blood, pub.bullScore, COLORS.bone],
    ];
    zones.forEach(([frac, colour], i) => {
      if (i > 0) disc(g, CX, CY, frac * R + 1, COLORS.ink);
      disc(g, CX, CY, frac * R, colour);
    });
    zones.forEach(([frac, , score, ink], i) => {
      const outer = frac;
      const inner = zones[i + 1]?.[0] ?? 0;
      const mid = ((outer + inner) / 2) * R;
      const label = String(score);
      pix(g, label, Math.round(CX - pixW(label) / 2), Math.round(i === 3 ? CY - 2 : CY - mid - 2), ink);
    });

    // The darts that have landed; the last one ripples and shows what it scored.
    const landed = model.landed;
    landed.forEach((d, i) => {
      const at = clampDraw(px(d));
      const age = model.elapsed - d.t;
      const newest = i === landed.length - 1;
      if (newest && !still && !model.done && age < RIPPLE_S)
        ring(g, at.x, at.y, 2 + 8 * (age / RIPPLE_S), COLORS.lantern);
      dartAt(at.x, at.y, d.score > 0);
      if (newest && (age < POP_S || model.done)) {
        const rise = still ? 0 : Math.min(1, age / POP_S) * 4;
        const text = `+${d.score}`;
        const tx = Math.min(Math.round(at.x) + 4, PANEL_X - pixW(text, 2) - 2);
        const ty = Math.max(3, Math.round(at.y - 14 - rise));
        pix(g, text, tx + 1, ty + 1, COLORS.ink, 2);
        pix(g, text, tx, ty, COLORS.lantern, 2);
      }
    });

    // The hand: the shake's ring round the aim, the aim, and the cross where a dart let go now would land.
    if (!model.done) {
      const a = clampDraw(px(model.aim));
      const sure = model.sure;
      const tone = sure >= pub.bullScore ? COLORS.teal : sure >= pub.ringScore ? COLORS.lantern : COLORS.moon;
      ring(g, a.x, a.y, Math.max(1.5, model.tremor * R), COLORS.ink, 0);
      ring(g, a.x, a.y, Math.max(1.5, model.tremor * R) + 1, tone, 3);
      g.fillStyle = COLORS.ink;
      g.fillRect(Math.round(a.x) - 4, Math.round(a.y) - 1, 9, 3);
      g.fillRect(Math.round(a.x) - 1, Math.round(a.y) - 4, 3, 9);
      g.fillStyle = COLORS.bone;
      g.fillRect(Math.round(a.x) - 3, Math.round(a.y), 7, 1);
      g.fillRect(Math.round(a.x), Math.round(a.y) - 3, 1, 7);
      const c = clampDraw(px(model.cross));
      g.fillStyle = COLORS.ink;
      g.fillRect(Math.round(c.x) - 2, Math.round(c.y) - 2, 5, 5);
      g.fillStyle = model.ready ? COLORS.lantern : COLORS.fog;
      g.fillRect(Math.round(c.x) - 1, Math.round(c.y) - 1, 3, 3);
    }

    // The slate: the score against the goal, the darts in hand, the shake and the breath.
    g.fillStyle = COLORS.ink;
    g.fillRect(PANEL_X, 4, PANEL_W, H - 8);
    const lx = PANEL_X + 5;
    const bw = PANEL_W - 10;
    pix(g, say('score').toUpperCase(), lx, 9, COLORS.fog);
    const total = String(model.total);
    pix(g, total, lx, 18, model.won ? COLORS.teal : COLORS.bone, 2);
    const goalText = `${say('goalOf')} ${pub.targetScore}`;
    pix(g, goalText, lx, 34, COLORS.fog);
    bar(lx, 43, bw, model.total / pub.targetScore, model.won ? COLORS.teal : COLORS.mustard);
    pix(g, say('darts'), lx, 55, COLORS.fog);
    for (let i = 0; i < pub.throws; i++) {
      const inHand = i >= model.state.landed.length;
      const x = lx + i * 10;
      g.fillStyle = inHand ? COLORS.mustard : COLORS.slate;
      g.fillRect(x, 63, 8, 2);
      g.fillStyle = inHand ? COLORS.teal : COLORS.slate;
      g.fillRect(x, 61, 2, 6);
    }
    pix(g, say('shake'), lx, 74, COLORS.fog);
    const sure = model.sure;
    bar(
      lx,
      82,
      bw,
      model.tremor / pub.tremorMax,
      sure >= pub.bullScore ? COLORS.teal : sure >= pub.ringScore ? COLORS.mustard : COLORS.moon,
      [pub.bullFrac / pub.tremorMax, pub.ringFrac / pub.tremorMax],
    );
    pix(g, say('breath'), lx, 94, COLORS.fog);
    bar(lx, 102, bw, model.breath, model.winded ? COLORS.blood : COLORS.teal, [pub.breathMin]);
  };

  const letGo = () => {
    if (model.throw() !== null) navigator.vibrate?.(15);
    tell();
  };
  const steady = (on: boolean) => {
    model.steady(on);
    tell();
  };

  // The board: the pointer is the aim. A mouse moves it by hovering; a press steadies the hand and letting go throws,
  // unless the pointer has slid off the board, which lets go without a throw. A finger puts the aim above it.
  const aimFrom = (e: PointerEvent) => {
    const r = stage.canvas.getBoundingClientRect();
    const ax = ((e.clientX - r.left) / r.width) * W;
    const ay = ((e.clientY - r.top) / r.height) * H;
    model.setAim((ax - CX) / R, (ay - CY) / R - (e.pointerType === 'touch' ? TOUCH_LIFT : 0));
  };
  const onBoard = (e: PointerEvent) => {
    const r = stage.canvas.getBoundingClientRect();
    const ax = ((e.clientX - r.left) / r.width) * W;
    const ay = ((e.clientY - r.top) / r.height) * H;
    return ax >= 0 && ax <= PANEL_X && ay >= 0 && ay <= H;
  };
  let pressed: number | null = null;
  stage.canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.pointerId === pressed) aimFrom(e);
  });
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (model.done) return;
    aimFrom(e);
    pressed = e.pointerId;
    stage.canvas.setPointerCapture?.(e.pointerId);
    steady(true);
  });
  const lift = (e: PointerEvent, throwIt: boolean) => {
    if (pressed === null || e.pointerId !== pressed) return;
    pressed = null;
    if (throwIt) {
      aimFrom(e);
      letGo();
    } else steady(false);
  };
  stage.canvas.addEventListener('pointerup', (e) => lift(e, onBoard(e)));
  stage.canvas.addEventListener('pointercancel', (e) => lift(e, false));
  stage.canvas.addEventListener('lostpointercapture', (e) => lift(e, false));

  // The controls. The Steady button is held; the Throw button lets a dart go. A click with no pointer behind it (a
  // switch, a screen reader) toggles the Steady and throws.
  let viaPointer = false;
  steadyBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    viaPointer = true;
    steady(true);
  });
  const dropSteady = () => {
    if (viaPointer) steady(false);
    viaPointer = false;
  };
  steadyBtn.addEventListener('pointerup', dropSteady);
  steadyBtn.addEventListener('pointerleave', dropSteady);
  steadyBtn.addEventListener('pointercancel', dropSteady);
  steadyBtn.addEventListener('click', (e) => {
    if (e.detail === 0) steady(!model.held);
  });
  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    letGo();
  });
  act.addEventListener('click', (e) => {
    if (e.detail === 0) letGo();
  });

  const held = new Set<string>();
  const ARROWS: Record<string, readonly [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const mine = new Set<EventTarget>([steadyBtn, act, stage.canvas]);
  /** A key pressed on another control (Step away) is that control's, not the board's. */
  const elsewhere = (e: KeyboardEvent) =>
    !mine.has(e.target as EventTarget) &&
    e.target instanceof Element &&
    e.target.closest('button, a, input, select, textarea') !== null;
  let fine = false;
  const keydown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || elsewhere(e)) return;
    fine = e.shiftKey;
    if (e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) steady(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) letGo();
    } else if (e.key in ARROWS) {
      e.preventDefault();
      held.add(e.key);
    }
  };
  const keyup = (e: KeyboardEvent) => {
    fine = e.shiftKey;
    if (elsewhere(e)) return;
    if (e.key === ' ') {
      e.preventDefault();
      steady(false);
    } else if (e.key === 'Enter') e.preventDefault();
    held.delete(e.key);
  };
  const blur = () => {
    held.clear();
    if (pressed === null) steady(false);
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', blur);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    for (const key of held) {
      const dir = ARROWS[key];
      if (dir)
        model.moveAim(
          dir[0] * (fine ? KEY_FINE : KEY_SPEED) * dt,
          dir[1] * (fine ? KEY_FINE : KEY_SPEED) * dt,
        );
    }
    model.tick1(dt);
    draw();
    tell();
    if (model.done && !reported) {
      reported = true;
      hold = window.setTimeout(() => host.onDone(), END_HOLD_MS);
    }
  });
  draw();
  tell();
  return {
    answer: () => model.answer(),
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      stage.destroy();
      goal.remove();
      progress.remove();
      row.remove();
      status.remove();
      hint.remove();
    },
  };
};

export { dartsSwayAt as swayAt, dartsScoreAt as scoreAt };
