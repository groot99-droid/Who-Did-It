// The `knead` widget (GDD 3.35, A620, reworked after the owner's play). BUILDER-OWNED: this file and `knead.test.ts`
// beside it belong to the kind's builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the
// rules every widget keeps (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare
// "done").
//
// The goal is written on the board and shown by a gauge that never leaves it: Smoothness, 0 to 100%. Each cycle is two
// beats, named by a step label. PUSH: hold (the button, Space or the dough itself) while a ring fills, and let go with
// the dot inside the green. FOLD: swipe the dough, press an arrow key or tap an arrow button the way the dough shows.
// A push in the green adds the full gain, one just off it adds a little, one far too soon or far too long tears the
// dough, and so does a fold the wrong way. The third tear spoils it. There is no clock: the pace is the player's.
import {
  kneadApply,
  kneadFold,
  kneadGain,
  kneadGrade,
  kneadSpoiled,
  kneadStart,
  kneadWon,
  kneadZone,
  type KneadAnswer,
  type KneadGrade,
  type KneadPublic,
  type KneadState,
} from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_H, ART_W, COLORS, box, createStage, loop } from './draw';

type Stroke = KneadAnswer['strokes'][number];

/** Where the play stands: the push to make, the push being held, the fold to make, or over. */
export type KneadPhase = 'push' | 'hold' | 'fold' | 'won' | 'spoiled';
/** What the last cycle came to. */
export type KneadResult = 'none' | KneadGrade | 'misfold';

/** A spoiled board holds this long before it reports, so the line can be read. */
const FAIL_HOLD_MS = 1500;
/** A drag on the dough shorter than this many art pixels is no fold. */
const SWIPE_PX = 6;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;
/** The board's rows span the dialog, whatever it centres. */
const FULL = 'justify-self:stretch;width:100%;box-sizing:border-box;';

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays and runs each
 * cycle through the rule's own `kneadApply`, so the board and the server can never disagree about a cycle.
 */
export class KneadModel {
  readonly strokes: Stroke[] = [];
  readonly state: KneadState = kneadStart();
  phase: KneadPhase = 'push';
  /** Seconds since the first tick. */
  elapsed = 0;
  last: KneadResult = 'none';
  /** What the last cycle added to the smoothness. */
  lastGain = 0;
  /** When `last` happened, for the board's flash. */
  lastAt = -Infinity;
  private pushFrom = 0;
  /** The push that waits for its fold: how long it was held and when it was let go. */
  private pending: { pushS: number; t: number; grade: KneadGrade } | null = null;
  private heldS = 0;

  constructor(readonly pub: KneadPublic) {}

  get smooth(): number {
    return this.state.smooth;
  }

  get tears(): number {
    return this.state.tears;
  }

  get won(): boolean {
    return kneadWon(this.pub, this.state);
  }

  get spoiled(): boolean {
    return kneadSpoiled(this.pub, this.state);
  }

  get done(): boolean {
    return this.won || this.spoiled;
  }

  /** Where this cycle's green zone starts and ends, as shares of the ring. */
  get zoneFrom(): number {
    return kneadZone(this.pub, this.state.n);
  }

  get zoneTo(): number {
    return this.zoneFrom + this.pub.zoneLen;
  }

  /** The way this cycle is folded (0 up, 1 right, 2 down, 3 left). */
  get foldWay(): number {
    return kneadFold(this.pub, this.state.n);
  }

  /** How long the dough has been held down: the push under the hand. */
  get held(): number {
    return this.phase === 'hold' ? this.elapsed - this.pushFrom : this.phase === 'fold' ? this.heldS : 0;
  }

  /** How full the ring is, 0 to 1. */
  get ring(): number {
    return Math.min(1, this.held / this.pub.ringS);
  }

  /** Whether letting go now would be a push in the green. */
  get ready(): boolean {
    return this.phase === 'hold' && kneadGrade(this.pub, this.state.n, Math.max(0.001, this.held)) === 'good';
  }

  private note(result: KneadResult, gain = 0): void {
    this.last = result;
    this.lastGain = gain;
    this.lastAt = this.elapsed;
  }

  /** The heel of the hand comes down. */
  press(): void {
    if (this.phase !== 'push') return;
    this.phase = 'hold';
    this.pushFrom = this.elapsed;
  }

  /** The hand lets go: the push is judged. A tear ends the cycle; any other push waits for its fold. */
  release(): KneadResult {
    if (this.phase !== 'hold') return 'none';
    const pushS = Math.min(this.pub.ringS, Math.max(0.001, round3(this.elapsed - this.pushFrom)));
    const t = round3(this.elapsed);
    const grade = kneadGrade(this.pub, this.state.n, pushS);
    if (grade === 'rushed' || grade === 'tough') {
      this.strokes.push({ t, pushS, fold: -1 });
      kneadApply(this.pub, this.state, pushS, -1);
      this.phase = this.done ? 'spoiled' : 'push';
      this.note(grade);
      return grade;
    }
    this.pending = { pushS, t, grade };
    this.heldS = pushS;
    this.phase = 'fold';
    return grade;
  }

  /** Folds the dough the way `way` (0 up, 1 right, 2 down, 3 left). Only the way the dough shows counts. */
  fold(way: number): KneadResult {
    if (this.phase !== 'fold' || this.pending === null) return 'none';
    const { pushS, t, grade } = this.pending;
    this.pending = null;
    this.strokes.push({ t, pushS, fold: way });
    const { foldOk } = kneadApply(this.pub, this.state, pushS, way);
    this.phase = this.won ? 'won' : this.spoiled ? 'spoiled' : 'push';
    if (!foldOk) {
      this.note('misfold');
      return 'misfold';
    }
    this.note(grade, kneadGain(this.pub, grade));
    return grade;
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    // A hand that holds to the end of the ring has held too long: it lets go by itself.
    if (this.phase === 'hold' && this.elapsed - this.pushFrom >= this.pub.ringS) this.release();
  }

  answer(): KneadAnswer {
    return { strokes: this.strokes.map((k) => ({ ...k })) };
  }
}

// The board in art pixels: the dough in the middle of the trough, the ring around it.
const CX = 80;
const CY = 50;
const R = 38;
const RX = 21;
const RY = 14;
/** Where the dough's lumps sit, as offsets from its middle and a radius; the first to smooth out is the last listed. */
const LUMPS: ReadonlyArray<readonly [number, number, number]> = [
  [-19, -6, 5],
  [-8, -13, 4],
  [11, -12, 5],
  [21, -2, 4],
  [17, 8, 5],
  [5, 14, 4],
  [-11, 11, 5],
  [-21, 4, 4],
  [-4, -3, 4],
  [9, 3, 4],
];
const WAYS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const WAY_NAME = ['up', 'right', 'down', 'left'] as const;
const WAY_GLYPH = ['↑', '→', '↓', '←'] as const;

const FLASH: Record<KneadResult, string> = {
  none: COLORS.fog,
  good: COLORS.teal,
  poor: COLORS.mustard,
  rushed: COLORS.blood,
  tough: COLORS.blood,
  misfold: COLORS.blood,
};

/** `a` mixed `t` of the way to `b`, both '#rrggbb'. */
function mix(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const part = (i: number) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t);
  return `#${[0, 1, 2].map((i) => part(i).toString(16).padStart(2, '0')).join('')}`;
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

/** The point on the ring `f` of the way round from the top, clockwise. */
const ringAt = (f: number, r = R): [number, number] => [
  Math.round(CX + r * Math.sin(f * Math.PI * 2)),
  Math.round(CY - r * Math.cos(f * Math.PI * 2)),
];

/** An arc of the ring from `a` to `b` (shares of the turn), as squares `w` wide. */
function arc(g: CanvasRenderingContext2D, a: number, b: number, w: number, color: string): void {
  g.fillStyle = color;
  const steps = Math.max(1, Math.ceil((b - a) * R * 6.5));
  const o = Math.floor(w / 2);
  for (let i = 0; i <= steps; i++) {
    const [x, y] = ringAt(a + ((b - a) * i) / steps);
    g.fillRect(x - o, y - o, w, w);
  }
}

/** A pixel arrow through (`x`, `y`) pointing `way`, `len` long and `w` thick. */
function arrow(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  way: number,
  len: number,
  w: number,
  color: string,
) {
  const [dx, dy] = WAYS[way]!;
  g.fillStyle = color;
  const half = Math.floor(len / 2);
  const head = Math.round(len * 0.45);
  for (let i = -half; i <= half; i++) {
    // Along the axis: the shaft up to the head, then a head that narrows to the tip.
    const across = i < half - head ? w : Math.max(1, Math.round((w * 2 + 2) * ((half - i + 1) / (head + 1))));
    const px = x + dx * i;
    const py = y + dy * i;
    if (dx !== 0) g.fillRect(px, py - Math.floor(across / 2), 1, across);
    else g.fillRect(px - Math.floor(across / 2), py, across, 1);
  }
}

export const kneadGame: MiniGameFactory = (host) => {
  const pub = host.pub as KneadPublic;
  const model = new KneadModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.knead;
  const still = reducedMotion();
  const wayName = (way: number): string => C[`minigame.knead.way.${WAY_NAME[way]!}` as MinigameCopyId];

  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-knead-hint', title: C['minigame.knead.keys'], style: FULL },
    fill(C['minigame.knead.hint'], {
      station: skin.station,
      piece: pieceAt(skin, 0),
      goal: pub.goal,
      spoil: pub.spoilAt,
    }),
  );

  // The meters: the smoothness gauge, always in view, and the tears the dough can bear.
  const gaugeFill = h('div', {
    style: `height:100%;width:0;background:${COLORS.teal};${still ? '' : 'transition:width .35s ease-out;'}`,
  });
  const gaugeText = h('span', {
    style: `position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:1.05rem;color:${COLORS.bone};text-shadow:0 0 3px ${COLORS.ink},0 0 3px ${COLORS.ink}`,
  });
  const gauge = h(
    'div',
    {
      role: 'progressbar',
      'aria-label': C['minigame.knead.smooth'],
      'aria-valuemin': 0,
      'aria-valuemax': pub.goal,
      'data-testid': 'minigame-knead-smooth',
      style: `position:relative;height:24px;border:2px solid ${COLORS.bone};background:${COLORS.slate};overflow:hidden`,
    },
    gaugeFill,
    gaugeText,
  );
  const tearPips = Array.from({ length: pub.spoilAt }, () =>
    h('span', {
      style: `display:inline-block;width:14px;height:14px;border:2px solid ${COLORS.bone};background:${COLORS.slate}`,
    }),
  );
  const tearText = h('span', { style: 'font-size:0.85rem' });
  const tearBox = h(
    'div',
    {
      'data-testid': 'minigame-knead-tears',
      style: 'display:flex;flex-direction:column;align-items:center;gap:3px;min-width:7.5rem',
    },
    tearText,
    h('span', { style: 'display:flex;gap:4px' }, ...tearPips),
  );
  const meters = h(
    'div',
    { style: `${FULL}display:flex;gap:12px;align-items:flex-end;margin:6px 0` },
    h(
      'div',
      { style: 'flex:1 1 auto;min-width:0' },
      h('div', { style: 'font-size:0.85rem;margin-bottom:2px' }, C['minigame.knead.smooth']),
      gauge,
    ),
    tearBox,
  );

  // The step: which beat this is, and what to do in it.
  const stepLabel = h('div', {
    'data-testid': 'minigame-knead-step',
    style: 'font-weight:800;font-size:1.3rem;letter-spacing:0.04em',
  });
  const guide = h('div', {
    'data-testid': 'minigame-knead-guide',
    style: 'font-size:0.95rem;min-height:2.6em',
  });
  const banner = h(
    'div',
    {
      style: `${FULL}padding:6px 10px;border-left:6px solid ${COLORS.mustard};background:${COLORS.slate};margin:4px 0`,
    },
    stepLabel,
    guide,
  );

  const stage = createStage(host.root);
  host.root.append(hint, meters, banner);
  host.root.append(stage.canvas);
  // Two screen pixels to an art pixel: crisp, and small enough for a phone.
  stage.canvas.style.width = 'min(100%, 320px)';
  stage.canvas.style.display = 'block';
  // The overlay lets no pointer through to what is not a control (`styles.css`): the dough has to take its own.
  stage.canvas.style.pointerEvents = 'auto';
  stage.canvas.style.margin = '4px auto';

  const act = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--primary',
      style: 'min-height:48px;flex:1 1 9rem;touch-action:none',
      'data-testid': 'minigame-knead-act',
    },
    C['minigame.knead.act'],
  );
  const foldBtns = WAY_NAME.map((_, way) =>
    h(
      'button',
      {
        type: 'button',
        class: 'wdi-btn',
        style: 'min-height:48px;min-width:48px;font-size:1.3rem;touch-action:manipulation',
        'aria-label': fill(C['minigame.knead.foldTitle'], { way: wayName(way) }),
        'data-testid': `minigame-knead-fold-${way}`,
      },
      WAY_GLYPH[way],
    ),
  );
  const hands = h(
    'div',
    { style: `${FULL}display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin:4px 0` },
    act,
    h('div', { style: 'display:flex;gap:6px' }, foldBtns[3]!, foldBtns[0]!, foldBtns[2]!, foldBtns[1]!),
  );
  const status = h('p', {
    class: 'wdi-hint',
    'data-testid': 'minigame-knead-status',
    role: 'status',
    style: `${FULL}min-height:2.6em`,
  });
  host.root.append(hands, status);

  const sync = () => {
    const smooth = Math.round(model.smooth);
    const pct = `${smooth}%`;
    if (gaugeText.textContent !== pct) gaugeText.textContent = pct;
    gaugeFill.style.width = `${Math.min(100, (model.smooth / pub.goal) * 100)}%`;
    gauge.setAttribute('aria-valuenow', String(smooth));
    gauge.setAttribute('aria-valuetext', pct);
    tearPips.forEach((pip, i) => {
      pip.style.background = i < model.tears ? COLORS.blood : COLORS.slate;
    });
    const tearLine = fill(C['minigame.knead.tears'], { tears: model.tears, spoil: pub.spoilAt });
    if (tearText.textContent !== tearLine) tearText.textContent = tearLine;

    const folding = model.phase === 'fold';
    const step = C[folding ? 'minigame.knead.stepFold' : 'minigame.knead.stepPush'];
    if (!model.done && stepLabel.textContent !== step) stepLabel.textContent = step;
    let say: string;
    if (model.done) say = '';
    else if (folding) say = fill(C['minigame.knead.guideFold'], { way: wayName(model.foldWay) });
    else if (model.phase === 'hold')
      say = C[model.ready ? 'minigame.knead.guideNow' : 'minigame.knead.guideHold'];
    else say = C['minigame.knead.guidePush'];
    if (model.won) stepLabel.textContent = C['minigame.knead.kneaded'];
    if (model.spoiled) stepLabel.textContent = fill(C['minigame.knead.torn'], { spoil: pub.spoilAt });
    if (guide.textContent !== say) guide.textContent = say;
    banner.style.borderLeftColor = folding ? COLORS.teal : model.done ? COLORS.fog : COLORS.mustard;

    // The last cycle's word, and the end's.
    let line = '';
    if (model.won) line = C['minigame.knead.kneaded'];
    else if (model.spoiled) line = fill(C['minigame.knead.torn'], { spoil: pub.spoilAt });
    else if (model.last !== 'none')
      line = fill(C[`minigame.knead.${model.last}` as MinigameCopyId], { gain: model.lastGain });
    if (status.textContent !== line) status.textContent = line;

    // The arrows work in the fold; the hold works while the dough waits for it.
    for (const btn of foldBtns) btn.disabled = !folding;
    act.disabled = model.done || folding;
    const d = status.dataset;
    const set = (key: string, value: string) => {
      if (d[key] !== value) d[key] = value;
    };
    set('phase', model.phase);
    set('smooth', String(model.smooth));
    set('tears', String(model.tears));
    set('cycle', String(model.state.n));
    set('ready', model.ready ? '1' : '0');
    set('zone', `${model.zoneFrom},${round3(model.zoneTo)}`);
    set('fold', String(model.foldWay));
    set('last', model.last);
    set('ring', model.ring.toFixed(3));
  };

  const draw = () => {
    const g = stage.ctx;
    const flashing = model.elapsed - model.lastAt < 0.5;
    const s = Math.min(1, model.smooth / pub.goal);
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    box(g, { x: 3, y: 3, w: ART_W - 6, h: ART_H - 6 }, COLORS.slate);

    const folding = model.phase === 'fold';
    if (!folding && !model.done) {
      // The ring: its track, the green, what is filled, and the dot at the head of the fill.
      arc(g, 0, 1, 4, COLORS.ink);
      arc(g, 0, 1, 2, COLORS.fog);
      const ready = model.ready;
      arc(g, model.zoneFrom, model.zoneTo, 5, COLORS.ink);
      arc(g, model.zoneFrom, model.zoneTo, 3, ready ? COLORS.lantern : COLORS.teal);
      if (model.ring > 0) arc(g, 0, model.ring, 2, COLORS.bone);
      if (model.phase === 'hold') {
        const [x, y] = ringAt(model.ring);
        g.fillStyle = COLORS.ink;
        g.fillRect(x - 3, y - 3, 7, 7);
        g.fillStyle = ready ? COLORS.lantern : COLORS.mustard;
        g.fillRect(x - 2, y - 2, 5, 5);
      } else {
        // At rest the dot waits at the top, where the ring starts.
        g.fillStyle = COLORS.ink;
        g.fillRect(CX - 3, CY - R - 3, 7, 7);
        g.fillStyle = COLORS.mustard;
        g.fillRect(CX - 2, CY - R - 2, 5, 5);
      }
    }

    // The dough: lumpy and dull when it is new, smooth and pale at the end; it squashes under the hand.
    const squash = Math.round(model.ring * 3);
    const shake =
      !still && flashing && (model.last === 'rushed' || model.last === 'tough' || model.last === 'misfold')
        ? Math.round(Math.sin(model.elapsed * 80) * 1.5)
        : 0;
    const body = mix(COLORS.fog, COLORS.bone, 0.55 + 0.45 * s);
    const cx = CX + shake;
    const cy = CY + squash;
    const lumps = Math.ceil((1 - s) * LUMPS.length - 1e-9);
    for (let i = 0; i < lumps; i++) {
      const [dx, dy, r] = LUMPS[LUMPS.length - 1 - i]!;
      blob(g, cx + dx, cy + dy, r + 1, r + 1, COLORS.ink);
    }
    blob(g, cx, cy, RX + 1 + squash, RY + 1 - squash, COLORS.ink);
    for (let i = 0; i < lumps; i++) {
      const [dx, dy, r] = LUMPS[LUMPS.length - 1 - i]!;
      blob(g, cx + dx, cy + dy, r, r, body);
    }
    blob(g, cx, cy, RX + squash, RY - squash, body);
    // Dimples where a lump still stands; a sheen once it is smooth.
    g.fillStyle = mix(COLORS.fog, COLORS.slate, 0.5);
    for (let i = 0; i < lumps; i++) {
      const [dx, dy] = LUMPS[LUMPS.length - 1 - i]!;
      g.fillRect(cx + dx - 1, cy + dy + 1, 3, 1);
    }
    if (s >= 0.7) {
      g.fillStyle = COLORS.bone;
      g.fillRect(cx - 12, cy - 8 + squash, 10, 1);
      g.fillRect(cx - 14, cy - 7 + squash, 2, 1);
    }
    // A rip for every tear.
    g.fillStyle = COLORS.blood;
    for (let i = 0; i < model.tears; i++) {
      const x = cx - 12 + i * 10;
      g.fillRect(x, cy + 1, 1, 3);
      g.fillRect(x + 1, cy + 3, 1, 3);
      g.fillRect(x + 2, cy + 1, 1, 3);
    }
    // Its face: eyes shut under the hand, crossed out when it is spoiled.
    g.fillStyle = COLORS.ink;
    if (model.spoiled) {
      for (const ex of [cx - 8, cx + 5]) {
        g.fillRect(ex, cy - 5, 1, 1);
        g.fillRect(ex + 2, cy - 5, 1, 1);
        g.fillRect(ex + 1, cy - 4, 1, 1);
        g.fillRect(ex, cy - 3, 1, 1);
        g.fillRect(ex + 2, cy - 3, 1, 1);
      }
    } else {
      const eyeH = model.phase === 'hold' ? 1 : 2;
      g.fillRect(cx - 7, cy - 4 + squash, 2, eyeH);
      g.fillRect(cx + 5, cy - 4 + squash, 2, eyeH);
      if (model.won) g.fillRect(cx - 3, cy - 1, 7, 1);
    }

    // The fold: one big arrow over the dough, the way to swipe.
    if (folding) {
      const way = model.foldWay;
      const nudge = still ? 0 : Math.round(Math.sin(model.elapsed * 6) * 2);
      const [dx, dy] = WAYS[way]!;
      const ax = CX + dx * (8 + nudge);
      const ay = CY + dy * (8 + nudge);
      arrow(g, ax, ay, way, 50, 6, COLORS.ink);
      arrow(g, ax, ay, way, 46, 4, COLORS.mustard);
    }

    // The last word of the hands: a frame the colour of what happened.
    if (flashing && model.last !== 'none') {
      g.strokeStyle = FLASH[model.last];
      g.lineWidth = 1;
      g.strokeRect(3.5, 3.5, ART_W - 7, ART_H - 7);
      g.strokeRect(4.5, 4.5, ART_W - 9, ART_H - 9);
    }
  };

  const show = () => {
    draw();
    sync();
  };
  const buzz = (result: KneadResult) => {
    if (result !== 'rushed' && result !== 'tough' && result !== 'misfold') return;
    try {
      navigator.vibrate?.(30);
    } catch {
      // No buzz is fine: the dough shows the rip.
    }
  };
  const letGo = () => {
    buzz(model.release());
    show();
  };
  const foldWay = (way: number) => {
    buzz(model.fold(way));
    show();
  };

  // The dough: a press is the push; while the dough waits for its fold, a swipe is the fold.
  let dragFrom: { x: number; y: number } | null = null;
  let pushedHere = false;
  const down = (e: PointerEvent) => {
    e.preventDefault();
    stage.canvas.setPointerCapture?.(e.pointerId);
    if (model.phase === 'fold') {
      dragFrom = stage.toArt(e);
      return;
    }
    if (model.phase !== 'push') return;
    pushedHere = true;
    model.press();
    show();
  };
  const up = (e: PointerEvent) => {
    if (pushedHere) {
      pushedHere = false;
      letGo();
    } else if (dragFrom !== null) {
      const p = stage.toArt(e);
      const dx = p.x - dragFrom.x;
      const dy = p.y - dragFrom.y;
      if (Math.hypot(dx, dy) >= SWIPE_PX)
        foldWay(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0);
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

  // The button: the heel of the hand.
  let pushedByAct = false;
  const actDown = (e: PointerEvent) => {
    e.preventDefault();
    act.setPointerCapture?.(e.pointerId);
    if (model.phase !== 'push') return;
    pushedByAct = true;
    model.press();
    show();
  };
  const actUp = () => {
    if (pushedByAct) letGo();
    pushedByAct = false;
  };
  act.addEventListener('pointerdown', actDown);
  act.addEventListener('pointerup', actUp);
  act.addEventListener('pointercancel', actUp);
  foldBtns.forEach((btn, way) => btn.addEventListener('click', () => foldWay(way)));

  // Space or Enter holds and lets go; the arrows fold. Never over another control: Step away and Done keep their keys.
  const elsewhere = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && e.target !== act && e.target.closest('button, a, input') !== null;
  const KEY_WAY: Record<string, number> = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };
  let pushedByKey = false;
  const keydown = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') {
      if (elsewhere(e)) return;
      e.preventDefault();
      if (!e.repeat && model.phase === 'push') {
        pushedByKey = true;
        model.press();
        show();
      }
    } else if (e.key in KEY_WAY) {
      if (e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      if (!e.repeat) foldWay(KEY_WAY[e.key]!);
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if ((e.key !== ' ' && e.key !== 'Enter') || elsewhere(e)) return;
    e.preventDefault();
    if (pushedByKey) letGo();
    pushedByKey = false;
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    const before = model.phase;
    model.tick(dt);
    show();
    if (before === 'hold' && model.phase !== 'hold') {
      // The ring ran out under a hand that held on: whatever is still down is let go.
      pushedHere = false;
      pushedByAct = false;
      pushedByKey = false;
    }
    if (model.done && !reported) {
      reported = true;
      if (model.won) host.onDone();
      else hold = window.setTimeout(() => host.onDone(), FAIL_HOLD_MS);
    }
  });
  show();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.spoiled,
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      stage.destroy();
      hint.remove();
      meters.remove();
      banner.remove();
      hands.remove();
      status.remove();
    },
  };
};
