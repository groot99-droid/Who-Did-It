// The `well` widget (GDD 3.35, A200, A620; docs/round8/stations.md 4). BUILDER-OWNED: this file and `well.test.ts`
// beside it belong to the kind's builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2
// the rules every widget keeps (touch at 1280x720 and on a phone, reduced motion: no spin, a settle).
//
// A SERVED kind: the server rolled the band when the board opened and keeps it. The widget is the owner's "luck
// meter on drop of a coin": the coin is carried from the hand to the well's mouth and let go (or dropped with the
// one control), it falls, and the needle swings over the five bands, drawn as wide as the server's shares. The swing
// tells nothing: the widget knows no band until the server's word comes back through `reveal`, and only then does the
// needle settle, on that band. It never rolls or guesses anything.
//
// When the record is sent: at the drop (`moves: [0]`), with the tick that follows it. The coin is paid there and the
// server's word comes back while the needle still swings; the widget keeps it to itself until `spinS` is up (the
// settle is the last `SETTLE_S` of it) and asks the dialog to hold its last line as long (`endHoldMs`), so the
// needle always finishes. Stepping away after the drop changes nothing: the coin is spent and what the band gave has
// landed. Reduced motion: no fall and no swing; the record goes at once and the needle fades in on its band.
import { WELL_BANDS, type WellAnswer, type WellBand, type WellPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { STATION_COPY } from '../../ui/copy/stations';
import { h } from '../../ui/dom';
import type { MiniGameFactory, MiniGameEnd } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop } from './draw';

/** The coin's fall, the needle's last swing onto its band, and one sweep of the dial and back, in seconds. */
export const FALL_S = 0.45;
export const SETTLE_S = 0.6;
const SWEEP_S = 0.9;
/** With no word from the server this long after the record went (a short purse is refused), the coin is back in hand. */
export const NO_WORD_S = 4;
/** Reduced motion: how long the needle takes to fade in on its band. */
const FADE_S = 0.4;

export type WellPhase = 'hand' | 'fall' | 'spin' | 'settle' | 'rest';

/** One band of the dial: its share of the half circle, from `from` to `to` (0 the left end, 1 the right). */
export interface WellArc {
  band: WellBand;
  chance: number;
  from: number;
  to: number;
}

const isBand = (v: unknown): v is WellBand => (WELL_BANDS as readonly unknown[]).includes(v);

/** The record the widget has sent, what the server has told it, and where the coin and the needle are. */
export class WellModel {
  moves: number[] = [];
  last: MiniGameEnd | null = null;
  phase: WellPhase = 'hand';
  /** The band the server named; null until it has. */
  band: WellBand | null = null;
  readonly arcs: WellArc[];
  /** Seconds since the coin was let go, and since the phase began. */
  private sinceDrop = 0;
  private inPhase = 0;
  private sentAt = -1;
  private settleFrom = 0;
  /** The server has spoken and the needle has not settled yet: it swings on until the spin is up. */
  private toSettle = false;

  constructor(
    readonly pub: WellPublic,
    /** Reduced motion: no fall, no swing. */
    readonly still = false,
  ) {
    const total = pub.bands.reduce((a, b) => a + b.chance, 0) || 1;
    let edge = 0;
    this.arcs = pub.bands.map((b) => {
      const from = edge;
      edge += b.chance / total;
      return { band: b.band, chance: b.chance, from, to: edge };
    });
  }

  get sent(): boolean {
    return this.moves.length > 0;
  }

  /** Whether the coin is still in hand, so it can be dropped. */
  get canDrop(): boolean {
    return this.phase === 'hand' && this.last?.done !== true;
  }

  /** How far the coin has fallen, 0 to 1. */
  get fall(): number {
    return this.phase === 'hand' ? 0 : this.still ? 1 : Math.min(1, this.sinceDrop / FALL_S);
  }

  /** Where the needle rests for a band: the middle of its arc; the dial's left end with no band. */
  restOf(band: WellBand | null): number {
    const arc = this.arcs.find((a) => a.band === band);
    return arc ? (arc.from + arc.to) / 2 : 0;
  }

  /** The needle's place on the dial, 0 to 1. It sweeps while it spins and eases onto its band when told. */
  get needle(): number {
    if (this.phase === 'spin') return 0.5 - 0.5 * Math.cos((2 * Math.PI * this.inPhase) / SWEEP_S);
    if (this.phase === 'settle') {
      const k = Math.min(1, this.inPhase / SETTLE_S);
      const ease = 1 - (1 - k) ** 3;
      // One small overshoot that dies as the needle arrives.
      const wobble = Math.sin(k * Math.PI * 2) * (1 - k) * 0.04;
      return this.settleFrom + (this.restOf(this.band) - this.settleFrom) * ease + wobble;
    }
    if (this.phase === 'rest') return this.restOf(this.band);
    return 0;
  }

  /** How solid the needle is drawn: under reduced motion it is absent until told, then fades in. */
  get needleAlpha(): number {
    if (!this.still) return 1;
    return this.phase === 'rest' ? Math.min(1, this.inPhase / FADE_S) : 0;
  }

  /** The whole record (the drop), marked as sent. */
  act(): WellAnswer {
    this.moves = [0];
    this.sentAt = this.sinceDrop;
    return this.answer();
  }

  /** When the needle starts its settle, in seconds after the drop: the spin is `spinS` long with the settle in it. */
  private get settleAt(): number {
    return Math.max(FALL_S, this.pub.spinS - SETTLE_S);
  }

  /**
   * How long until the needle rests on the band the server named, in seconds: what the dialog holds its last line
   * for. Zero before the word and once the needle is down.
   */
  get restInS(): number {
    if (this.last?.done !== true) return 0;
    if (this.phase === 'rest') return this.still ? Math.max(0, FADE_S - this.inPhase) : 0;
    if (this.phase === 'settle') return Math.max(0, SETTLE_S - this.inPhase);
    return Math.max(0, this.settleAt - this.sinceDrop) + SETTLE_S;
  }

  private settle(): void {
    this.toSettle = false;
    this.settleFrom = this.phase === 'spin' ? this.needle : 0;
    this.phase = 'settle';
    this.inPhase = 0;
  }

  /** The coin is let go over the well. Returns the record when it goes out at once (reduced motion). */
  drop(): WellAnswer | null {
    if (!this.canDrop) return null;
    this.sinceDrop = 0;
    this.inPhase = 0;
    this.phase = this.still ? 'spin' : 'fall';
    return this.still ? this.act() : null;
  }

  /** Advances the clock. Returns the record on the tick it is due to go out, once: the first after the drop. */
  tick(dt: number): WellAnswer | null {
    if (this.phase === 'hand') return null;
    const due = this.sent ? null : this.act();
    this.sinceDrop += dt;
    this.inPhase += dt;
    if (this.phase === 'fall' && this.sinceDrop >= FALL_S) {
      this.phase = 'spin';
      this.inPhase = this.sinceDrop - FALL_S;
    }
    if (this.phase === 'settle' && this.inPhase >= SETTLE_S) {
      this.phase = 'rest';
      this.inPhase -= SETTLE_S;
    }
    if (this.toSettle && this.phase === 'spin' && this.sinceDrop >= this.settleAt) this.settle();
    if (this.phase === 'spin') {
      // No word: the coin was not taken. It is back in hand and may be dropped again.
      if (this.sent && this.last === null && this.sinceDrop - this.sentAt >= NO_WORD_S) {
        this.phase = 'hand';
        this.moves = [];
        this.sentAt = -1;
      }
    }
    return due;
  }

  /** The server's word. Only a `done` word names the band; the needle then settles on it. */
  reveal(end: MiniGameEnd): void {
    this.last = end;
    if (!end.done) return;
    const band = (end.reveal as { band?: unknown } | null | undefined)?.band;
    this.band = isBand(band) ? band : null;
    if (this.still || this.phase === 'hand') {
      this.phase = 'rest';
      this.inPhase = 0;
    } else if (this.phase === 'spin' && this.sinceDrop >= this.settleAt) this.settle();
    // The coin still falls, or the needle has swing left: the word waits for the spin to be up.
    else this.toSettle = true;
  }

  answer(): WellAnswer {
    return { moves: [...this.moves] };
  }
}

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Each band's colour on the dial and its mark, a 5 by 5 pictograph (rows of bits, the left pixel the high bit). */
const BAND_LOOK: Record<WellBand, { colour: string; mark: readonly number[] }> = {
  // A horseshoe.
  luck: { colour: COLORS.teal, mark: [0b10001, 0b10001, 0b10001, 0b11011, 0b01110] },
  // A coin.
  coinBack: { colour: COLORS.mustard, mark: [0b01110, 0b10001, 0b10101, 0b10001, 0b01110] },
  // A cut stone.
  rareItem: { colour: COLORS.moon, mark: [0b00100, 0b01110, 0b11111, 0b01110, 0b00100] },
  // A drop of water.
  nothing: { colour: COLORS.fog, mark: [0b00100, 0b00100, 0b01110, 0b11111, 0b01110] },
  // An eye: somebody saw.
  loitering: { colour: COLORS.magenta, mark: [0b00000, 0b01110, 0b10101, 0b01110, 0b00000] },
};

export const wellGame: MiniGameFactory = (host) => {
  const pub = host.pub as WellPublic;
  const model = new WellModel(pub, reducedMotion());
  const skin = host.skin ?? DEFAULT_SKINS.well;
  const stage = createStage(host.root);
  stage.canvas.dataset.testid = 'minigame-well-board';
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-well-hint' },
    fill(C['minigame.well.hint'], { price: pub.price }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-well-act' },
    C['minigame.well.act'],
  );
  act.style.minHeight = '48px';
  act.style.minWidth = '50%';
  const told = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-well-told', role: 'status' });
  // The five bands in words: each one's share and its short name (the line the seat reads is the dialog's).
  const rows = new Map<WellBand, HTMLElement>();
  const legend = h('ul', { class: 'wdi-hint', 'data-testid': 'minigame-well-bands' });
  Object.assign(legend.style, {
    listStyle: 'none',
    margin: '0',
    padding: '0',
    display: 'grid',
    gap: '2px',
    textAlign: 'left',
  });
  for (const arc of model.arcs) {
    const swatch = h('span', { 'aria-hidden': 'true' });
    Object.assign(swatch.style, {
      display: 'inline-block',
      width: '0.75em',
      height: '0.75em',
      marginRight: '0.5em',
      background: BAND_LOOK[arc.band].colour,
    });
    const row = h(
      'li',
      { 'data-testid': `minigame-well-band-${arc.band}` },
      swatch,
      `${Math.round(arc.chance * 100)}% ${STATION_COPY[`well.band.${arc.band}`]}`,
    );
    rows.set(arc.band, row);
    legend.append(row);
  }
  host.root.append(hint, act, told, legend);

  // The well on the left, the dial on the right. Art pixels.
  const HAND = { x: 14, y: 12 };
  const MOUTH = { x: 38, y: 62, rx: 21, ry: 6 };
  /** Let go inside this and the coin drops: between the posts, from the beam down to the water. */
  const OVER = { x: 14, y: 20, w: 48, h: 56 };
  const DIAL = { x: 113, y: 76, r: 42, inner: 14 };
  const GRAB = 14;
  const coin = { ...HAND };
  let carried: number | null = null;
  let letGoAt = { ...HAND };
  const over = () =>
    coin.x >= OVER.x && coin.x <= OVER.x + OVER.w && coin.y >= OVER.y && coin.y <= OVER.y + OVER.h;

  const angleOf = (p: number) => Math.PI + p * Math.PI;
  const ellipse = (
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    colour: string,
  ) => {
    g.fillStyle = colour;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  };

  const wordOf = (won: boolean): string => C[won ? 'minigame.well.won' : 'minigame.well.lost'];
  const draw = () => {
    const g = stage.ctx;
    g.globalAlpha = 1;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);

    // The well: posts and beam, the stone ring, the dark water.
    g.fillStyle = COLORS.ink;
    g.fillRect(15, 20, 3, 44);
    g.fillRect(58, 20, 3, 44);
    g.fillRect(11, 17, 54, 4);
    box(g, { x: 14, y: 62, w: 48, h: 30 }, COLORS.fog, skin.station);
    ellipse(g, MOUTH.x, MOUTH.y, MOUTH.rx + 3, MOUTH.ry + 2, COLORS.bone);
    ellipse(g, MOUTH.x, MOUTH.y, MOUTH.rx, MOUTH.ry, COLORS.ink);
    if (carried !== null && over()) {
      g.strokeStyle = COLORS.lantern;
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(MOUTH.x, MOUTH.y, MOUTH.rx, MOUTH.ry, 0, 0, Math.PI * 2);
      g.stroke();
    }
    // The hand: where the coin waits.
    box(g, { x: 2, y: 2, w: 24, h: 20 }, COLORS.slate, '');

    // The coin: in hand, carried, or falling into the dark; then the rings it leaves.
    const fall = model.fall;
    if (model.phase === 'hand') {
      if (carried === null) Object.assign(coin, HAND);
      drawCoin(g, coin.x, coin.y, 4);
    } else if (fall < 1) {
      const y = letGoAt.y + (MOUTH.y - letGoAt.y) * fall * fall;
      const x = letGoAt.x + (MOUTH.x - letGoAt.x) * fall;
      drawCoin(g, x, y, 4 - 2 * fall);
    } else if (model.phase === 'spin' && !model.still) {
      g.strokeStyle = COLORS.moon;
      g.lineWidth = 1;
      const ring = (model.needle * 3) % 1;
      g.globalAlpha = 1 - ring;
      g.beginPath();
      g.ellipse(MOUTH.x, MOUTH.y, 3 + ring * (MOUTH.rx - 5), 1 + ring * (MOUTH.ry - 2), 0, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
    }

    // The dial: five bands as wide as their shares, each with its mark; the band told stands out.
    const told_ = model.phase === 'rest' ? model.band : null;
    for (const arc of model.arcs) {
      const look = BAND_LOOK[arc.band];
      g.globalAlpha = told_ !== null && told_ !== arc.band ? 0.35 : 1;
      g.fillStyle = look.colour;
      g.beginPath();
      g.moveTo(DIAL.x, DIAL.y);
      g.arc(DIAL.x, DIAL.y, DIAL.r, angleOf(arc.from), angleOf(arc.to));
      g.closePath();
      g.fill();
      g.strokeStyle = COLORS.ink;
      g.lineWidth = 1;
      g.stroke();
      const mid = angleOf((arc.from + arc.to) / 2);
      const mx = Math.round(DIAL.x + Math.cos(mid) * (DIAL.r - 9)) - 2;
      const my = Math.round(DIAL.y + Math.sin(mid) * (DIAL.r - 9)) - 2;
      g.fillStyle = COLORS.ink;
      look.mark.forEach((bits, row) => {
        for (let col = 0; col < 5; col++) if (bits & (1 << (4 - col))) g.fillRect(mx + col, my + row, 1, 1);
      });
    }
    g.globalAlpha = 1;
    g.fillStyle = COLORS.slate;
    g.beginPath();
    g.arc(DIAL.x, DIAL.y, DIAL.inner, Math.PI, Math.PI * 2);
    g.fill();
    g.fillStyle = COLORS.ink;
    g.fillRect(DIAL.x - DIAL.r - 2, DIAL.y, DIAL.r * 2 + 4, 3);

    // The needle.
    const alpha = model.needleAlpha;
    if (alpha > 0) {
      const a = angleOf(Math.max(0, Math.min(1, model.needle)));
      const tip = { x: DIAL.x + Math.cos(a) * (DIAL.r - 3), y: DIAL.y + Math.sin(a) * (DIAL.r - 3) };
      g.globalAlpha = alpha;
      g.lineCap = 'butt';
      g.strokeStyle = COLORS.ink;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(DIAL.x, DIAL.y);
      g.lineTo(tip.x, tip.y);
      g.stroke();
      g.strokeStyle = COLORS.bone;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(DIAL.x, DIAL.y);
      g.lineTo(tip.x, tip.y);
      g.stroke();
      g.globalAlpha = 1;
    }
    ellipse(g, DIAL.x, DIAL.y, 4, 4, COLORS.ink);

    stage.canvas.dataset.phase = model.phase;
    if (told_ !== null) stage.canvas.dataset.band = told_;
    // The widget's own last line waits for the needle too.
    const word = model.phase === 'rest' && model.last?.done === true ? wordOf(model.last.won) : '';
    if (told.textContent !== word) told.textContent = word;
    for (const [band, row] of rows) {
      const on = told_ === band;
      row.dataset.on = String(on);
      row.style.fontWeight = on ? '700' : '';
      row.style.opacity = told_ !== null && !on ? '0.5' : '';
    }
    act.disabled = !model.canDrop;
  };

  function drawCoin(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ellipse(g, Math.round(x), Math.round(y), r + 1, r + 1, COLORS.ink);
    ellipse(g, Math.round(x), Math.round(y), r, r, COLORS.mustard);
    g.fillStyle = COLORS.bone;
    g.fillRect(Math.round(x) - 1, Math.round(y) - 2, 1, 1);
  }

  const send = (answer: WellAnswer | null) => {
    if (answer !== null) host.submit?.(answer);
  };
  /** The coin leaves the hand at `from`. */
  const letGo = (from: { x: number; y: number }) => {
    if (!model.canDrop) return;
    letGoAt = { ...from };
    navigator.vibrate?.(15);
    send(model.drop());
  };

  // The coin is carried by a drag and dropped by letting go over the well; let go anywhere else, it is back in hand.
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!model.canDrop || carried !== null) return;
    const p = stage.toArt(e);
    if (Math.hypot(p.x - HAND.x, p.y - HAND.y) > GRAB) return;
    carried = e.pointerId;
    Object.assign(coin, p);
    stage.canvas.setPointerCapture?.(e.pointerId);
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== carried) return;
    const p = stage.toArt(e);
    coin.x = Math.max(0, Math.min(ART_W, p.x));
    coin.y = Math.max(0, Math.min(ART_H, p.y));
  });
  stage.canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== carried) return;
    carried = null;
    if (over()) letGo(coin);
  });
  const lose = (e: PointerEvent) => {
    if (e.pointerId === carried) carried = null;
  };
  stage.canvas.addEventListener('pointercancel', lose);
  stage.canvas.addEventListener('lostpointercapture', lose);
  // The one control: the coin goes over the lip from above the well.
  const fromAbove = () => letGo({ x: MOUTH.x, y: OVER.y + 8 });
  act.addEventListener('click', fromAbove);
  // Space and Enter drop it too, wherever the focus is, except on another control (Step away keeps its own keys).
  const keydown = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (
      e.target !== act &&
      e.target instanceof Element &&
      e.target.closest('button, a, input, select, textarea')
    )
      return;
    e.preventDefault();
    if (!e.repeat) fromAbove();
  };
  window.addEventListener('keydown', keydown);

  // The spin is `spinS` by the clock on the wall, however slowly the frames come (`loop` caps a frame's step).
  let then = performance.now();
  const halt = loop(() => {
    const now = performance.now();
    send(model.tick(Math.max(0, (now - then) / 1000)));
    then = now;
    draw();
  });
  draw();
  return {
    answer: () => model.answer(),
    reveal(end) {
      model.reveal(end);
      draw();
    },
    // The dialog keeps the server's last line back until the needle is down.
    endHoldMs: () => Math.ceil(model.restInS * 1000),
    destroy() {
      halt();
      window.removeEventListener('keydown', keydown);
      stage.destroy();
      hint.remove();
      act.remove();
      told.remove();
      legend.remove();
    },
  };
};
