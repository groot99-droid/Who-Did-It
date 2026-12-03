// The `knead` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `knead.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// Push and fold. Hold the dough (the board, the control or Space) and it stretches to one side; let go while the
// tongue's tip stands in the marked stretch, then fold the flap back over (a swipe on the board or an arrow key, the
// way opposite to the stretch). A push let go at once tears the dough.
import { foldBack, type KneadAnswer, type KneadPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop, type Rect } from './draw';

type Stroke = KneadAnswer['strokes'][number];

/** What the last thing the hands did came to. */
export type KneadResult = 'none' | 'tear' | 'short' | 'ready' | 'slack' | 'folded' | 'misfold';

/** A push held this long past its window goes slack by itself. */
const SLACK_AFTER_S = 0.8;
/** A spoiled board holds this long before it reports, so the dough can be seen before the dialog sends. */
const FAIL_HOLD_MS = 900;
/** A drag on the board shorter than this many art pixels is no fold. */
const SWIPE_PX = 6;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;
/** The way a flap stretched to `side` folds back (0 up, 1 right, 2 down, 3 left): the rule's own. */
export { foldBack };

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays and repeats
 * that replay (`kneadOutcome`) so the board knows when it is done.
 */
export class KneadModel {
  readonly strokes: Stroke[] = [];
  folded = 0;
  tears = 0;
  /** Seconds since the first tick. */
  elapsed = 0;
  pushing = false;
  /** A good push waits for its fold. */
  awaitingFold = false;
  last: KneadResult = 'none';
  /** When `last` happened, for the board's flash. */
  lastAt = -Infinity;
  private pushFrom = 0;
  /** How long the push that waits for its fold was held. */
  private heldS = 0;

  constructor(readonly pub: KneadPublic) {}

  private get index(): number {
    return Math.min(this.folded, this.pub.folds - 1);
  }

  /** The side this stroke stretches to. */
  get side(): number {
    return this.pub.sides[this.index]!;
  }

  /** Where this stroke's ready window opens and closes, in seconds of push. */
  get opens(): number {
    return this.pub.readyS[this.index]!;
  }

  get closes(): number {
    return this.opens + this.pub.readyLenS;
  }

  /** How long the dough has been stretched: the push under the hand, or the one that waits for its fold. */
  get held(): number {
    if (this.pushing) return this.elapsed - this.pushFrom;
    return this.awaitingFold ? this.heldS : 0;
  }

  /** Whether letting go now would be a good push. */
  get ready(): boolean {
    return this.pushing && this.held >= this.opens && this.held <= this.closes;
  }

  get kneaded(): boolean {
    return this.folded >= this.pub.folds;
  }

  get torn(): boolean {
    return this.tears > this.pub.maxTears;
  }

  get late(): boolean {
    return this.elapsed > this.pub.timeLimitS;
  }

  get done(): boolean {
    return this.kneaded || this.torn || this.late;
  }

  private note(result: KneadResult): KneadResult {
    this.last = result;
    this.lastAt = this.elapsed;
    return result;
  }

  /** The heel of the hand comes down. A flap left unfolded springs back: the stroke starts again. */
  press(): void {
    if (this.done || this.pushing) return;
    this.awaitingFold = false;
    this.pushing = true;
    this.pushFrom = this.elapsed;
  }

  /** The hand lets go: the push is recorded with its length. */
  release(): KneadResult {
    if (!this.pushing) return 'none';
    this.pushing = false;
    const pushS = Math.max(0.001, round3(this.elapsed - this.pushFrom));
    this.strokes.push({ t: round3(this.elapsed), pushS, fold: -1 });
    if (pushS < this.pub.tearBelowS) {
      this.tears += 1;
      return this.note('tear');
    }
    if (pushS < this.opens - 1e-9) return this.note('short');
    if (pushS > this.closes + 1e-9) return this.note('slack');
    this.awaitingFold = true;
    this.heldS = pushS;
    return this.note('ready');
  }

  /** Folds the flap the way `way` (0 up, 1 right, 2 down, 3 left). Only the way back over the dough counts. */
  fold(way: number): KneadResult {
    if (!this.awaitingFold || this.done) return 'none';
    this.awaitingFold = false;
    this.strokes[this.strokes.length - 1]!.fold = way;
    if (way !== foldBack(this.side)) return this.note('misfold');
    this.folded += 1;
    return this.note('folded');
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    if (this.pushing && (this.held > this.closes + SLACK_AFTER_S || this.late)) this.release();
  }

  answer(): KneadAnswer {
    return { strokes: this.strokes.map((k) => ({ ...k })) };
  }
}

// The board in art pixels: the dough in the middle of the trough, a lane to each side for the stretch.
const CX = 80;
const CY = 48;
const RX = 13;
const RY = 9;
const LANE_H = 54;
const LANE_V = 30;

const laneLen = (side: number): number => (side % 2 === 1 ? LANE_H : LANE_V);

/** The stretch of lane `side` from `a` to `b` pixels out of the dough, `w` wide. */
function laneRect(side: number, a: number, b: number, w: number): Rect {
  const len = Math.max(0, Math.round(b) - Math.round(a));
  const from = Math.round(a);
  switch (side) {
    case 0:
      return { x: CX - w / 2, y: CY - RY - from - len, w, h: len };
    case 2:
      return { x: CX - w / 2, y: CY + RY + from, w, h: len };
    case 1:
      return { x: CX + RX + from, y: CY - w / 2, w: len, h: w };
    default:
      return { x: CX - RX - from - len, y: CY - w / 2, w: len, h: w };
  }
}

/** A pixel ellipse, one row at a time. */
function blob(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
): void {
  g.fillStyle = color;
  for (let y = -ry; y <= ry; y++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
    if (half > 0) g.fillRect(cx - half, cy + y, half * 2, 1);
  }
}

const FLASH: Record<KneadResult, string> = {
  none: COLORS.fog,
  ready: COLORS.teal,
  folded: COLORS.teal,
  tear: COLORS.blood,
  short: COLORS.mustard,
  slack: COLORS.mustard,
  misfold: COLORS.mustard,
};

export const kneadGame: MiniGameFactory = (host) => {
  const pub = host.pub as KneadPublic;
  const model = new KneadModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.knead;
  const still = reducedMotion();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-knead-hint' },
    fill(C['minigame.knead.hint'], { station: skin.station, piece: pieceAt(skin, 0) }),
  );
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-knead-status', role: 'status' });
  const act = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--primary',
      style: 'min-height:48px;min-width:10rem;touch-action:none',
      'data-testid': 'minigame-knead-act',
    },
    C['minigame.knead.act'],
  );
  host.root.append(hint, status, act);
  /** The longest push the lanes show, in seconds. */
  const shownS = Math.max(...pub.readyS) + pub.readyLenS + 0.3;

  const sync = () => {
    const phase = model.kneaded
      ? 'kneaded'
      : model.torn
        ? 'torn'
        : model.late
          ? 'late'
          : model.pushing
            ? 'held'
            : model.awaitingFold
              ? 'fold'
              : 'push';
    const text = fill(
      C[
        phase === 'kneaded' || phase === 'torn' || phase === 'late'
          ? (`minigame.knead.${phase}` as MinigameCopyId)
          : phase === 'fold'
            ? 'minigame.knead.fold'
            : 'minigame.knead.progress'
      ],
      { folded: model.folded, folds: pub.folds },
    );
    if (status.textContent !== text) status.textContent = text;
    const set = (key: string, value: string) => {
      if (status.dataset[key] !== value) status.dataset[key] = value;
    };
    set('phase', phase);
    set('side', String(model.side));
    set('ready', model.ready ? '1' : '0');
    set('tears', String(model.tears));
    set('last', model.last);
  };

  const draw = () => {
    const g = stage.ctx;
    const side = model.side;
    const flashing = model.elapsed - model.lastAt < 0.45;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    // The trough: a board with a rim.
    box(g, { x: 6, y: 8, w: ART_W - 12, h: 80 }, COLORS.slate);
    box(g, { x: 8, y: 10, w: 34, h: 11 }, COLORS.fog, skin.station);
    // The clock along the top: what is left of the board's time.
    const left = Math.max(0, 1 - model.elapsed / pub.timeLimitS);
    g.fillStyle = left < 0.25 ? COLORS.mustard : COLORS.fog;
    g.fillRect(6, 3, Math.round((ART_W - 12) * left), 2);
    // The lane of this stroke: too quick, the ready stretch, and the dough's tongue reaching along it.
    const len = laneLen(side);
    const at = (s: number) => Math.min(len, (s / shownS) * len);
    g.fillStyle = COLORS.ink;
    const lane = laneRect(side, 0, len, 12);
    g.fillRect(lane.x, lane.y, lane.w, lane.h);
    g.fillStyle = COLORS.blood;
    const quick = laneRect(side, 0, at(pub.tearBelowS), 12);
    g.fillRect(quick.x, quick.y, quick.w, quick.h);
    g.fillStyle = model.ready || model.awaitingFold ? COLORS.teal : COLORS.moon;
    const band = laneRect(side, at(model.opens), at(model.closes), 12);
    g.fillRect(band.x, band.y, band.w, band.h);
    const reach = at(model.held);
    if (reach > 0) {
      const tongue = laneRect(side, -2, reach, 8);
      g.fillStyle = COLORS.ink;
      g.fillRect(tongue.x - 1, tongue.y - 1, tongue.w + 2, tongue.h + 2);
      g.fillStyle = COLORS.bone;
      g.fillRect(tongue.x, tongue.y, tongue.w, tongue.h);
    }
    // The dough: it squashes under the hand, and shivers at a tear unless motion is reduced.
    const squash = model.pushing ? 1 : 0;
    const shake =
      !still && flashing && model.last === 'tear' ? Math.round(Math.sin(model.elapsed * 80) * 1.5) : 0;
    blob(g, CX + shake, CY + squash, RX + 1 + squash, RY + 1 - squash, COLORS.ink);
    blob(g, CX + shake, CY + squash, RX + squash, RY - squash, COLORS.bone);
    // A crease for every fold made, a rip for every tear.
    g.fillStyle = COLORS.fog;
    for (let i = 0; i < model.folded; i++)
      g.fillRect(CX - 9 + (i % 4) * 5, CY - 5 + Math.floor(i / 4) * 5, 3, 1);
    g.fillStyle = COLORS.blood;
    for (let i = 0; i < model.tears; i++) {
      const x = CX - 6 + i * 6 + shake;
      g.fillRect(x, CY + 2, 1, 3);
      g.fillRect(x + 1, CY + 4, 1, 3);
      g.fillRect(x + 2, CY + 2, 1, 3);
    }
    // Its face: eyes shut under the hand, crossed out when it is spoiled.
    g.fillStyle = COLORS.ink;
    if (model.torn) {
      for (const ex of [CX - 5, CX + 3]) {
        g.fillRect(ex + shake, CY - 4, 1, 1);
        g.fillRect(ex + 2 + shake, CY - 4, 1, 1);
        g.fillRect(ex + 1 + shake, CY - 3, 1, 1);
        g.fillRect(ex + shake, CY - 2, 1, 1);
        g.fillRect(ex + 2 + shake, CY - 2, 1, 1);
      }
    } else {
      const eyeH = model.pushing ? 1 : 2;
      g.fillRect(CX - 4 + shake, CY - 3 + squash, 2, eyeH);
      g.fillRect(CX + 3 + shake, CY - 3 + squash, 2, eyeH);
    }
    // The fold: chevrons from the tongue's tip back to the dough.
    if (model.awaitingFold) {
      g.fillStyle = COLORS.mustard;
      const drift = still ? 0.5 : (model.elapsed * 1.5) % 1;
      for (let i = 0; i < 3; i++) {
        const d = Math.max(0, (reach - 2) * (1 - (i + drift) / 3));
        const dot = laneRect(side, d, d + 2, 4);
        g.fillRect(dot.x, dot.y, dot.w, dot.h);
      }
    }
    // The last word of the hands: a frame the colour of what happened.
    if (flashing && model.last !== 'none') {
      g.strokeStyle = FLASH[model.last];
      g.lineWidth = 1;
      g.strokeRect(6.5, 8.5, ART_W - 13, 79);
    }
    // The tally: a mark for each fold, and the tears the dough can bear.
    for (let i = 0; i < pub.folds; i++)
      box(g, { x: 8 + i * 9, y: 91, w: 7, h: 7 }, i < model.folded ? COLORS.teal : COLORS.fog);
    for (let i = 0; i <= pub.maxTears; i++)
      box(g, { x: ART_W - 15 - i * 9, y: 91, w: 7, h: 7 }, i < model.tears ? COLORS.blood : COLORS.slate);
    sync();
  };

  const buzz = (result: KneadResult) => {
    if (result !== 'tear') return;
    try {
      navigator.vibrate?.(30);
    } catch {
      // No buzz is fine: the dough shows the rip.
    }
  };
  const letGo = () => buzz(model.release());

  // The board: a press is a push; while a flap waits, a drag is the fold.
  let dragFrom: { x: number; y: number } | null = null;
  let pushedHere = false;
  const down = (e: PointerEvent) => {
    e.preventDefault();
    stage.canvas.setPointerCapture?.(e.pointerId);
    if (model.awaitingFold) {
      dragFrom = stage.toArt(e);
      return;
    }
    pushedHere = true;
    model.press();
  };
  const up = (e: PointerEvent) => {
    if (pushedHere) {
      pushedHere = false;
      letGo();
    } else if (dragFrom !== null) {
      const p = stage.toArt(e);
      const dx = p.x - dragFrom.x;
      const dy = p.y - dragFrom.y;
      if (Math.hypot(dx, dy) >= SWIPE_PX) {
        model.fold(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0);
      }
    }
    dragFrom = null;
  };
  const cancel = () => {
    if (pushedHere) letGo();
    pushedHere = false;
    dragFrom = null;
  };
  stage.canvas.addEventListener('pointerdown', down);
  stage.canvas.addEventListener('pointerup', up);
  stage.canvas.addEventListener('pointercancel', cancel);

  // The control: the heel of the hand.
  let pushedByAct = false;
  const actDown = (e: PointerEvent) => {
    e.preventDefault();
    act.setPointerCapture?.(e.pointerId);
    pushedByAct = true;
    model.press();
  };
  const actUp = () => {
    if (pushedByAct) letGo();
    pushedByAct = false;
  };
  act.addEventListener('pointerdown', actDown);
  act.addEventListener('pointerup', actUp);
  act.addEventListener('pointercancel', actUp);

  const WAYS: Record<string, number> = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };
  let pushedByKey = false;
  const keydown = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) {
        pushedByKey = true;
        model.press();
      }
    } else if (e.key in WAYS) {
      e.preventDefault();
      if (!e.repeat) model.fold(WAYS[e.key]!);
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (pushedByKey) letGo();
    pushedByKey = false;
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
      if (model.kneaded) host.onDone();
      else hold = window.setTimeout(() => host.onDone(), FAIL_HOLD_MS);
    }
  });
  draw();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.done && !model.kneaded,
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
