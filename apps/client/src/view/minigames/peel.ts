// The `peel` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `peel.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// A row of ovens, one loaf for each, and one peel. Tap an oven and the peel walks there (the walk takes real time,
// longer the farther it goes) and sets a loaf in it, where a meter beside the oven starts to climb: pale, then the
// golden band, then dark, then burnt. Tap the ovens one after another to set the whole row, then tap the first one to
// walk back, stand at it and press Pull (Space, Enter, the button, or a tap on the oven) while the meter stands in the
// golden band, nearest its middle line for the best grade. Then the next, and so on. A loaf that burns loses the batch.
// Keys: left and right queue the next oven along, 1 to 5 queue an oven, Space or Enter pulls. The record is every
// act of the peel with its time; the server replays it (`rules/minigames/peel.ts`).
import {
  loafState,
  peelAct,
  peelAge,
  peelAverage,
  peelStart,
  type LoafState,
  type PeelAct,
  type PeelAnswer,
  type PeelPublic,
  type PeelResult,
  type PeelState,
} from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop } from './draw';

export type { LoafState };
/** What the peel's last act came to, for the line the board says. */
export type PeelLast = 'none' | 'set' | 'pull' | 'raw' | 'busy' | 'burnt';

/** The board holds this long after a finish before it reports, so the result can be read. */
const WIN_HOLD_MS = 1500;
const FAIL_HOLD_MS = 2400;
/** The most ovens a tap may queue ahead. */
const ROUTE_MAX = 12;

const ceil3 = (x: number): number => Math.ceil(x * 1000 - 1e-9) / 1000;

/** What a loaf is at an age in oven-seconds: the rule's own reading. */
export { loafState };

/**
 * The board as the widget plays it: built from the server's `public`, every act of the peel goes through the rule's
 * own `peelAct` at the model's clock, so the batch on the screen is the batch the server will find. A move the oven
 * will not allow (a loaf not yet golden) is not recorded.
 */
export class PeelModel {
  readonly st: PeelState;
  readonly acts: PeelAct[] = [];
  /** The peel's place along the row in ovens: a whole number when it stands at one. */
  pos = 0;
  /**
   * The ovens the peel is on its way to, in order. Arriving at an empty one sets a loaf in it and goes on; at a baking
   * one it waits for the Pull, and goes on when the loaf is out.
   */
  route: number[] = [];
  /** Seconds since the first tick. */
  elapsed = 0;
  last: PeelLast = 'none';
  lastAt = -Infinity;
  /** The oven the last act was at, and what a pull was graded. */
  lastSlot = -1;
  lastGrade = 0;
  /** How old each pulled loaf was when it came out, in oven-seconds, for the drawing. */
  readonly pulledAge: number[];
  /** The oven that burnt, or -1. */
  burntSlot = -1;
  /** The oven whose loaf the peel came to and waits at for the Pull, or -1. */
  waitAt = -1;

  constructor(readonly pub: PeelPublic) {
    this.st = peelStart(pub);
    this.pulledAge = pub.heats.map(() => 0);
  }

  get won(): boolean {
    return this.st.outcome === 'baked';
  }

  get spoiled(): boolean {
    return this.st.outcome === 'spoiled';
  }

  /** Every loaf out and none burnt, but the grades fell short of the pass mark. */
  get weak(): boolean {
    return this.st.outcome === 'weak';
  }

  get late(): boolean {
    return this.elapsed > this.pub.timeLimitS;
  }

  get done(): boolean {
    return this.st.outcome !== 'play' || this.late;
  }

  get set(): number {
    return this.st.set;
  }

  get pulled(): number {
    return this.st.pulled;
  }

  /** The average grade over the whole row, the pulled loaves' grades over every oven. */
  get average(): number {
    return Math.round(peelAverage(this.pub, this.st));
  }

  /** The oven the peel stands at, or null while it is walking. */
  get standing(): number | null {
    return Number.isInteger(this.pos) ? this.pos : null;
  }

  /** Whether the peel stands at a loaf it came to, waiting for the Pull. */
  get holding(): boolean {
    const slot = this.standing;
    return slot !== null && slot === this.waitAt && this.st.fate[slot] === 1;
  }

  /** Whether the peel stands at a loaf with nothing queued in front of it, or came to it and waits: the Pull is wanted. */
  get atLoaf(): boolean {
    const slot = this.standing;
    return slot !== null && this.st.fate[slot] === 1 && (this.route.length === 0 || this.holding);
  }

  /** Whether the peel is on its way somewhere. */
  get walking(): boolean {
    return this.route.length > 0 && !this.holding;
  }

  /** The age of the loaf at `slot` in oven-seconds at time `t`; 0 for an oven with none baking. */
  age(slot: number, t = this.elapsed): number {
    return peelAge(this.pub, this.st, slot, t);
  }

  state(slot: number): LoafState | 'empty' | 'pulled' {
    const fate = this.st.fate[slot];
    if (fate === 0) return 'empty';
    return fate === 2 ? 'pulled' : loafState(this.pub, this.age(slot));
  }

  /** The unpulled oven whose loaf burns first, or -1: where the peel is wanted next. */
  get urgent(): number {
    let best = -1;
    let at = Infinity;
    for (let i = 0; i < this.pub.ovens; i++) {
      if (this.st.fate[i] !== 1) continue;
      const burn = this.st.inAt[i]! + this.pub.burnAfterS / this.pub.heats[i]!;
      if (burn < at) {
        at = burn;
        best = i;
      }
    }
    return best;
  }

  /** Seconds until the loaf at `slot` reaches the middle of its band; 0 if it is past it. */
  untilMiddle(slot: number): number {
    const at = this.st.inAt[slot];
    if (at === null || at === undefined) return 0;
    const want = at + (this.pub.bakeS + this.pub.bandS / 2) / this.pub.heats[slot]!;
    return Math.max(0, want - this.elapsed);
  }

  private note(last: PeelLast, slot: number): void {
    this.last = last;
    this.lastAt = this.elapsed;
    this.lastSlot = slot;
  }

  private record(t: number, slot: number, result: PeelResult, age = 0): void {
    if (result === 'set' || result === 'pull') this.acts.push({ t, slot });
    if (result === 'pull') {
      this.pulledAge[slot] = age;
      this.lastGrade = this.st.grades[slot]!;
    }
  }

  /** Walks the peel toward the head of the route for `dt` seconds, acting on arrival. */
  private walk(dt: number): void {
    let now = this.elapsed - dt;
    let rem = dt;
    while (rem > 0 && this.route.length > 0 && !this.done && !this.holding) {
      const to = this.route[0]!;
      const need = Math.abs(to - this.pos) * this.pub.travelS;
      if (need > rem) {
        this.pos += (Math.sign(to - this.pos) * rem) / this.pub.travelS;
        return;
      }
      now += need;
      rem -= need;
      this.pos = to;
      this.route.shift();
      this.arrive(ceil3(now), to);
    }
  }

  /** The peel has come to `slot`: it sets a loaf in an empty oven, and stops at a baking one. */
  private arrive(t: number, slot: number): void {
    // A baking oven is for the Pull: the peel waits there and goes on to what is queued after it when the loaf is out.
    if (this.st.fate[slot] === 1) this.waitAt = slot;
    if (this.st.fate[slot] !== 0) return;
    const result = peelAct(this.pub, this.st, t, slot);
    this.record(t, slot, result);
    if (result === 'set') this.note('set', slot);
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    this.walk(dt);
    if (this.done) return;
    // A loaf left in past burning spoils the batch where it lies.
    for (let i = 0; i < this.pub.ovens; i++)
      if (this.st.fate[i] === 1 && this.state(i) === 'burnt') {
        this.st.outcome = 'spoiled';
        this.burntSlot = i;
        this.note('burnt', i);
        return;
      }
  }

  /** Sends the peel to `slot`, after any oven it is already going to; false where it asks for nothing. */
  go(slot: number): boolean {
    if (this.done || !Number.isInteger(slot) || slot < 0 || slot >= this.pub.ovens) return false;
    if (this.route.length >= ROUTE_MAX) return false;
    const end = this.route.length > 0 ? this.route[this.route.length - 1]! : this.pos;
    if (end === slot) return false;
    this.route.push(slot);
    return true;
  }

  /** One oven along from where the peel is going, `dir` -1 or +1. */
  step(dir: number): boolean {
    const end = this.route.length > 0 ? this.route[this.route.length - 1]! : this.pos;
    return this.go(Math.round(end) + (dir < 0 ? -1 : 1));
  }

  /** Forgets the stops queued ahead; a peel between two ovens finishes that walk and stops at the next. */
  clear(): void {
    this.route = this.standing === null && this.route.length > 0 ? [this.route[0]!] : [];
  }

  /** The peel works the oven it stands at: a loaf in where it is empty, the pull where one is baking. */
  work(): PeelResult | 'moving' {
    const slot = this.standing;
    if (this.done) return 'none';
    if (slot === null || (this.route.length > 0 && !this.holding)) return 'moving';
    const t = ceil3(this.elapsed);
    const age = this.age(slot, t);
    const result = peelAct(this.pub, this.st, t, slot);
    this.record(t, slot, result, age);
    if (result === 'set') this.note('set', slot);
    else if (result === 'pull') this.note('pull', slot);
    else if (result === 'raw') this.note('raw', slot);
    else if (result === 'far') this.note('busy', slot);
    else if (result === 'burnt') {
      this.burntSlot = this.st.fate.findIndex(
        (f, i) => f === 1 && loafState(this.pub, this.age(i, t)) === 'burnt',
      );
      this.note('burnt', slot);
    }
    return result;
  }

  /** A tap on an oven: the peel goes there, or, standing there already, works it. */
  tap(slot: number): PeelResult | 'moving' | 'go' | 'none' {
    if (this.done || !Number.isInteger(slot) || slot < 0 || slot >= this.pub.ovens) return 'none';
    if (this.standing === slot && (this.route.length === 0 || this.holding)) return this.work();
    return this.go(slot) ? 'go' : 'none';
  }

  answer(): PeelAnswer {
    return { acts: this.acts.map((a) => ({ ...a })) };
  }
}

/** The line the board says now: what has happened, and what to do next. */
export function peelLine(m: PeelModel): string {
  const p = m.pub;
  const vals = {
    n: m.lastSlot + 1,
    grade: m.lastGrade,
    avg: m.average,
    pass: p.passScore,
    left: p.ovens - m.pulled,
    next: m.urgent + 1,
  };
  if (m.won) return fill(C['minigame.peel.baked'], vals);
  if (m.spoiled) return fill(C['minigame.peel.spoiled'], { ...vals, n: m.burntSlot + 1 });
  if (m.weak) return fill(C['minigame.peel.weak'], vals);
  if (m.late) return C['minigame.peel.late'];
  if (m.last === 'raw' && m.elapsed - m.lastAt < 1.5) return fill(C['minigame.peel.raw'], vals);
  const here = m.standing;
  if (m.set < p.ovens) {
    if (m.set === 0 && m.walking === false) return C['minigame.peel.start'];
    return fill(C['minigame.peel.setnext'], { ...vals, left: p.ovens - m.set });
  }
  // Every oven is set: the pulls.
  if (here === null || m.walking)
    return fill(C['minigame.peel.walk'], { ...vals, n: (m.route[m.route.length - 1] ?? m.urgent) + 1 });
  if (p.ovens > 1 && m.pulled === 0 && m.last === 'set' && m.lastSlot === here)
    return fill(C['minigame.peel.back'], vals);
  const state = m.state(here);
  if (state === 'pale') return fill(C['minigame.peel.pale'], { ...vals, n: here + 1 });
  if (state === 'baked') return fill(C['minigame.peel.golden'], { ...vals, n: here + 1 });
  if (state === 'dark') return fill(C['minigame.peel.dark'], { ...vals, n: here + 1 });
  if (m.last === 'pull') return fill(C['minigame.peel.pulled'], vals);
  return fill(C['minigame.peel.go'], vals);
}

// The row in art pixels.
const OV_Y = 16;
const OV_H = 38;
const METER_W = 4;
const TRACK_Y = 57;
const RACK_Y = 85;

/** A pixel ellipse, one row at a time. */
function blob(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  alpha = 1,
): void {
  g.globalAlpha = alpha;
  g.fillStyle = color;
  for (let y = -ry; y <= ry; y++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
    if (half > 0) g.fillRect(cx - half, cy + y, half * 2, 1);
  }
  g.globalAlpha = 1;
}

/** A loaf at an age: pale, colouring toward the band, golden in it, dark after it, black when burnt. */
function loaf(
  g: CanvasRenderingContext2D,
  pub: PeelPublic,
  cx: number,
  cy: number,
  rx: number,
  age: number,
): void {
  const state = loafState(pub, age);
  blob(g, cx, cy, rx + 1, 6, COLORS.ink);
  if (state === 'burnt') {
    blob(g, cx, cy, rx, 5, COLORS.slate);
    return;
  }
  blob(g, cx, cy, rx, 5, state === 'pale' ? COLORS.bone : COLORS.lantern);
  if (state === 'pale') blob(g, cx, cy, rx, 5, COLORS.mustard, Math.min(0.7, (age / pub.bakeS) * 0.7));
  if (state === 'dark') blob(g, cx, cy, rx, 5, COLORS.ink, 0.55);
  // The baker's slash.
  g.fillStyle = COLORS.ink;
  g.globalAlpha = 0.5;
  g.fillRect(cx - 3, cy - 1, 2, 1);
  g.fillRect(cx - 1, cy, 2, 1);
  g.fillRect(cx + 1, cy + 1, 2, 1);
  g.globalAlpha = 1;
}

// Digits in a 3 by 5 pixel face, so a number on the board is sharp at any scale.
const DIGITS = [
  '111101101101111',
  '010110010010111',
  '111001111100111',
  '111001111001111',
  '101101111001001',
  '111100111001111',
  '111100111101111',
  '111001001001001',
  '111101111101111',
  '111101111001111',
];

/** Draws `n` in the pixel face with its left edge at `x`; returns the width drawn. */
function digits(g: CanvasRenderingContext2D, n: number, x: number, y: number, color: string): number {
  const text = String(Math.max(0, Math.round(n)));
  g.fillStyle = color;
  for (let k = 0; k < text.length; k++) {
    const glyph = DIGITS[Number(text[k])]!;
    for (let i = 0; i < 15; i++)
      if (glyph[i] === '1') g.fillRect(x + k * 4 + (i % 3), y + Math.floor(i / 3), 1, 1);
  }
  return text.length * 4 - 1;
}

const digitsW = (n: number): number => String(Math.max(0, Math.round(n))).length * 4 - 1;

/** How warm an oven runs, as one to three flames: the heat against the row's own range. */
const flames = (heat: number): number => (heat < 0.95 ? 1 : heat < 1.1 ? 2 : 3);

export const peelGame: MiniGameFactory = (host) => {
  const pub = host.pub as PeelPublic;
  const model = new PeelModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.peel;
  const piece = pieceAt(skin, 0);
  const still = reducedMotion();
  const stage = createStage(host.root);
  const n = pub.ovens;
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-peel-hint' },
    fill(C[n > 1 ? 'minigame.peel.hint' : 'minigame.peel.hint1'], { station: skin.station, piece }),
  );
  const tip =
    n > 1 ? h('p', { class: 'wdi-hint', 'data-testid': 'minigame-peel-tip' }, C['minigame.peel.tip']) : null;
  const readout = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-peel-readout' });
  readout.style.fontWeight = '600';
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-peel-status', role: 'status' });
  const act = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--primary',
      style: 'min-height:48px;min-width:10rem',
      'data-testid': 'minigame-peel-act',
    },
    C['minigame.peel.act'],
  );
  act.style.touchAction = 'none';
  // The readout and the instruction sit above the board; the line of what to do next, and the control, under it.
  host.root.prepend(...(tip === null ? [hint, readout] : [hint, tip, readout]));
  host.root.append(status, act);

  const cellW = Math.min(40, Math.floor(144 / n));
  const rowX = Math.round((ART_W - cellW * n) / 2);
  const bw = cellW - 10;
  const bodyX = (slot: number) => rowX + slot * cellW + 1;
  const centre = (slot: number) => bodyX(slot) + bw / 2;
  const meterX = (slot: number) => bodyX(slot) + bw + 2;
  const loafRx = Math.max(5, Math.min(8, Math.floor((bw - 4) / 2)));
  const ageY = (age: number) => Math.round(OV_Y + OV_H - OV_H * Math.min(1, age / pub.burnAfterS));
  const warmest = Math.max(...pub.heats);
  const coolest = Math.min(...pub.heats);

  const sync = () => {
    const phase = model.won
      ? 'won'
      : model.spoiled
        ? 'burnt'
        : model.weak
          ? 'weak'
          : model.late
            ? 'late'
            : model.set < n
              ? 'set'
              : 'pull';
    const burnt = model.spoiled ? 1 : 0;
    const text = fill(C['minigame.peel.readout'], {
      set: model.set,
      pulled: model.pulled,
      ovens: n,
      burnt,
      avg: model.average,
      pass: pub.passScore,
    });
    if (readout.textContent !== text) readout.textContent = text;
    const line = peelLine(model);
    if (status.textContent !== line) status.textContent = line;
    const put = (el: HTMLElement, key: string, value: string) => {
      if (el.dataset[key] !== value) el.dataset[key] = value;
    };
    put(status, 'phase', phase);
    put(status, 'ovens', String(n));
    put(status, 'states', pub.heats.map((_, slot) => model.state(slot)).join(','));
    put(status, 'at', String(model.standing ?? -1));
    put(status, 'route', model.route.join(','));
    put(status, 'set', String(model.set));
    put(status, 'pulled', String(model.pulled));
    put(status, 'burnt', String(burnt));
    put(status, 'average', String(model.average));
    put(status, 'pass', String(pub.passScore));
    put(status, 'last', model.last);
    put(status, 'grades', model.st.grades.join(','));
    put(status, 'urgent', String(model.urgent));
    put(status, 'mid', model.atLoaf ? model.untilMiddle(model.standing!).toFixed(2) : '');
    act.disabled = model.done;
  };

  const draw = () => {
    const g = stage.ctx;
    const t = model.elapsed;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    // The time left, a thin line along the top.
    const left = Math.max(0, 1 - t / pub.timeLimitS);
    g.fillStyle = left < 0.25 ? COLORS.mustard : COLORS.fog;
    g.fillRect(0, 0, Math.round(ART_W * left), 2);
    const urgent = model.set === n && model.pulled < n ? model.urgent : -1;
    const here = model.standing;
    for (let slot = 0; slot < n; slot++) {
      const x = bodyX(slot);
      const state = model.state(slot);
      const age = model.age(slot);
      const warm = warmest > coolest ? (pub.heats[slot]! - coolest) / (warmest - coolest) : 0.5;
      // The oven: its dark mouth, warmed by the fire under it.
      g.fillStyle = COLORS.ink;
      g.fillRect(x - 1, OV_Y - 1, bw + 2, OV_H + 2);
      g.fillStyle = COLORS.fog;
      g.fillRect(x - 1, OV_Y - 3, bw + 2, 2);
      g.globalAlpha = 0.2 + warm * 0.3;
      g.fillStyle = COLORS.blood;
      g.fillRect(x, OV_Y + OV_H - 12, bw, 12);
      g.globalAlpha = 1;
      // The rack the loaf bakes on.
      g.fillStyle = COLORS.fog;
      g.fillRect(x + 2, OV_Y + 27, bw - 4, 1);
      // Flames: more of them, a hotter oven.
      g.fillStyle = COLORS.lantern;
      for (let f = 0; f < flames(pub.heats[slot]!); f++) {
        const fx = x + 3 + f * 4;
        g.fillRect(fx, OV_Y + OV_H - 3, 2, 2);
        g.fillRect(fx, OV_Y + OV_H - 5 - (still ? 0 : Math.floor(t * 5 + f) % 2), 1, 2);
      }
      // The loaf.
      const cx = Math.round(centre(slot));
      const cy = OV_Y + 22;
      if (state !== 'empty' && state !== 'pulled') {
        loaf(g, pub, cx, cy, loafRx, age);
        if (state === 'burnt' && !still) {
          g.fillStyle = COLORS.fog;
          const puff = Math.floor(t * 6) % 3;
          g.fillRect(cx - 2 + puff, cy - 10 - puff * 2, 2, 2);
          g.fillRect(cx + 2 - puff, cy - 14 - puff, 2, 2);
        }
      }
      // The oven's edge says what it holds: gold when ready, red when past it.
      const edge =
        state === 'baked' ? COLORS.mustard : state === 'dark' || state === 'burnt' ? COLORS.blood : null;
      if (edge !== null && (!still || state === 'baked' || state === 'dark')) {
        g.strokeStyle = edge;
        g.lineWidth = 1;
        g.strokeRect(x - 0.5, OV_Y - 1.5, bw + 1, OV_H + 2);
        g.strokeRect(x - 1.5, OV_Y - 2.5, bw + 3, OV_H + 4);
      }
      // Its number, bright over the oven the peel is at.
      const label = slot + 1;
      const lx = Math.round(centre(slot) - digitsW(label) / 2);
      digits(g, label, lx, OV_Y - 11, here === slot ? COLORS.mustard : COLORS.bone);
      if (slot === urgent) {
        // The oven to go to next: a marker over its number.
        g.fillStyle = COLORS.mustard;
        const bob = still ? 0 : Math.floor(t * 4) % 2;
        g.fillRect(lx + Math.floor(digitsW(label) / 2) - 2, OV_Y - 15 - bob, 5, 1);
        g.fillRect(lx + Math.floor(digitsW(label) / 2) - 1, OV_Y - 14 - bob, 3, 1);
        g.fillRect(lx + Math.floor(digitsW(label) / 2), OV_Y - 13 - bob, 1, 1);
      }
      // The meter: pale to the golden band, then dark, the top the burning line.
      const mx = meterX(slot);
      const yPale = ageY(pub.bakeS);
      const yGold = ageY(pub.bakeS + pub.bandS);
      g.fillStyle = COLORS.ink;
      g.fillRect(mx - 1, OV_Y - 1, METER_W + 2, OV_H + 2);
      g.fillStyle = COLORS.bone;
      g.fillRect(mx, yPale, METER_W, OV_Y + OV_H - yPale);
      g.fillStyle = COLORS.mustard;
      g.fillRect(mx, yGold, METER_W, yPale - yGold);
      g.fillStyle = COLORS.blood;
      g.fillRect(mx, OV_Y, METER_W, yGold - OV_Y);
      // The middle line of the band: the mark to hit.
      const yMid = ageY(pub.bakeS + pub.bandS / 2);
      g.fillStyle = COLORS.ink;
      g.fillRect(mx - 2, yMid, METER_W + 4, 1);
      if (state !== 'empty') {
        const mark = state === 'pulled' ? model.pulledAge[slot]! : age;
        const my = ageY(mark);
        const hit = state === 'pulled';
        g.fillStyle = hit ? COLORS.teal : COLORS.moon;
        g.fillRect(mx - 3, my - 1, METER_W + 6, 3);
        g.fillStyle = COLORS.ink;
        g.fillRect(mx - 3, my - 2, METER_W + 6, 1);
        g.fillRect(mx - 3, my + 2, METER_W + 6, 1);
      }
    }
    // The track the peel walks along, with a stop at every oven.
    g.fillStyle = COLORS.fog;
    g.fillRect(rowX, TRACK_Y, cellW * n, 2);
    g.fillStyle = COLORS.bone;
    for (let slot = 0; slot < n; slot++) g.fillRect(Math.round(centre(slot)) - 1, TRACK_Y - 1, 3, 4);
    // The queued stops, as small marks on the track.
    g.fillStyle = COLORS.moon;
    for (const stop of model.route) g.fillRect(Math.round(centre(stop)) - 1, TRACK_Y + 4, 3, 2);
    // The peel and the baker behind it.
    const px = Math.round(centre(0) + model.pos * cellW);
    g.fillStyle = COLORS.moon;
    g.fillRect(px - 4, 70, 8, 9);
    g.fillStyle = COLORS.bone;
    g.fillRect(px - 2, 65, 5, 4);
    g.fillStyle = COLORS.bone;
    g.fillRect(px, TRACK_Y + 4, 2, 20);
    box(g, { x: px - 7, y: TRACK_Y + 2, w: 14, h: 4 }, COLORS.bone);
    // A loaf on the blade right after a set or a pull.
    // The rack at the bottom: a place for each oven's loaf as it comes out, and the grade it earned.
    for (let slot = 0; slot < n; slot++) {
      const sx = rowX + slot * cellW + 1;
      g.fillStyle = COLORS.ink;
      g.fillRect(sx, RACK_Y, cellW - 3, 12);
      if (model.st.fate[slot] === 2) {
        const grade = model.st.grades[slot]!;
        loaf(g, pub, sx + 8, RACK_Y + 6, 5, pub.bakeS + pub.bandS / 2);
        const col = grade >= 85 ? COLORS.teal : grade >= pub.passScore ? COLORS.mustard : COLORS.lantern;
        digits(g, grade, sx + cellW - 5 - digitsW(grade), RACK_Y + 4, col);
      }
    }
    // The last act, framed on the oven it came at.
    if (model.last !== 'none' && model.last !== 'set' && t - model.lastAt < 0.5 && model.lastSlot >= 0) {
      g.strokeStyle =
        model.last === 'pull' ? COLORS.teal : model.last === 'burnt' ? COLORS.blood : COLORS.lantern;
      g.lineWidth = 1;
      const fx = bodyX(model.lastSlot);
      g.strokeRect(fx - 3.5, OV_Y - 4.5, bw + 6 + METER_W + 2, OV_H + 8);
    }
    sync();
  };

  const slotAt = (e: PointerEvent): number | null => {
    const p = stage.toArt(e);
    if (p.y < OV_Y - 18 || p.y > TRACK_Y + 8) return null;
    const slot = Math.floor((p.x - rowX) / cellW);
    return slot >= 0 && slot < n ? slot : null;
  };
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const slot = slotAt(e);
    if (slot !== null) {
      model.tap(slot);
      draw();
    }
  });
  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    model.work();
    draw();
  });
  // Space or Enter pulls, but never over another control: Step away and Done keep their keys.
  const elsewhere = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && e.target !== act && e.target.closest('button, a, input') !== null;
  const keydown = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') {
      if (elsewhere(e)) return;
      e.preventDefault();
      if (!e.repeat) model.work();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (elsewhere(e)) return;
      e.preventDefault();
      if (!e.repeat) model.step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (elsewhere(e)) return;
      if (!e.repeat) model.tap(Number(e.key) - 1);
    } else return;
    draw();
  };
  const keyup = (e: KeyboardEvent) => {
    if ((e.key === ' ' || e.key === 'Enter') && !elsewhere(e)) e.preventDefault();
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
      if (model.won) hold = window.setTimeout(() => host.onDone(), WIN_HOLD_MS);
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
      tip?.remove();
      readout.remove();
      status.remove();
      act.remove();
    },
  };
};
