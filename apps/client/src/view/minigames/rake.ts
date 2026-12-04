// The `rake` widget (GDD 3.35, A620; reworked after the owner's play). BUILDER-OWNED: this file and `rake.test.ts` beside
// it belong to the kind's builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules
// every widget keeps (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// Rake and set, in two steps with no clock. Step 1, LEVEL THE COALS: a bed of coal columns and a teal line across it.
// Press a column at the height you want to cut and slide sideways: every coal above that height goes onto the next
// column. A count of strokes is all the raking there is. When every column stands within the tolerance of the line the
// bed is level. Step 2, SET THE BILLETS: glowing spots show along the bed; slide a billet over each and let go.
// The record is every stroke and every billet let go; the server replays it (`rules/minigames/rake.ts`).
import {
  bedFlat,
  evenColumns,
  rakeStroke,
  spotAt,
  strokeAllowed,
  strokeMoves,
  type RakeAnswer,
  type RakePublic,
} from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_W, COLORS, createStage, loop } from './draw';

/** The lines the board says, off the deck (`ui/copy/minigames.ts`, `minigame.rake.<name>`). */
const say = (name: string): string => (C as Record<string, string>)[`minigame.rake.${name}`] ?? '';

type Stroke = RakeAnswer['strokes'][number];

export type RakePhase = 'level' | 'set';
export type PushResult = 'ok' | 'nothing' | 'full' | 'edge' | 'budget' | 'idle';
export type SetResult = 'set' | 'miss' | 'idle';

/** How far a key slides the billet along the bed, and a Shift-key. */
const SLIDE_STEP = 0.02;
const SLIDE_BIG = 0.1;
/** A won board holds this long before it reports, so the line can be read; a lost one a little longer. */
const WON_HOLD_MS = 1300;
const LOST_HOLD_MS = 2200;
/** How long a refusal or a result stays on the status line, in seconds. */
const NOTE_S = 2.2;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays and plays
 * every stroke through the rule's own `strokeAllowed` and `rakeStroke`, so the bed on the screen is the bed the
 * server will find. Nothing in it runs on a clock: `elapsed` only times the little animations.
 */
export class RakeModel {
  heaps: number[];
  strokes: Stroke[] = [];
  readonly sets: number[] = [];
  /** Whether each glowing spot has its billet. */
  readonly taken: boolean[];
  missed = 0;
  /** Seconds since the first tick: for the drawing only. */
  elapsed = 0;
  /** The column the rake stands over, how many coals it leaves, and the way the next stroke goes: -1 left, 1 right. */
  col = 0;
  leave = 0;
  facing: -1 | 1 = 1;
  /** The billet in the hand, 0 to 1 along the bed. */
  x = 0.5;
  /** The last stroke (the column it fed and when) and the last billet's result, for the drawing and the line. */
  lastPush: { to: number; at: number } | null = null;
  lastSet: { result: SetResult; at: number } | null = null;

  constructor(readonly pub: RakePublic) {
    this.heaps = [...pub.heaps];
    this.taken = pub.spots.map(() => false);
    this.begin();
  }

  /** Stands the rake over the tallest column, at the line. */
  private begin(): void {
    let top = 0;
    for (let i = 1; i < this.heaps.length; i++) if (this.heaps[i]! > this.heaps[top]!) top = i;
    this.select(top);
  }

  get flat(): boolean {
    return bedFlat(this.heaps, this.pub.level, this.pub.tolerance);
  }

  get phase(): RakePhase {
    return this.flat ? 'set' : 'level';
  }

  get strokesLeft(): number {
    return this.pub.strokes - this.strokes.length;
  }

  get evenCount(): number {
    return evenColumns(this.heaps, this.pub.level, this.pub.tolerance);
  }

  get setCount(): number {
    return this.taken.filter(Boolean).length;
  }

  get sparesLeft(): number {
    return Math.max(0, this.pub.spares - this.missed);
  }

  get won(): boolean {
    return this.flat && this.setCount >= this.pub.timbers;
  }

  get outOfStrokes(): boolean {
    return !this.flat && this.strokesLeft <= 0;
  }

  get outOfBillets(): boolean {
    return this.missed > this.pub.spares;
  }

  get done(): boolean {
    return this.won || this.outOfStrokes || this.outOfBillets;
  }

  /** A board lost in the hands: the dialog deals it again and sends nothing (GDD 3.35). */
  get lost(): boolean {
    return this.done && !this.won;
  }

  /** How many coals the rake would drag now. */
  get moves(): number {
    return strokeMoves(this.heaps, this.col, this.leave);
  }

  /** The nearest column below the line, as a way from `col`: the way coal is likelier to be wanted. */
  private hollowWay(col: number): -1 | 1 | null {
    let best: -1 | 1 | null = null;
    let bestAt = Infinity;
    let bestDeficit = -1;
    for (let j = 0; j < this.heaps.length; j++) {
      const deficit = this.pub.level - this.heaps[j]!;
      if (j === col || deficit <= 0) continue;
      const at = Math.abs(j - col);
      if (at < bestAt || (at === bestAt && deficit > bestDeficit)) {
        best = j > col ? 1 : -1;
        bestAt = at;
        bestDeficit = deficit;
      }
    }
    return best;
  }

  /** Stands the rake over `col` at the line, turned towards the nearest hollow unless `way` says. */
  select(col: number, way?: -1 | 1): void {
    this.col = clamp(Math.round(col), 0, this.heaps.length - 1);
    this.leave = clamp(this.pub.level, 0, this.pub.depth);
    this.facing = way ?? this.hollowWay(this.col) ?? this.facing;
  }

  /** Sets the rake's head to leave `n` coals on the column. */
  setLeave(n: number): void {
    if (this.phase !== 'level' || this.done) return;
    this.leave = clamp(Math.round(n), 0, this.pub.depth);
  }

  turn(): void {
    this.facing = this.facing === 1 ? -1 : 1;
  }

  /** Draws the rake from the column it stands over onto its neighbour that way. */
  push(way: -1 | 1 = this.facing): PushResult {
    if (this.done || this.phase !== 'level') return 'idle';
    this.facing = way;
    if (this.strokesLeft <= 0) return 'budget';
    const to = this.col + way;
    if (to < 0 || to >= this.heaps.length) return 'edge';
    const moved = strokeMoves(this.heaps, this.col, this.leave);
    if (moved <= 0) return 'nothing';
    if (!strokeAllowed(this.heaps, this.pub.depth, this.col, to, this.leave)) return 'full';
    this.strokes.push({ from: this.col, to, leave: this.leave });
    rakeStroke(this.heaps, this.col, to, this.leave);
    this.lastPush = { to, at: this.elapsed };
    // The rake follows the coal, ready to carry it on.
    this.select(to, way);
    return 'ok';
  }

  /** Puts the bed back as it was dealt, with every stroke given back. Nothing is sent for it. */
  restart(): void {
    if (this.phase !== 'level' || this.done) return;
    this.heaps = [...this.pub.heaps];
    this.strokes = [];
    this.lastPush = null;
    this.begin();
  }

  /** Slides the billet in the hand to `x`. */
  carry(x: number): void {
    if (this.phase !== 'set' || this.done) return;
    this.x = round3(clamp(x, 0, 1));
  }

  /** The glow the billet in the hand lies over, or -1. */
  get lit(): number {
    return spotAt(this.pub, this.x, this.taken);
  }

  /** Jumps the billet to the next glow without its billet, `way` along the bed, turning round at the end. */
  jump(way: -1 | 1): void {
    if (this.phase !== 'set' || this.done) return;
    const free = this.pub.spots.filter((_, i) => !this.taken[i]);
    if (free.length === 0) return;
    const ahead =
      way > 0 ? free.filter((s) => s > this.x + 1e-6) : free.filter((s) => s < this.x - 1e-6).reverse();
    this.carry(ahead[0] ?? (way > 0 ? free[0]! : free[free.length - 1]!));
  }

  /** Lets the billet go where it is: it takes on a free glow and is spent off one. */
  drop(): SetResult {
    if (this.phase !== 'set' || this.done) return 'idle';
    const at = spotAt(this.pub, this.x, this.taken);
    this.sets.push(this.x);
    if (at >= 0) {
      this.taken[at] = true;
      this.lastSet = { result: 'set', at: this.elapsed };
      return 'set';
    }
    this.missed += 1;
    this.lastSet = { result: 'miss', at: this.elapsed };
    return 'miss';
  }

  tick(dt: number): void {
    this.elapsed += dt;
  }

  answer(): RakeAnswer {
    return { strokes: this.strokes.map((k) => ({ ...k })), sets: [...this.sets] };
  }
}

// The hearth in art pixels: the bed runs from BED_X for BED_W, its floor at FLOOR_Y, a coal UNIT high.
const BED_X = 12;
const BED_W = 136;
const FLOOR_Y = 66;
const UNIT = 6;
/** The picture is shorter than the stage's default: the bed, the rake's handle and nothing else. */
const ART_RH = 70;
const BILLET_W = 14;
const BILLET_H = 4;

/** Drawn at twice its size so the whole board, with its readouts and controls, fits the dialog at 720 px. */
const STAGE_W = 'min(100%, 320px)';

const ROW = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin:4px 0';
const CHIP =
  'flex:1 1 0;min-width:0;padding:4px 6px;border:2px solid var(--wdi-hairline);border-radius:6px;' +
  'font-size:0.8125rem;line-height:1.25';

export const rakeGame: MiniGameFactory = (host) => {
  const pub = host.pub as RakePublic;
  const model = new RakeModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.rake;
  const still = reducedMotion();
  const n = pub.heaps.length;
  const colW = BED_W / n;
  const yOf = (coals: number): number => FLOOR_Y - coals * UNIT;
  const colAt = (x: number): number => Math.floor((x - BED_X) / colW);
  const wayWord = (way: number): string => say(way < 0 ? 'way.left' : 'way.right');

  const stage = createStage(host.root);
  const wrap = h('div', {
    style: `position:relative;width:${STAGE_W};margin:0 auto`,
    'data-testid': 'minigame-rake-board',
  });
  host.root.append(wrap);
  wrap.append(stage.canvas);
  stage.canvas.height = ART_RH;
  stage.canvas.style.width = '100%';
  stage.canvas.style.display = 'block';
  // The overlay lets pointer events through to the world; the board is the one thing here that takes them.
  stage.canvas.style.pointerEvents = 'auto';
  stage.canvas.setAttribute('data-testid', 'minigame-rake-canvas');
  stage.canvas.setAttribute('role', 'img');
  stage.canvas.setAttribute('aria-label', fill(C['minigame.rake.hint'], { station: skin.station }));
  // Under the bed: how far each column stands from the line, in words and a sign, never in colour alone.
  const labels = h('div', {
    style:
      `display:grid;grid-template-columns:repeat(${n},1fr);margin-left:${(BED_X / ART_W) * 100}%;` +
      `width:${(BED_W / ART_W) * 100}%;text-align:center;font-size:var(--wdi-text-sm);font-weight:700;` +
      'font-variant-numeric:tabular-nums;line-height:1.2;margin-top:2px;min-height:1.2em',
  });
  const labelEls = pub.heaps.map((_, i) => h('div', { 'data-testid': `minigame-rake-col-${i}` }));
  labels.append(...labelEls);
  wrap.append(labels);

  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-rake-hint', style: 'margin-bottom:4px' },
    fill(C['minigame.rake.hint'], { station: skin.station, piece: pieceAt(skin, 0) }),
  );
  const chip1 = h('div', { style: CHIP, 'data-testid': 'minigame-rake-step-1' });
  const chip2 = h('div', { style: CHIP, 'data-testid': 'minigame-rake-step-2' });
  const stroke = h('span', { style: 'font-weight:700', 'data-testid': 'minigame-rake-strokes' });
  const banner = h(
    'div',
    { style: `${ROW};align-items:stretch;margin:0 0 6px;width:100%`, 'data-testid': 'minigame-rake-banner' },
    chip1,
    chip2,
  );
  const status = h('p', {
    class: 'wdi-hint',
    'data-testid': 'minigame-rake-status',
    role: 'status',
    style: 'text-align:center;margin-top:4px;color:var(--wdi-text)',
  });
  const how = h('p', {
    class: 'wdi-hint',
    'data-testid': 'minigame-rake-how',
    style: 'text-align:center;font-size:var(--wdi-text-xs, 0.8rem)',
  });
  const mk = (id: string, label: string, primary = false) =>
    h(
      'button',
      {
        type: 'button',
        class: `wdi-btn wdi-btn--sm${primary ? ' wdi-btn--primary' : ''}`,
        'data-testid': `minigame-rake-${id}`,
      },
      label,
    );
  const act = mk('act', '', true);
  act.style.minHeight = '44px';
  act.style.minWidth = '9rem';
  const turnBtn = mk('turn', say('turn'));
  const higherBtn = mk('higher', say('higher'));
  const lowerBtn = mk('lower', say('lower'));
  const restartBtn = mk('restart', say('restart'));
  const bLeftBtn = mk('bleft', say('billetLeft'));
  const bRightBtn = mk('bright', say('billetRight'));
  const nextBtn = mk('next', say('nextGlow'));
  const raking = h('div', { style: ROW }, lowerBtn, higherBtn, turnBtn, restartBtn);
  const setting = h('div', { style: ROW }, bLeftBtn, nextBtn, bRightBtn);
  const hands = h('div', { style: ROW }, act);
  host.root.append(hint, banner, wrap, status, how, hands, raking, setting);

  /** A refusal or a result the status line shows for a moment. */
  let note = '';
  let noteUntil = -Infinity;
  const say2 = (text: string): void => {
    note = text;
    noteUntil = model.elapsed + NOTE_S;
  };

  const phaseKey = (): 'level' | 'set' | 'won' | 'strokes' | 'billets' =>
    model.won ? 'won' : model.outOfStrokes ? 'strokes' : model.outOfBillets ? 'billets' : model.phase;

  /** The line under the board: the end of the game, else the latest refusal or result, else what to do next. */
  const lineNow = (): string => {
    const k = phaseKey();
    if (k === 'won') return fill(say('won'), { left: model.strokesLeft });
    if (k === 'strokes') return say('outOfStrokes');
    if (k === 'billets') return say('outOfBillets');
    if (model.elapsed < noteUntil && note !== '') return note;
    if (k === 'set') return model.lit >= 0 ? say('onGlow') : say('offGlow');
    return model.moves > 0
      ? fill(say('raking'), {
          col: model.col + 1,
          leave: model.leave,
          moves: model.moves,
          way: wayWord(model.facing),
        })
      : fill(say('rakeNone'), { col: model.col + 1 });
  };

  const sync = () => {
    const k = phaseKey();
    const setP = k !== 'level' && k !== 'strokes';
    const text = lineNow();
    if (status.textContent !== text) status.textContent = text;
    const tolLine = pub.tolerance > 0 ? fill(say('evenWithin'), { tol: pub.tolerance }) : say('evenExact');
    const c1 = `${say('step1')}${setP ? ` - ${say('stepDone')}` : ''}`;
    const l1 = fill(say('level'), { even: model.evenCount, total: n });
    const t1 = `${c1}\n${l1}`;
    const c2 = say('step2');
    const l2 = fill(say('billets'), { set: model.setCount, timbers: pub.timbers });
    const sp = fill(say('spares'), { n: model.sparesLeft });
    const t2 = `${c2}\n${l2}\n${sp}`;
    if (chip1.dataset.t !== t1) {
      chip1.dataset.t = t1;
      chip1.replaceChildren(h('strong', {}, c1), h('br'), document.createTextNode(l1), h('br'), stroke);
    }
    if (chip2.dataset.t !== t2) {
      chip2.dataset.t = t2;
      chip2.replaceChildren(
        h('strong', {}, c2),
        h('br'),
        document.createTextNode(l2),
        h('br'),
        h('span', { style: 'opacity:.8' }, sp),
      );
    }
    chip1.style.borderColor =
      model.phase === 'level' && !model.done ? 'var(--wdi-mustard)' : 'var(--wdi-teal)';
    chip2.style.borderColor =
      model.phase === 'set' && !model.done
        ? 'var(--wdi-mustard)'
        : model.won
          ? 'var(--wdi-teal)'
          : 'var(--wdi-hairline)';
    chip2.style.opacity = model.phase === 'set' || model.won ? '1' : '0.65';
    if (model.phase === 'level') chip1.setAttribute('aria-current', 'step');
    else chip1.removeAttribute('aria-current');
    if (model.phase === 'set' && !model.done) chip2.setAttribute('aria-current', 'step');
    else chip2.removeAttribute('aria-current');
    const strokeText = fill(say('strokes'), { n: Math.max(0, model.strokesLeft) });
    if (stroke.textContent !== strokeText) stroke.textContent = strokeText;
    stroke.style.color = model.strokesLeft <= 1 && model.phase === 'level' ? 'var(--wdi-mustard)' : 'inherit';
    const howText = model.phase === 'level' ? `${say('how.level')} ${tolLine}` : say('how.set');
    if (how.textContent !== howText) how.textContent = howText;

    const keysText = model.phase === 'level' ? say('keys.level') : say('keys.set');
    if (wrap.title !== keysText) wrap.title = keysText;
    if (how.title !== keysText) how.title = keysText;

    raking.style.display = model.phase === 'level' ? 'flex' : 'none';
    setting.style.display = model.phase === 'set' ? 'flex' : 'none';
    const actText =
      model.phase === 'level'
        ? fill(say('act'), { way: wayWord(model.facing) }) + (model.facing > 0 ? ' →' : ' ←')
        : say('actSet');
    if (act.textContent !== actText) act.textContent = actText;
    const over = model.done;
    act.disabled = over;
    for (const b of [turnBtn, higherBtn, lowerBtn, restartBtn, bLeftBtn, bRightBtn, nextBtn])
      b.disabled = over;
    restartBtn.disabled = over || model.strokes.length === 0;
    // How far each column stands from the line, under it.
    labelEls.forEach((el, i) => {
      const dev = model.heaps[i]! - pub.level;
      const even = Math.abs(dev) <= pub.tolerance;
      const t = dev === 0 ? say('col.even') : `${dev > 0 ? '+' : '−'}${Math.abs(dev)}`;
      if (el.textContent !== t) el.textContent = t;
      el.style.color = even ? 'var(--wdi-teal)' : dev > 0 ? 'var(--wdi-mustard)' : 'var(--wdi-moon)';
    });
    // What the board shows, for a test that plays it by hand.
    const d = status.dataset;
    d.phase = k;
    d.strokesLeft = String(model.strokesLeft);
    d.even = String(model.evenCount);
    d.columns = String(n);
    d.set = String(model.setCount);
    d.timbers = String(pub.timbers);
    d.missed = String(model.missed);
    d.spares = String(model.sparesLeft);
    d.heaps = model.heaps.join(',');
    d.col = String(model.col);
    d.leave = String(model.leave);
    d.moves = String(model.moves);
    d.facing = String(model.facing);
    d.level = String(pub.level);
    d.tolerance = String(pub.tolerance);
    d.x = model.x.toFixed(3);
    d.lit = String(model.lit);
    d.spots = pub.spots.join(',');
    d.taken = model.taken.map((t) => (t ? '1' : '0')).join('');
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_RH);
    // The hearth: its back wall, and the floor the coals lie on.
    g.fillStyle = COLORS.slate;
    g.fillRect(BED_X - 6, 0, BED_W + 12, FLOOR_Y);
    g.fillStyle = COLORS.fog;
    g.fillRect(BED_X - 6, FLOOR_Y, BED_W + 12, 2);
    // The band of the line: a column whose top stands in it is even.
    const lineY = yOf(pub.level);
    const tol = pub.tolerance * UNIT;
    g.globalAlpha = 0.2;
    g.fillStyle = COLORS.teal;
    g.fillRect(BED_X - 6, lineY - tol, BED_W + 12, tol * 2);
    g.globalAlpha = 1;
    // The coals, a block for each, the crust teal where a column is even and lit where it is not.
    const sel = model.phase === 'level' && !model.done ? model.col : -1;
    for (let i = 0; i < n; i++) {
      const v = model.heaps[i]!;
      const x = Math.round(BED_X + i * colW) + 1;
      const w = Math.round(colW) - 2;
      const even = Math.abs(v - pub.level) <= pub.tolerance;
      const flash =
        !still &&
        model.lastPush !== null &&
        model.lastPush.to === i &&
        model.elapsed - model.lastPush.at < 0.35;
      for (let k = 0; k < v; k++) {
        const y = yOf(k + 1);
        // A coal the rake would drag now is lit up.
        const dragged = i === sel && k >= model.leave;
        g.fillStyle = dragged ? COLORS.lantern : flash ? COLORS.mustard : COLORS.blood;
        g.fillRect(x, y, w, UNIT - 1);
        if (!dragged) {
          g.fillStyle = COLORS.ink;
          g.fillRect(x + ((k * 5 + i * 3) % Math.max(1, w - 3)), y + 2, 2, 2);
        }
      }
      if (v > 0) {
        g.fillStyle = even ? COLORS.teal : COLORS.lantern;
        g.fillRect(x, yOf(v), w, 1);
      }
    }
    // The line itself, dashed across the whole hearth.
    g.fillStyle = COLORS.teal;
    for (let x = BED_X - 6; x < BED_X + BED_W + 6; x += 4) g.fillRect(x, lineY, 2, 1);
    if (model.phase === 'level' && !model.done) {
      // The rake: handle from above, the head across the column at the height it leaves, tines down, and the way.
      const cx = Math.round(BED_X + (model.col + 0.5) * colW);
      const half = Math.round(colW / 2) - 2;
      const hy = yOf(model.leave);
      g.fillStyle = COLORS.bone;
      g.fillRect(cx, 3, 1, Math.max(0, hy - 6));
      g.fillRect(cx - half, hy - 3, half * 2 + 1, 2);
      for (const dx of [-half, 0, half]) g.fillRect(cx + dx, hy - 1, 1, 2);
      // A chevron on the head's leading end: the coal goes this way.
      const tipX = cx + model.facing * (half + 3);
      g.fillStyle = COLORS.mustard;
      for (let s = 0; s < 3; s++) g.fillRect(tipX - model.facing * s, hy - 5 + s, 1, 6 - 2 * s);
    } else if (model.phase === 'set' || model.won) {
      // The glow along the flat bed, the billets that took, and the billet in the hand.
      const lit = model.lit;
      const pulse = still ? 0 : Math.round(Math.sin(model.elapsed * 5));
      pub.spots.forEach((sx, i) => {
        const w = Math.round(pub.spotHalf * 2 * BED_W);
        const x = Math.round(BED_X + sx * BED_W - w / 2);
        if (model.taken[i]) {
          g.fillStyle = COLORS.bone;
          g.fillRect(x - 1, lineY - BILLET_H - 1, w + 2, BILLET_H);
          g.fillStyle = COLORS.ink;
          g.fillRect(x - 1, lineY - 1, w + 2, 1);
          g.fillStyle = COLORS.lantern;
          const lick = still ? 0 : Math.round(Math.sin(model.elapsed * 9 + i * 2));
          g.fillRect(x + 2, lineY - BILLET_H - 4 - lick, 2, 3 + lick);
          g.fillRect(x + w - 4, lineY - BILLET_H - 3 + lick, 2, 2 - lick);
        } else {
          // A beam of light above the glow, so a spot reads from across the bed.
          g.globalAlpha = 0.22;
          g.fillStyle = COLORS.lantern;
          g.fillRect(x, lineY - 24, w, 20);
          g.globalAlpha = 1;
          g.fillStyle = COLORS.mustard;
          g.fillRect(x, lineY - 4 - pulse, w, 7 + pulse);
          g.fillStyle = COLORS.lantern;
          g.fillRect(x + 1, lineY - 3, w - 2, 5);
          if (i === lit) {
            g.strokeStyle = COLORS.teal;
            g.lineWidth = 1;
            g.strokeRect(x - 1.5, lineY - 6.5 - pulse, w + 3, 11 + pulse);
          }
        }
      });
      if (!model.done) {
        const bx = Math.round(BED_X + model.x * BED_W);
        const by = lineY - 22;
        g.fillStyle = COLORS.fog;
        for (let y = by + BILLET_H + 1; y < lineY - 5; y += 3) g.fillRect(bx, y, 1, 1);
        g.fillStyle = lit >= 0 ? COLORS.teal : COLORS.bone;
        g.fillRect(bx - BILLET_W / 2, by, BILLET_W, BILLET_H);
        g.fillStyle = COLORS.ink;
        g.fillRect(bx - BILLET_W / 2, by + BILLET_H, BILLET_W, 1);
      }
    }
    if (model.lastSet !== null && model.elapsed - model.lastSet.at < 0.45 && !still) {
      g.strokeStyle = model.lastSet.result === 'set' ? COLORS.teal : COLORS.blood;
      g.lineWidth = 1;
      g.strokeRect(BED_X - 5.5, 0.5, BED_W + 11, FLOOR_Y - 1);
    }
  };

  // ---- the board's own input: pointer and touch
  /** A pointer event in art pixels of this board's shorter picture. */
  const toArt = (e: PointerEvent): { x: number; y: number } => {
    const r = stage.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ART_W, y: ((e.clientY - r.top) / r.height) * ART_RH };
  };
  let pressed: { kind: RakePhase; col: number } | null = null;
  let fired = false;
  const pushNote = (r: PushResult): void => {
    if (r === 'nothing') say2(say('nothing'));
    else if (r === 'full') say2(say('full'));
    else if (r === 'edge') say2(say('edge'));
  };
  const setNote = (r: SetResult): void => {
    if (r === 'set') say2(model.won ? '' : say('placed'));
    else if (r === 'miss') say2(say('missed'));
  };
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (model.done) return;
    stage.canvas.setPointerCapture?.(e.pointerId);
    const p = toArt(e);
    fired = false;
    if (model.phase === 'level') {
      const c = colAt(p.x);
      if (c < 0 || c >= n) return;
      model.select(c);
      // The row pressed is where the rake cuts; above the column's top, or on a column at the line, it rides the line.
      const row = Math.round((FLOOR_Y - p.y) / UNIT);
      const top = model.heaps[c]!;
      if (top > pub.level && row < top) model.setLeave(row);
      pressed = { kind: 'level', col: c };
    } else {
      model.carry((p.x - BED_X) / BED_W);
      pressed = { kind: 'set', col: -1 };
    }
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    const p = toArt(e);
    if (pressed === null) {
      // A mouse hovering over the glows aims the billet before it is pressed; touch has no hover.
      if (model.phase === 'set' && e.pointerType === 'mouse') model.carry((p.x - BED_X) / BED_W);
      return;
    }
    if (pressed.kind === 'level' && model.phase === 'level' && !fired) {
      const c = colAt(p.x);
      if (c !== pressed.col && c >= 0 && c < n) {
        fired = true;
        pushNote(model.push(c > pressed.col ? 1 : -1));
      } else if (p.x < BED_X - 4 || p.x > BED_X + BED_W + 4) {
        // Slid off the end of the bed: that is the way too.
        fired = true;
        pushNote(model.push(p.x < BED_X ? -1 : 1));
      }
    } else if (pressed.kind === 'set' && model.phase === 'set') {
      model.carry((p.x - BED_X) / BED_W);
    }
  });
  const release = (e: PointerEvent, cancelled: boolean) => {
    if (pressed?.kind === 'set' && model.phase === 'set' && !cancelled) {
      model.carry((toArt(e).x - BED_X) / BED_W);
      setNote(model.drop());
    }
    pressed = null;
  };
  stage.canvas.addEventListener('pointerup', (e) => release(e, false));
  stage.canvas.addEventListener('pointercancel', (e) => release(e, true));

  // ---- the controls
  const actNow = () => {
    if (model.phase === 'level') pushNote(model.push());
    else setNote(model.drop());
  };
  act.addEventListener('click', actNow);
  turnBtn.addEventListener('click', () => model.turn());
  higherBtn.addEventListener('click', () => model.setLeave(model.leave + 1));
  lowerBtn.addEventListener('click', () => model.setLeave(model.leave - 1));
  restartBtn.addEventListener('click', () => model.restart());
  bLeftBtn.addEventListener('click', () => model.carry(model.x - SLIDE_STEP * 2));
  bRightBtn.addEventListener('click', () => model.carry(model.x + SLIDE_STEP * 2));
  nextBtn.addEventListener('click', () => model.jump(1));

  // Keys. The board's own controls keep Space and Enter on themselves; anything else on the dialog (Step away, Done)
  // keeps both too.
  const mine = new Set<EventTarget>([
    act,
    turnBtn,
    higherBtn,
    lowerBtn,
    restartBtn,
    bLeftBtn,
    bRightBtn,
    nextBtn,
  ]);
  const foreign = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && !mine.has(e.target) && e.target.closest('button, a, input') !== null;
  const keydown = (e: KeyboardEvent) => {
    if (foreign(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (model.done) return;
    const left = e.key === 'ArrowLeft';
    const right = e.key === 'ArrowRight';
    if (e.key === ' ' || e.key === 'Enter') {
      if (mine.has(e.target as EventTarget) && e.target !== act) return;
      e.preventDefault();
      if (!e.repeat) actNow();
    } else if (left || right) {
      e.preventDefault();
      const way = right ? 1 : -1;
      if (model.phase === 'level') {
        if (e.shiftKey) pushNote(model.push(way));
        else model.select(model.col + way, way);
      } else model.carry(model.x + way * (e.shiftKey ? SLIDE_BIG : SLIDE_STEP));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const up = e.key === 'ArrowUp';
      if (model.phase === 'level') model.setLeave(model.leave + (up ? 1 : -1));
      else model.jump(up ? -1 : 1);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      model.restart();
    }
  };
  const keyup = (e: KeyboardEvent) => {
    // Held back here too, or a focused control would take the Space as its own click.
    if ((e.key === ' ' || e.key === 'Enter') && !foreign(e)) e.preventDefault();
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);

  /** The board never moves under a pointer: the lines that change give their longest text the room first. */
  const reserve = (el: HTMLElement, texts: string[]): void => {
    el.style.minHeight = '0';
    let tallest = 0;
    for (const t of texts) {
      el.textContent = t;
      tallest = Math.max(tallest, el.offsetHeight);
    }
    el.style.minHeight = `${tallest}px`;
  };
  const tolLine0 = pub.tolerance > 0 ? fill(say('evenWithin'), { tol: pub.tolerance }) : say('evenExact');
  const reserveAll = (): void => {
    reserve(status, [
      fill(say('raking'), { col: n, leave: pub.depth, moves: pub.depth, way: say('way.right') }),
      fill(say('rakeNone'), { col: n }),
      fill(say('won'), { left: pub.strokes }),
      say('outOfStrokes'),
      say('outOfBillets'),
      say('missed'),
      say('onGlow'),
    ]);
    reserve(how, [`${say('how.level')} ${tolLine0}`, say('how.set')]);
    sync();
  };
  reserveAll();
  window.addEventListener('resize', reserveAll);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    model.tick(dt);
    draw();
    sync();
    if (model.done && !reported) {
      reported = true;
      hold = window.setTimeout(() => host.onDone(), model.won ? WON_HOLD_MS : LOST_HOLD_MS);
    }
  });
  draw();
  sync();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.lost,
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('resize', reserveAll);
      stage.destroy();
      for (const el of [wrap, hint, banner, status, raking, setting, hands, how]) el.remove();
    },
  };
};
