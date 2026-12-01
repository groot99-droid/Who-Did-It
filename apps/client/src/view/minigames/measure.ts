// The `measure` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `measure.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// A recipe card, a shelf of vessels, a pan balance and one each of a few weights. For every line of the card: take
// the vessel down, set the weights (left pan; a weight on the right pan, beside the powder, counts against it), hold
// to pour until the beam stands level, and tip the pan in. The record is every move with its time; the server
// replays it (`rules/minigames/measure.ts`). The remedies are invented: nothing here is a real drug or dose.
import type { MeasureAnswer, MeasurePublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop, type Rect } from './draw';

// The lines the board says. They are the widget's own until the coordinator moves them into `ui/copy/minigames.ts`.
const LINES = {
  need: '{n} of {doses}: {drams} of {jar}.',
  take: 'Take it down from the shelf.',
  weigh: 'Set the weights, then hold to pour.',
  pouring: 'Pouring...',
  short: 'Short. Pour on.',
  level: 'Level. Tip it in.',
  over: 'Too much. Empty the pan.',
  mixed: '{remedy}: mixed, and to the measure.',
  spoiled: 'Spoiled: that is not what the card asks.',
  late: 'Too slow. It has set.',
  empty: 'Empty',
  tip: 'Tip in',
  left: '{w} left',
  right: '{w} right',
  weightTitle: 'Weight of {w}: on the bench, on the left pan, or on the right pan beside the powder',
  keys: 'Space pours. Left and Right choose a vessel, 1 to {n} move a weight, Backspace empties, Enter tips in.',
} as const;

/** The moves of a record, as the rule numbers them (`MEASURE_OP`). */
const OP = { jar: 0, weight: 1, pour: 2, stop: 3, empty: 4, tip: 5 } as const;
/** The longest record the rule reads (`MAX_LIST`). */
const MAX_MOVES = 400;
/** A lost board holds this long before it reports, so the line can be read. */
const LOST_HOLD_MS = 900;
/** How many drams off level put the beam hard over. */
const FULL_TILT_DRAMS = 3;

export type MeasureOutcome = 'play' | 'mixed' | 'spoiled' | 'late';

/**
 * The board as the widget plays it. It repeats the rule's replay move for move, in the same arithmetic, as the
 * lock-pick's model repeats its rule (`@wdi/shared/rules` hands the widgets the kind's types only); `measure.test.ts`
 * plays boards through both and holds them to the same verdict. A move the bench does not allow is not recorded.
 */
export class MeasureModel {
  readonly log: number[][] = [];
  /** Seconds since the first tick. */
  elapsed = 0;
  outcome: MeasureOutcome = 'play';
  /** Lines of the card done. */
  dose = 0;
  /** The vessel in hand, or -1. */
  jar = -1;
  /** Where each weight is: 0 the bench, 1 the left pan, 2 the right pan with the powder. */
  readonly places: number[];
  /** The powder on the pan at the last stop, as a share of the pan. */
  private settled = 0;
  private pouringSince = -1;

  constructor(readonly pub: MeasurePublic) {
    this.places = pub.weights.map(() => 0);
  }

  get done(): boolean {
    return this.outcome !== 'play';
  }

  get won(): boolean {
    return this.outcome === 'mixed';
  }

  get pouring(): boolean {
    return this.pouringSince >= 0;
  }

  /** The line of the card in hand. */
  get need(): { jar: number; drams: number } {
    return this.pub.doses[Math.min(this.dose, this.pub.doses.length - 1)]!;
  }

  /** What the weights ask of the powder, in drams. */
  get net(): number {
    let net = 0;
    for (let i = 0; i < this.pub.weights.length; i++)
      net += this.places[i] === 1 ? this.pub.weights[i]! : this.places[i] === 2 ? -this.pub.weights[i]! : 0;
    return net;
  }

  private pouredAt(t: number): number {
    return this.pouringSince < 0
      ? this.settled
      : Math.min(1, this.settled + this.pub.ratePerS * Math.max(0, t - this.pouringSince));
  }

  /** The powder on the pan now, as a share of the pan. */
  get poured(): number {
    return this.pouredAt(this.elapsed);
  }

  /** How far the powder outweighs the weights, in shares of the pan: under 0 short, over 0 too much. */
  get off(): number {
    return this.poured - this.net / this.pub.capacity;
  }

  /** Whether the beam stands level with powder on the pan. */
  get level(): boolean {
    return this.poured > 0 && Math.abs(this.off) <= this.pub.toleranceFrac;
  }

  /** The beam's lean, -1 (the weights' pan down) to 1 (the powder's pan down). */
  get tilt(): number {
    const drams = this.off * this.pub.capacity;
    return Math.max(-1, Math.min(1, drams / FULL_TILT_DRAMS));
  }

  private move(op: number, a = 0, b = 0): boolean {
    if (this.done || this.log.length >= MAX_MOVES) return false;
    const t = this.elapsed;
    const p = this.pub;
    if (t > p.timeLimitS) {
      this.outcome = 'late';
      return false;
    }
    const pouring = this.pouring;
    switch (op) {
      case OP.jar:
        if (pouring || this.settled > 0 || !Number.isInteger(a) || a < 0 || a >= p.jars.length) return false;
        this.jar = a;
        break;
      case OP.weight:
        if (pouring || !Number.isInteger(a) || a < 0 || a >= p.weights.length) return false;
        if (b !== 0 && b !== 1 && b !== 2) return false;
        this.places[a] = b;
        break;
      case OP.pour:
        if (pouring || this.jar < 0) return false;
        this.pouringSince = t;
        break;
      case OP.stop:
        if (!pouring) return false;
        this.settled = this.pouredAt(t);
        this.pouringSince = -1;
        break;
      case OP.empty:
        if (pouring || this.settled <= 0) return false;
        this.settled = 0;
        break;
      case OP.tip: {
        if (pouring || !this.level) return false;
        const want = p.doses[this.dose]!;
        const right =
          this.jar === want.jar && Math.abs(this.settled - want.drams / p.capacity) <= p.toleranceFrac;
        this.settled = 0;
        this.jar = -1;
        if (!right) this.outcome = 'spoiled';
        else if (++this.dose >= p.doses.length) this.outcome = 'mixed';
        break;
      }
      default:
        return false;
    }
    this.log.push(op === OP.jar ? [t, op, a] : op === OP.weight ? [t, op, a, b] : [t, op]);
    return true;
  }

  takeJar(i: number): boolean {
    return i !== this.jar && this.move(OP.jar, i);
  }

  /** Puts weight `i` at `place`. */
  place(i: number, place: number): boolean {
    return this.places[i] !== place && this.move(OP.weight, i, place);
  }

  /** Moves weight `i` on: bench, left pan, right pan, bench. */
  cycle(i: number): boolean {
    return this.place(i, ((this.places[i] ?? 0) + 1) % 3);
  }

  pour(): boolean {
    return this.move(OP.pour);
  }

  stop(): boolean {
    return this.move(OP.stop);
  }

  empty(): boolean {
    return this.move(OP.empty);
  }

  tip(): boolean {
    return this.move(OP.tip);
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    if (this.elapsed > this.pub.timeLimitS) this.outcome = 'late';
    // A pan filled to the brim takes no more.
    else if (this.pouring && this.poured >= 1) this.stop();
  }

  answer(): MeasureAnswer {
    return { log: this.log.map((m) => [...m]) };
  }
}

/** The line the board says now. */
export function measureLine(m: MeasureModel): string {
  if (m.outcome !== 'play') return fill(LINES[m.outcome], { remedy: m.pub.remedy });
  const need = fill(LINES.need, {
    n: m.dose + 1,
    doses: m.pub.doses.length,
    drams: m.need.drams,
    jar: m.pub.jars[m.need.jar] ?? '',
  });
  const tol = m.pub.toleranceFrac;
  const what =
    m.jar < 0
      ? LINES.take
      : m.pouring
        ? LINES.pouring
        : m.poured <= 0
          ? LINES.weigh
          : m.off > tol
            ? LINES.over
            : m.off < -tol
              ? LINES.short
              : LINES.level;
  return `${need} ${what}`;
}

const ROW = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin:4px 0';
/** The board is tall with its three rows of controls: the picture is drawn a size down so all of it fits 720 px. */
const STAGE_W = 'min(100%, 320px)';

export const measureGame: MiniGameFactory = (host) => {
  const pub = host.pub as MeasurePublic;
  const model = new MeasureModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.measure;
  const piece = skin.pieces[0] ?? '';
  const still = reducedMotion();
  const stage = createStage(host.root);
  stage.canvas.style.width = STAGE_W;
  stage.canvas.style.display = 'block';
  stage.canvas.style.margin = '0 auto';
  const hint = h(
    'p',
    {
      class: 'wdi-hint',
      'data-testid': 'minigame-measure-hint',
      title: fill(LINES.keys, { n: pub.weights.length }),
    },
    fill(C['minigame.measure.hint'], { station: skin.station, piece }),
  );
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-measure-status', role: 'status' });
  const jarBtns = pub.jars.map((name, i) =>
    h(
      'button',
      { type: 'button', class: 'wdi-btn wdi-btn--sm', 'data-testid': `minigame-measure-jar-${i}` },
      name,
    ),
  );
  const weightBtns = pub.weights.map((w, i) =>
    h('button', {
      type: 'button',
      class: 'wdi-btn wdi-btn--sm',
      'data-testid': `minigame-measure-weight-${i}`,
      title: fill(LINES.weightTitle, { w }),
    }),
  );
  const pourBtn = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--sm wdi-btn--primary', 'data-testid': 'minigame-measure-act' },
    C['minigame.measure.act'],
  );
  pourBtn.style.touchAction = 'none';
  // The pour is the one control that is held: it has the row to itself, Empty and Tip in sit under it.
  pourBtn.style.flex = '1 0 100%';
  const emptyBtn = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--sm', 'data-testid': 'minigame-measure-empty' },
    LINES.empty,
  );
  const tipBtn = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--sm', 'data-testid': 'minigame-measure-tip' },
    LINES.tip,
  );
  const shelf = h('div', { style: ROW, 'data-testid': 'minigame-measure-jars' }, ...jarBtns);
  const bench = h('div', { style: ROW, 'data-testid': 'minigame-measure-weights' }, ...weightBtns);
  const hands = h('div', { style: ROW }, pourBtn, emptyBtn, tipBtn);
  host.root.append(hint, status, shelf, bench, hands);

  // The card on the left; the balance on the right, its weights' pan to the left and the powder's to the right.
  const card: Rect = { x: 2, y: 6, w: 58, h: 22 + pub.doses.length * 10 };
  const pivot = { x: 110, y: 24 };
  const ARM = 30;
  const PAN_W = 28;
  const HANG = 30;

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    g.fillStyle = COLORS.fog;
    g.fillRect(0, 0, ART_W * Math.max(0, 1 - model.elapsed / pub.timeLimitS), 2);

    // The recipe card: a line for each measure, struck through once tipped in.
    box(g, card, COLORS.bone, pub.remedy);
    g.font = '6px sans-serif';
    pub.doses.forEach((dose, i) => {
      const y = card.y + 22 + i * 10;
      if (i === model.dose && !model.done) {
        g.fillStyle = COLORS.mustard;
        g.fillRect(card.x + 1, y - 7, card.w - 2, 9);
      }
      g.fillStyle = COLORS.ink;
      g.fillText(`${dose.drams} ${pub.jars[dose.jar] ?? ''}`, card.x + 4, y, card.w - 8);
      if (i < model.dose) g.fillRect(card.x + 3, y - 3, card.w - 6, 1);
    });

    // The balance: the post, the beam leaning by how far the pans are off, a pan hung from each end.
    box(g, { x: pivot.x - 14, y: 78, w: 28, h: 5 }, COLORS.fog, '');
    g.fillStyle = COLORS.ink;
    g.fillRect(pivot.x - 1, pivot.y, 3, 54);
    const lean = model.tilt * 9;
    const ends = [
      { x: pivot.x - ARM, y: pivot.y - lean },
      { x: pivot.x + ARM, y: pivot.y + lean },
    ] as const;
    g.strokeStyle = COLORS.ink;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(ends[0].x, ends[0].y);
    g.lineTo(ends[1].x, ends[1].y);
    g.stroke();
    g.lineWidth = 1;
    // The tell at the pivot: lit when the beam stands level with powder on the pan.
    box(g, { x: pivot.x - 3, y: pivot.y - 9, w: 7, h: 7 }, model.level ? COLORS.teal : COLORS.fog);
    const pans = ends.map((e) => {
      const y = Math.round(e.y) + HANG;
      g.strokeStyle = COLORS.ink;
      g.beginPath();
      g.moveTo(e.x, e.y);
      g.lineTo(e.x - PAN_W / 2 + 1, y);
      g.moveTo(e.x, e.y);
      g.lineTo(e.x + PAN_W / 2 - 1, y);
      g.stroke();
      box(g, { x: e.x - PAN_W / 2, y, w: PAN_W, h: 3 }, COLORS.fog);
      return { x: e.x - PAN_W / 2, y };
    });
    // The powder, heaped by how much is on the pan.
    const heap = Math.round(model.poured * 22);
    if (heap > 0) {
      g.fillStyle = COLORS.bone;
      g.fillRect(pans[1]!.x + 2, pans[1]!.y - heap, 14, heap);
      g.strokeStyle = COLORS.ink;
      g.strokeRect(pans[1]!.x + 2.5, pans[1]!.y - heap + 0.5, 13, heap - 1);
    }
    // The weights: on the left pan in a row, on the right pan stacked beside the powder, or on the bench.
    const lefts = model.places.filter((at) => at === 1).length;
    let onLeft = 0;
    let onRight = 0;
    pub.weights.forEach((w, i) => {
      const at = model.places[i];
      const r: Rect =
        at === 1
          ? {
              x: pans[0]!.x + Math.floor((PAN_W - lefts * 9) / 2) + onLeft++ * 9,
              y: pans[0]!.y - 8,
              w: 9,
              h: 8,
            }
          : at === 2
            ? { x: pans[1]!.x + 18, y: pans[1]!.y - 8 - onRight++ * 8, w: 9, h: 8 }
            : { x: 66 + i * 12, y: 89, w: 10, h: 9 };
      box(g, r, COLORS.mustard);
      g.fillStyle = COLORS.ink;
      g.font = '6px sans-serif';
      g.fillText(String(w), r.x + (w >= 10 ? 1 : 3), r.y + 7);
    });
    // The vessel in hand, over the powder's pan; it tips while it pours.
    if (model.jar >= 0) {
      const jx = ART_W - 30;
      box(g, { x: jx, y: 3 + (model.pouring ? 2 : 0), w: 28, h: 10 }, COLORS.moon, pub.jars[model.jar]);
      if (model.pouring) {
        g.fillStyle = COLORS.bone;
        const drip = still ? 0 : Math.floor(model.elapsed * 12) % 2;
        for (let y = 15 + drip; y < pans[1]!.y - heap; y += 2) g.fillRect(jx + 6, y, 2, 1);
      }
    }
  };

  const tell = () => {
    const line = measureLine(model);
    if (status.textContent !== line) status.textContent = line;
    jarBtns.forEach((btn, i) => {
      btn.disabled = model.done || model.pouring || model.poured > 0;
      btn.setAttribute('aria-pressed', String(i === model.jar));
      btn.classList.toggle('wdi-btn--primary', i === model.jar);
    });
    weightBtns.forEach((btn, i) => {
      const w = pub.weights[i]!;
      const at = model.places[i];
      const label = at === 1 ? fill(LINES.left, { w }) : at === 2 ? fill(LINES.right, { w }) : String(w);
      if (btn.textContent !== label) btn.textContent = label;
      btn.disabled = model.done || model.pouring;
    });
    pourBtn.disabled = model.done || model.jar < 0;
    emptyBtn.disabled = model.done || model.pouring || model.poured <= 0;
    tipBtn.disabled = model.done || model.pouring || !model.level;
    // What the board shows, for a test that plays it by hand.
    const d = status.dataset;
    d.outcome = model.outcome;
    d.dose = String(model.dose);
    d.need = `${model.need.jar}:${model.need.drams}`;
    d.jar = String(model.jar);
    d.net = String(model.net);
    d.poured = model.poured.toFixed(4);
    d.off = model.off.toFixed(4);
    d.level = String(model.level);
    d.pouring = String(model.pouring);
  };

  // Whatever a move did, the controls and the line follow it.
  const after = (_moved: boolean): void => {
    draw();
    tell();
  };
  jarBtns.forEach((btn, i) => btn.addEventListener('click', () => after(model.takeJar(i))));
  weightBtns.forEach((btn, i) => btn.addEventListener('click', () => after(model.cycle(i))));
  emptyBtn.addEventListener('click', () => after(model.empty()));
  tipBtn.addEventListener('click', () => after(model.tip()));
  const press = (e: Event) => {
    e.preventDefault();
    after(model.pour());
  };
  const release = () => after(model.stop());
  for (const el of [pourBtn, stage.canvas]) {
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    // A touch the browser takes back stops the pour, as a lifted finger does.
    el.addEventListener('pointercancel', release);
  }

  // Keys. Space pours wherever the focus is on the board, so a hand that has just clicked a weight can pour at
  // once; Enter keeps its own meaning on a focused control and otherwise tips in. The dialog's own controls (Step
  // away, Done) keep both.
  const mine = new Set<EventTarget>([...jarBtns, ...weightBtns, pourBtn, emptyBtn, tipBtn]);
  const foreign = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && !mine.has(e.target) && e.target.closest('button, a, input') !== null;
  const keydown = (e: KeyboardEvent) => {
    if (foreign(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) after(model.pour());
    } else if (e.key === 'Enter') {
      if (mine.has(e.target as EventTarget) && e.target !== pourBtn) return;
      e.preventDefault();
      if (!e.repeat) after(model.tip());
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      after(model.empty());
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const n = pub.jars.length;
      const step = e.key === 'ArrowRight' ? 1 : -1;
      after(model.takeJar(model.jar < 0 ? (step > 0 ? 0 : n - 1) : (model.jar + step + n) % n));
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= pub.weights.length) {
      e.preventDefault();
      after(model.cycle(Number(e.key) - 1));
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if (e.key !== ' ' || foreign(e)) return;
    // Held back here too, or a focused control would take the Space as its own click.
    e.preventDefault();
    release();
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    model.tick(dt);
    draw();
    tell();
    if (model.done && !reported) {
      reported = true;
      if (model.won) host.onDone();
      else hold = window.setTimeout(() => host.onDone(), LOST_HOLD_MS);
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
      stage.destroy();
      hint.remove();
      shelf.remove();
      bench.remove();
      hands.remove();
      status.remove();
    },
  };
};
