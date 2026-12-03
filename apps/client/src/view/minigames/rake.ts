// The `rake` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `rake.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// Rake and set. First the bed: drag the rake across the heaps (or the arrow keys: left and right move it a heap, up
// and down lift and lower the head); whatever stands above the head is dragged onto the next heap, until every heap
// lies in the marked level. Then the billets: carry each one over the bed and let it go on the glow, which breathes
// along the bed (a drag and a release, or left and right and Space).
import { bedFlat, glowStartAt, rakeStroke, type RakeAnswer, type RakePublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop } from './draw';

type Stroke = RakeAnswer['strokes'][number];
type Drop = RakeAnswer['drops'][number];

export type RakePhase = 'rake' | 'set';
export type DropResult = 'none' | 'wait' | 'set' | 'miss';

/** How far a key lifts or lowers the rake's head, and carries a billet along the bed. */
const LIFT_STEP = 0.03;
const CARRY_STEP = 0.03;
/** A lost board holds this long before it reports, so the hearth can be seen before the dialog sends. */
const FAIL_HOLD_MS = 900;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** Where the glow's band starts at `t` seconds: the rule's own curve. */
export { glowStartAt };

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays and repeats
 * that replay (`rakeOutcome`) stroke by stroke, so the bed on the screen is the bed the server will find.
 */
export class RakeModel {
  readonly heaps: number[];
  readonly strokes: Stroke[] = [];
  readonly drops: Drop[] = [];
  /** Where each billet that took lies, 0 to 1 along the bed. */
  readonly placed: number[] = [];
  missed = 0;
  /** Seconds since the first tick. */
  elapsed = 0;
  /** The rake: the heap its head stands over and the head's height. It starts clear of every heap. */
  col = 0;
  head = 1;
  /** The way the control sweeps the rake next: 1 right, -1 left. */
  facing = 1;
  /** The billet in the hand: its middle, 0 to 1 along the bed. */
  x = 0.5;
  lastDrop: DropResult = 'none';
  lastDropAt = -Infinity;

  constructor(readonly pub: RakePublic) {
    this.heaps = [...pub.heaps];
  }

  get flat(): boolean {
    return bedFlat(this.heaps, this.pub.level, this.pub.flatTolerance);
  }

  get phase(): RakePhase {
    return this.flat ? 'set' : 'rake';
  }

  get won(): boolean {
    return this.placed.length >= this.pub.timbers;
  }

  get spent(): boolean {
    return this.missed > this.pub.spares;
  }

  get late(): boolean {
    return this.elapsed > this.pub.timeLimitS;
  }

  /** The rake has been worked past what the server reads and the bed is still uneven. */
  get worn(): boolean {
    return !this.flat && this.strokes.length >= this.pub.maxStrokes;
  }

  get done(): boolean {
    return this.won || this.spent || this.late || this.worn;
  }

  /** Where the glow's band starts now. */
  get glow(): number {
    return glowStartAt(this.pub, this.elapsed);
  }

  /** Sets the rake down over a heap without raking (a pointer coming down). */
  place(col: number, head: number): void {
    if (this.done || this.phase !== 'rake') return;
    this.col = Math.min(this.heaps.length - 1, Math.max(0, Math.round(col)));
    this.head = round3(clamp01(head));
  }

  setHead(head: number): void {
    if (this.done || this.phase !== 'rake') return;
    this.head = round3(clamp01(head));
  }

  lift(by: number): void {
    this.setHead(this.head + by);
  }

  /** Draws the rake to heap `col`, one heap at a time: each step drags what stands above the head along. */
  moveTo(col: number): void {
    const to = Math.min(this.heaps.length - 1, Math.max(0, Math.round(col)));
    while (this.col !== to && !this.done && this.phase === 'rake') {
      const next = this.col + Math.sign(to - this.col);
      if (rakeStroke(this.heaps, this.col, next, this.head) > 0) {
        this.strokes.push({ t: round3(this.elapsed), from: this.col, to: next, h: this.head });
      }
      this.facing = Math.sign(to - this.col);
      this.col = next;
    }
  }

  /** The control's stroke: one heap on, turning round at the end of the bed. */
  sweep(): void {
    if (this.col + this.facing < 0 || this.col + this.facing >= this.heaps.length) this.facing = -this.facing;
    this.moveTo(this.col + this.facing);
  }

  /** Carries the billet in the hand to `x`. */
  carry(x: number): void {
    if (this.done || this.phase !== 'set') return;
    this.x = round3(clamp01(x));
  }

  /** Lets the billet go where it is: it takes on the glow and is spent off it. */
  drop(): DropResult {
    if (this.done || this.phase !== 'set') return 'none';
    const t = round3(this.elapsed);
    if (t - this.lastDropAt < this.pub.dropGapS) return 'wait';
    this.lastDropAt = t;
    this.drops.push({ t, x: this.x });
    const g = glowStartAt(this.pub, t);
    if (this.x >= g && this.x <= g + this.pub.glowFrac) {
      this.placed.push(this.x);
      return (this.lastDrop = 'set');
    }
    this.missed += 1;
    return (this.lastDrop = 'miss');
  }

  tick(dt: number): void {
    if (!this.done) this.elapsed += dt;
  }

  answer(): RakeAnswer {
    return { strokes: this.strokes.map((k) => ({ ...k })), drops: this.drops.map((p) => ({ ...p })) };
  }
}

// The hearth in art pixels: the bed runs from BED_X for BED_W, its floor at FLOOR_Y, a full heap DEPTH high.
const BED_X = 16;
const BED_W = 128;
const FLOOR_Y = 88;
const DEPTH = 50;
const BILLET_W = 12;
const BILLET_H = 5;

export const rakeGame: MiniGameFactory = (host) => {
  const pub = host.pub as RakePublic;
  const model = new RakeModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.rake;
  const still = reducedMotion();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-rake-hint' },
    fill(C['minigame.rake.hint'], { station: skin.station, piece: pieceAt(skin, 0) }),
  );
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-rake-status', role: 'status' });
  const act = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--primary',
      style: 'min-height:48px;min-width:10rem',
      'data-testid': 'minigame-rake-act',
    },
    C['minigame.rake.act'],
  );
  host.root.append(hint, status, act);
  const n = pub.heaps.length;
  const colW = BED_W / n;
  const yOf = (v: number) => Math.round(FLOOR_Y - Math.min(1.1, v) * DEPTH);
  const levelY = yOf(pub.level);
  /** Where the billet in the hand hangs, in art pixels above the bed; a pointer carries it lower. */
  let carryY = levelY - 20;

  const sync = () => {
    const phase = model.won
      ? 'won'
      : model.spent
        ? 'spent'
        : model.late
          ? 'late'
          : model.worn
            ? 'worn'
            : model.phase;
    const text = fill(
      C[
        phase === 'rake'
          ? 'minigame.rake.raking'
          : phase === 'set'
            ? 'minigame.rake.progress'
            : (`minigame.rake.${phase}` as MinigameCopyId)
      ],
      {
        set: model.placed.length,
        timbers: pub.timbers,
        spare: Math.max(0, pub.spares - model.missed),
      },
    );
    if (status.textContent !== text) status.textContent = text;
    const set = (key: string, value: string) => {
      if (status.dataset[key] !== value) status.dataset[key] = value;
    };
    set('phase', phase);
    set('missed', String(model.missed));
    set('glow', model.glow.toFixed(3));
    set('heaps', model.heaps.map((v) => v.toFixed(3)).join(','));
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    // The hearth's mouth and its name.
    box(g, { x: BED_X - 6, y: 26, w: BED_W + 12, h: FLOOR_Y - 22 }, COLORS.slate);
    box(g, { x: BED_X - 6, y: 8, w: 40, h: 11 }, COLORS.fog, skin.station);
    const left = Math.max(0, 1 - model.elapsed / pub.timeLimitS);
    g.fillStyle = left < 0.25 ? COLORS.mustard : COLORS.fog;
    g.fillRect(BED_X - 6, 3, Math.round((BED_W + 12) * left), 2);
    // The level the bed is raked to, as wide as a heap may stray from it.
    const tol = Math.max(1, Math.round(pub.flatTolerance * DEPTH));
    g.globalAlpha = 0.3;
    g.fillStyle = COLORS.teal;
    g.fillRect(BED_X - 6, levelY - tol, BED_W + 12, tol * 2);
    g.globalAlpha = 1;
    // The heaps: coal with a lit crust, teal where a heap lies level.
    for (let i = 0; i < n; i++) {
      const v = model.heaps[i]!;
      const x = Math.round(BED_X + i * colW) + 1;
      const w = Math.round(colW) - 2;
      const y = yOf(v);
      g.fillStyle = COLORS.blood;
      g.fillRect(x, y, w, FLOOR_Y - y);
      g.fillStyle = COLORS.ink;
      for (let k = 0; k < 6; k++)
        g.fillRect(x + ((k * 7 + i * 3) % Math.max(1, w - 2)), y + 3 + ((k * 5) % 9), 2, 2);
      g.fillStyle = Math.abs(v - pub.level) <= pub.flatTolerance + 1e-9 ? COLORS.teal : COLORS.lantern;
      g.fillRect(x, y, w, 2);
    }
    if (model.phase === 'rake') {
      // The rake: its handle from above, its head with three tines at the height it rides.
      const x = Math.round(BED_X + (model.col + 0.5) * colW);
      const y = yOf(model.head);
      const half = Math.round(colW / 2) - 3;
      g.fillStyle = COLORS.bone;
      g.fillRect(x, 20, 1, Math.max(0, y - 22));
      g.fillRect(x - half, y - 2, half * 2 + 1, 2);
      for (const dx of [-half, 0, half]) g.fillRect(x + dx, y, 1, 2);
    } else {
      // The glow breathing along the flat bed, the billets that took, and the one in the hand.
      const gx = Math.round(BED_X + model.glow * BED_W);
      const gw = Math.round(pub.glowFrac * BED_W);
      const pulse = still ? 0 : Math.round(Math.sin(model.elapsed * 5));
      g.fillStyle = COLORS.mustard;
      g.fillRect(gx, levelY - 3 - pulse, gw, 5 + pulse);
      g.fillStyle = COLORS.lantern;
      g.fillRect(gx + 2, levelY - 2, gw - 4, 3);
      for (const [i, px] of model.placed.entries()) {
        const x = Math.round(BED_X + px * BED_W - BILLET_W / 2);
        box(g, { x, y: levelY - BILLET_H - 2, w: BILLET_W, h: BILLET_H }, COLORS.bone);
        const lick = still ? 0 : Math.round(Math.sin(model.elapsed * 9 + i * 2));
        g.fillStyle = COLORS.lantern;
        g.fillRect(x + 2, levelY - BILLET_H - 5 - lick, 2, 3 + lick);
        g.fillRect(x + 7, levelY - BILLET_H - 4 + lick, 2, 2 - lick);
      }
      if (!model.done) {
        const x = Math.round(BED_X + model.x * BED_W);
        g.fillStyle = COLORS.fog;
        for (let y = carryY + BILLET_H + 1; y < levelY - 3; y += 3) g.fillRect(x, y, 1, 1);
        box(g, { x: x - BILLET_W / 2, y: carryY, w: BILLET_W, h: BILLET_H }, COLORS.bone);
      }
    }
    // The stack: the billets still to set, and the spares a miss spends.
    const toSet = pub.timbers - model.placed.length - (model.phase === 'set' && !model.done ? 1 : 0);
    for (let i = 0; i < toSet; i++) box(g, { x: 62 + i * 14, y: 9, w: BILLET_W, h: BILLET_H }, COLORS.bone);
    for (let i = 0; i < pub.spares; i++)
      box(
        g,
        { x: ART_W - 22 - i * 14, y: 9, w: BILLET_W, h: BILLET_H },
        i < model.missed ? COLORS.ink : COLORS.fog,
      );
    if (model.elapsed - model.lastDropAt < 0.45 && model.lastDrop !== 'none') {
      g.strokeStyle = model.lastDrop === 'set' ? COLORS.teal : COLORS.mustard;
      g.lineWidth = 1;
      g.strokeRect(BED_X - 5.5, 26.5, BED_W + 11, FLOOR_Y - 23);
    }
    sync();
  };

  const colAt = (x: number) => Math.floor((x - BED_X) / colW);
  const headAt = (y: number) => (FLOOR_Y - y) / DEPTH;
  let dragging: RakePhase | null = null;
  const follow = (e: PointerEvent) => {
    const p = stage.toArt(e);
    if (dragging === 'rake') {
      model.setHead(headAt(p.y));
      model.moveTo(colAt(p.x));
    } else if (dragging === 'set') {
      model.carry((p.x - BED_X) / BED_W);
      carryY = Math.round(Math.min(levelY - BILLET_H - 3, Math.max(8, p.y - BILLET_H)));
    }
  };
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (model.done) return;
    stage.canvas.setPointerCapture?.(e.pointerId);
    dragging = model.phase;
    const p = stage.toArt(e);
    if (dragging === 'rake') model.place(colAt(p.x), headAt(p.y));
    else follow(e);
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    // A drag that levelled the bed ends there: the billets want a touch of their own.
    if (dragging !== null && dragging === model.phase) follow(e);
  });
  stage.canvas.addEventListener('pointerup', (e) => {
    if (dragging === 'set' && model.phase === 'set') {
      follow(e);
      model.drop();
      carryY = levelY - 20;
    }
    dragging = null;
  });
  stage.canvas.addEventListener('pointercancel', () => {
    dragging = null;
    carryY = levelY - 20;
  });

  /** The control, and Space: a stroke of the rake while the bed is uneven, then the billet let go. */
  const actNow = () => {
    if (model.phase === 'rake') model.sweep();
    else model.drop();
  };
  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    actNow();
  });
  const keydown = (e: KeyboardEvent) => {
    const raking = model.phase === 'rake';
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) actNow();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const way = e.key === 'ArrowRight' ? 1 : -1;
      if (raking) model.moveTo(model.col + way);
      else model.carry(model.x + way * CARRY_STEP);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (raking) model.lift(e.key === 'ArrowUp' ? LIFT_STEP : -LIFT_STEP);
      else if (e.key === 'ArrowDown' && !e.repeat) model.drop();
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') e.preventDefault();
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    model.tick(dt);
    draw();
    if (model.done && !reported) {
      reported = true;
      if (model.won) host.onDone();
      else hold = window.setTimeout(() => host.onDone(), FAIL_HOLD_MS);
    }
  });
  draw();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.done && !model.won,
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      stage.destroy();
      hint.remove();
      status.remove();
      act.remove();
    },
  };
};
