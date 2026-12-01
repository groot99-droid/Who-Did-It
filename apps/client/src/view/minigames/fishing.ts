// The `fishing` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `fishing.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// One control plays the whole game: hold it to swing and let go to cast at the shoal, press it when the float goes
// under, then press to reel while the tension stands in the band, let the fish run, and never let the line go slack.
// The record is the time of every press and letting go; the server replays it (`rules/minigames/fishing.ts`).
import type { FishingAnswer, FishingPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop, type Rect } from './draw';

// The lines the board says. They are the widget's own until the coordinator moves them into `ui/copy/minigames.ts`.
const LINES = {
  idle: 'Hold to swing. Let go to cast at the ripples. {left} left.',
  swing: 'Let go over the ripples.',
  wait: 'Watch the {piece}...',
  bite: 'It is under. Strike!',
  dead: 'Dead {station}. Press to pull the line in.',
  early: 'Too soon: it is gone. Cast again. {left} left.',
  missed: 'It took the bait and went. Cast again. {left} left.',
  reel: 'Reel! {good} of {turns}.',
  run: 'It runs. Let it. {good} of {turns}.',
  tight: 'Too tight. Wait. {good} of {turns}.',
  slack: 'Going slack. Reel it up. {good} of {turns}.',
  landed: 'Landed.',
  snapped: 'The line snaps.',
  slipped: 'The line went slack. It is off.',
  spent: 'No bait left.',
  late: 'The light has gone.',
} as const;

type Phase = 'idle' | 'swing' | 'wait' | 'reel';
type Outcome = 'play' | 'landed' | 'snapped' | 'slipped' | 'spent' | 'late';
type Last = 'none' | 'swing' | 'cast' | 'dead' | 'early' | 'missed' | 'hook' | 'turn' | 'idle-turn';

/** Where the play stands; the same fields the rule's replay keeps. */
export interface FishingView {
  phase: Phase;
  outcome: Outcome;
  at: number;
  cast: number;
  swingT: number;
  castT: number;
  power: number;
  inShoal: boolean;
  hookT: number;
  tension: number;
  good: number;
  last: Last;
}

/** A press this soon after the fish has gone is the strike that missed, not the next swing (the rule's own grace). */
const GRACE_S = 0.5;
/** A lost board holds this long before it reports, so the line can be read. */
const LOST_HOLD_MS = 900;
/** The longest record the rule reads (`MAX_LIST`). */
const MAX_ACTS = 400;
const inBand = (x: number, start: number, frac: number): boolean => x >= start && x <= start + frac;

/** The cast's power `s` seconds into the swing: up to 1 and back, once per period. */
export function castPower(s: number, periodS: number): number {
  const x = (((s / periodS) % 1) + 1) % 1;
  return x < 0.5 ? x * 2 : 2 - x * 2;
}

// The replay below repeats `rules/minigames/fishing.ts` step for step, in the same arithmetic, as the lock-pick's
// model repeats its rule: `@wdi/shared/rules` hands the widgets the kind's types only. `fishing.test.ts` plays
// boards through both and holds them to the same verdict.

function tensionAt(p: FishingPublic, tension: number, from: number, to: number, hookT: number): number {
  let t = from;
  let x = tension;
  for (let i = 0; i + 1 < p.runs.length && t < to; i += 2) {
    const a = hookT + p.runs[i]!;
    const b = hookT + p.runs[i + 1]!;
    if (b <= t) continue;
    if (a > t) {
      const e = Math.min(a, to);
      x -= p.slackPerS * (e - t);
      if (x <= 0) return 0;
      t = e;
    }
    if (t < to) {
      const e = Math.min(b, to);
      if (x < p.runCap) x = Math.min(p.runCap, x + p.runPerS * (e - t));
      t = e;
    }
  }
  if (t < to) x -= p.slackPerS * (to - t);
  return x <= 0 ? 0 : x;
}

function spend(p: FishingPublic, s: FishingView): void {
  s.cast += 1;
  s.phase = 'idle';
  if (s.cast >= p.casts) s.outcome = 'spent';
}

function advance(p: FishingPublic, s: FishingView, t: number): void {
  if (s.outcome !== 'play' || t < s.at) return;
  const to = Math.min(t, p.timeLimitS);
  if (s.phase === 'wait' && s.inShoal && to > s.castT + p.bites[s.cast]! + p.strikeWindowS) {
    s.last = 'missed';
    spend(p, s);
  } else if (s.phase === 'reel') {
    s.tension = tensionAt(p, s.tension, s.at, to, s.hookT);
    if (s.tension <= 0) s.outcome = 'slipped';
  }
  s.at = to;
  if (s.outcome === 'play' && t > p.timeLimitS) s.outcome = 'late';
}

function act(p: FishingPublic, s: FishingView, t: number): void {
  const waiting = s.phase === 'wait' && s.inShoal;
  const goneAt = s.castT + (p.bites[s.cast] ?? 0) + p.strikeWindowS;
  advance(p, s, t);
  if (s.outcome !== 'play') return;
  if (waiting && s.phase === 'idle' && t - goneAt < GRACE_S) return;
  switch (s.phase) {
    case 'idle':
      s.phase = 'swing';
      s.swingT = t;
      s.last = 'swing';
      return;
    case 'swing':
      s.phase = 'wait';
      s.castT = t;
      s.power = castPower(t - s.swingT, p.castPeriodS);
      s.inShoal = inBand(s.power, p.shoal, p.shoalFrac);
      s.last = 'cast';
      return;
    case 'wait':
      if (!s.inShoal || t < s.castT + p.bites[s.cast]!) {
        s.last = s.inShoal ? 'early' : 'dead';
        spend(p, s);
        return;
      }
      s.phase = 'reel';
      s.hookT = t;
      s.tension = p.startTension;
      s.good = 0;
      s.last = 'hook';
      return;
    case 'reel': {
      const turned = inBand(s.tension, p.bandLo, p.bandFrac);
      if (turned) s.good += 1;
      s.last = turned ? 'turn' : 'idle-turn';
      s.tension += p.tensionPerTap;
      if (s.tension >= p.snapAt) s.outcome = 'snapped';
      else if (s.good >= p.reelTaps) s.outcome = 'landed';
    }
  }
}

/**
 * The board as the widget plays it. `sure` is the play as of the last press, moved only by presses at their recorded
 * times, exactly as the server will replay them; `view` is `sure` with the time since let pass, for the drawing.
 */
export class FishingModel {
  readonly acts: number[] = [];
  /** Seconds since the first tick. */
  elapsed = 0;
  view: FishingView;
  private readonly sure: FishingView = {
    phase: 'idle',
    outcome: 'play',
    at: 0,
    cast: 0,
    swingT: 0,
    castT: 0,
    power: 0,
    inShoal: false,
    hookT: 0,
    tension: 0,
    good: 0,
    last: 'none',
  };

  constructor(readonly pub: FishingPublic) {
    this.view = { ...this.sure };
  }

  get done(): boolean {
    return this.view.outcome !== 'play';
  }

  get won(): boolean {
    return this.view.outcome === 'landed';
  }

  private look(): void {
    this.view = { ...this.sure };
    advance(this.pub, this.view, this.elapsed);
  }

  private record(): void {
    // The time goes into the record as it stands: rounding it could put a strike on the far side of the bite.
    const t = this.elapsed;
    if (this.acts.length >= MAX_ACTS) return;
    this.acts.push(t);
    act(this.pub, this.sure, t);
    this.look();
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    this.look();
  }

  /** The control goes down: the swing starts, the line comes in, the strike, a turn of the reel. */
  press(): void {
    if (!this.done && this.view.phase !== 'swing') this.record();
  }

  /** The control comes up: it only matters in the swing, where it is the cast. */
  release(): void {
    if (!this.done && this.sure.phase === 'swing') this.record();
  }

  /** The power of the swing now, 0 to 1. */
  get power(): number {
    return this.view.phase === 'swing'
      ? castPower(this.elapsed - this.view.swingT, this.pub.castPeriodS)
      : this.view.power;
  }

  /** Whether the fish has the float under now: the moment to strike. */
  get biting(): boolean {
    const v = this.view;
    return v.phase === 'wait' && v.inShoal && this.elapsed >= v.castT + this.pub.bites[v.cast]!;
  }

  /** Whether the float only trembles now: a nibble, not the bite. */
  get nibbling(): boolean {
    const v = this.view;
    if (v.phase !== 'wait' || !v.inShoal || this.biting) return false;
    const lain = this.elapsed - v.castT;
    return (this.pub.nibbles[v.cast] ?? []).some((n) => lain >= n && lain < n + 0.3);
  }

  get running(): boolean {
    const v = this.view;
    if (v.phase !== 'reel') return false;
    const t = this.elapsed - v.hookT;
    for (let i = 0; i + 1 < this.pub.runs.length; i += 2)
      if (t >= this.pub.runs[i]! && t < this.pub.runs[i + 1]!) return true;
    return false;
  }

  /** Where the tension stands against the band: under it, in it, over it. */
  get pull(): 'slack' | 'band' | 'tight' {
    const { tension } = this.view;
    if (tension < this.pub.bandLo) return 'slack';
    return tension <= this.pub.bandLo + this.pub.bandFrac ? 'band' : 'tight';
  }

  answer(): FishingAnswer {
    return { acts: [...this.acts] };
  }
}

/** The line the board says now. */
export function fishingLine(m: FishingModel, piece: string, station: string): string {
  const v = m.view;
  const vals = {
    piece,
    station,
    left: m.pub.casts - v.cast,
    good: v.good,
    turns: m.pub.reelTaps,
  };
  if (v.outcome !== 'play') return LINES[v.outcome];
  if (v.phase === 'swing') return LINES.swing;
  if (v.phase === 'reel') return fill(LINES[m.running ? 'run' : m.pull === 'band' ? 'reel' : m.pull], vals);
  if (v.phase === 'wait') return fill(v.inShoal ? LINES[m.biting ? 'bite' : 'wait'] : LINES.dead, vals);
  return fill(v.last === 'early' || v.last === 'missed' ? LINES[v.last] : LINES.idle, vals);
}

export const fishingGame: MiniGameFactory = (host) => {
  const pub = host.pub as FishingPublic;
  const model = new FishingModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.fishing;
  const piece = skin.pieces[0] ?? '';
  const still = reducedMotion();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-fishing-hint' },
    fill(C['minigame.fishing.hint'], { station: skin.station, piece }),
  );
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-fishing-status', role: 'status' });
  const actBtn = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-fishing-act' },
    C['minigame.fishing.act'],
  );
  actBtn.style.touchAction = 'none';
  host.root.append(hint, actBtn, status);

  // The water: the bank and the rod on the left, the cast's reach across to the right.
  const water: Rect = { x: 26, y: 20, w: ART_W - 30, h: 44 };
  const reach = { x: water.x + 12, w: water.w - 20 };
  const xOf = (p: number) => reach.x + reach.w * p;
  const gauge: Rect = { x: 16, y: 72, w: ART_W - 32, h: 9 };
  const tip = { x: 24, y: 9 };
  const surface = water.y + 12;

  const drawGauge = (g: CanvasRenderingContext2D, value: number, lo: number, frac: number) => {
    box(g, gauge, COLORS.bone);
    g.fillStyle = COLORS.teal;
    g.fillRect(gauge.x + gauge.w * lo, gauge.y + 1, gauge.w * frac, gauge.h - 2);
    return gauge.x + gauge.w * Math.min(1, Math.max(0, value));
  };
  const draw = () => {
    const g = stage.ctx;
    const v = model.view;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    // The time left, a thin line along the top.
    g.fillStyle = COLORS.fog;
    g.fillRect(0, 0, ART_W * Math.max(0, 1 - model.elapsed / pub.timeLimitS), 2);
    box(g, water, COLORS.fog, skin.station);
    box(g, { x: 0, y: water.y, w: water.x, h: water.h }, COLORS.bone);
    // The shoal: ripples on the water where a float gets a bite.
    g.fillStyle = COLORS.teal;
    g.globalAlpha = 0.45;
    g.fillRect(xOf(pub.shoal), surface + 4, reach.w * pub.shoalFrac, water.h - 20);
    g.globalAlpha = 1;
    g.fillStyle = COLORS.bone;
    const drift = still ? 0 : Math.floor(model.elapsed * 2) % 2;
    for (let i = 0; i < 3; i++)
      g.fillRect(
        xOf(pub.shoal) + 2 + i * 4 + drift,
        surface + 8 + i * 6,
        Math.max(2, reach.w * pub.shoalFrac - 13),
        1,
      );
    // The rod.
    g.strokeStyle = COLORS.ink;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(8, water.y + 14);
    g.lineTo(tip.x, tip.y);
    g.stroke();
    // The casts left.
    for (let i = 0; i < pub.casts; i++)
      box(
        g,
        { x: ART_W - 10 - i * 9, y: 5, w: 7, h: 7 },
        i < pub.casts - v.cast ? COLORS.mustard : COLORS.fog,
      );

    if (v.phase === 'idle' || v.phase === 'swing') {
      const x = drawGauge(g, model.power, pub.shoal, pub.shoalFrac);
      // The gauge runs the water's length under it, so the marker shows where the float would land.
      g.fillStyle = COLORS.ink;
      g.fillRect(x - 1, gauge.y - 3, 2, gauge.h + 6);
      if (v.phase === 'swing') {
        g.fillStyle = COLORS.mustard;
        g.fillRect(xOf(model.power) - 1, surface - 2, 3, 3);
      }
    } else if (v.phase === 'wait') {
      const x = xOf(v.power);
      const bite = model.biting;
      const bob = bite ? 5 : model.nibbling ? 1 : still ? 0 : Math.round(Math.sin(model.elapsed * 3) * 0.6);
      g.strokeStyle = COLORS.ink;
      g.beginPath();
      g.moveTo(tip.x, tip.y);
      g.lineTo(x, surface + bob);
      g.stroke();
      box(g, { x: x - 3, y: surface - 4 + bob, w: 6, h: 8 }, bite ? COLORS.mustard : COLORS.bone);
      g.fillStyle = COLORS.blood;
      g.fillRect(x - 3, surface - 4 + bob, 6, 2);
      if (bite || model.nibbling) {
        // A ring on the water: wide for the bite, a tremble for a nibble.
        const r = bite ? 9 : 5;
        g.strokeStyle = bite ? COLORS.mustard : COLORS.bone;
        g.strokeRect(x - r + 0.5, surface + 3.5, r * 2 - 1, 3);
      }
      if (bite) {
        g.fillStyle = COLORS.mustard;
        g.fillRect(x - 1, surface - 16, 3, 7);
        g.fillRect(x - 1, surface - 7, 3, 2);
      } else {
        g.fillStyle = COLORS.ink;
        g.font = '6px sans-serif';
        g.fillText(piece, x + 5, surface - 1);
      }
    } else {
      // The fish on the line, nearer the bank with every turn.
      const far = xOf(v.power);
      const x = far - (far - (water.x + 8)) * (v.good / pub.reelTaps);
      const run = model.running;
      const jit = run && !still ? Math.round(Math.sin(model.elapsed * 40)) : 0;
      g.strokeStyle = COLORS.ink;
      g.beginPath();
      g.moveTo(tip.x, tip.y);
      g.lineTo(x + jit, surface + 8);
      g.stroke();
      box(g, { x: x - 5 + jit, y: surface + 5, w: 11, h: 6 }, run ? COLORS.mustard : COLORS.moon);
      if (run) {
        // It pulls away from the bank.
        g.fillStyle = COLORS.mustard;
        for (let i = 0; i < 3; i++) g.fillRect(x + 9 + i * 4, surface + 6 + (i % 2), 2, 4 - (i % 2) * 2);
      }
      const snapZone = pub.snapAt - pub.tensionPerTap;
      box(g, gauge, COLORS.bone);
      g.fillStyle = COLORS.teal;
      g.fillRect(gauge.x + gauge.w * pub.bandLo, gauge.y + 1, gauge.w * pub.bandFrac, gauge.h - 2);
      // From here a turn snaps the line.
      g.fillStyle = COLORS.magenta;
      g.fillRect(gauge.x + gauge.w * snapZone, gauge.y + 1, gauge.w * (1 - snapZone) - 1, gauge.h - 2);
      g.fillStyle = COLORS.ink;
      g.fillRect(gauge.x + gauge.w * pub.snapAt - 1, gauge.y - 2, 2, gauge.h + 4);
      const nx = gauge.x + gauge.w * Math.min(1, v.tension);
      g.fillStyle = v.tension >= snapZone ? COLORS.blood : COLORS.ink;
      g.fillRect(nx - 1, gauge.y - 4, 3, gauge.h + 8);
      for (let i = 0; i < pub.reelTaps; i++)
        box(g, { x: gauge.x + i * 10, y: 88, w: 8, h: 7 }, i < v.good ? COLORS.teal : COLORS.fog);
    }
  };

  const tell = () => {
    const v = model.view;
    const line = fishingLine(model, piece, skin.station);
    if (status.textContent !== line) status.textContent = line;
    // What the board shows, for a test that plays it by hand.
    const d = status.dataset;
    d.phase = v.phase;
    d.outcome = v.outcome;
    d.power = model.power.toFixed(3);
    d.shoal = `${pub.shoal},${pub.shoal + pub.shoalFrac}`;
    d.band = `${pub.bandLo},${pub.bandLo + pub.bandFrac}`;
    d.bite = String(model.biting);
    d.tension = v.tension.toFixed(3);
    d.running = String(model.running);
    d.good = String(v.good);
    d.cast = String(v.cast);
  };

  // The picture and the line change together, on the press itself and not a frame later.
  const show = () => {
    draw();
    tell();
  };
  const press = (e: Event) => {
    e.preventDefault();
    model.press();
    show();
  };
  const release = () => {
    model.release();
    show();
  };
  for (const el of [actBtn, stage.canvas]) {
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    // A touch the browser takes back casts, as a lifted finger does: a swing never runs on with no hand on it.
    el.addEventListener('pointercancel', release);
  }
  // Space or Enter anywhere on the board, but never over another control: Step away and Done keep their keys.
  const elsewhere = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && e.target !== actBtn && e.target.closest('button, a, input') !== null;
  const keydown = (e: KeyboardEvent) => {
    if ((e.key !== ' ' && e.key !== 'Enter') || elsewhere(e)) return;
    e.preventDefault();
    if (!e.repeat) press(e);
  };
  const keyup = (e: KeyboardEvent) => {
    if ((e.key !== ' ' && e.key !== 'Enter') || elsewhere(e)) return;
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
      actBtn.remove();
      status.remove();
    },
  };
};
