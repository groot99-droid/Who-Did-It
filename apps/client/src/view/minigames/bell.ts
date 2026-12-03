// The `bell` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `bell.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// The bell is up and swinging; its rope rises to the hands once a swing. Grab the rope as it tops its rise and draw
// it down: drag it on the board, or hold the control or Space. A grab on the swing rings a stroke of the hour; a short
// draw is a weak clang, and so is a grab off the swing. The record is every pull, which the server replays
// (`rules/minigames/bell.ts`, `bellRead`); `BellModel` repeats that replay so the board knows when the ring is over.
import { bellTopNear, type BellAnswer, type BellPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop, type Rect } from './draw';

/** A dragged pull is whole after this many art pixels. */
const PULL_PX = 30;
/** A drag the hand forgets to end is let go after this many times a held pull's length. */
const DRAG_MAX = 3;
/** A finished board holds this long before it reports, so the last clang is seen. */
const RUNG_HOLD_MS = 500;
const SPOILED_HOLD_MS = 1100;

export type BellClang = 'full' | 'weak' | 'off';
export type BellState = 'play' | 'rung' | 'spoiled' | 'late';

const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays. */
export class BellModel {
  /** Seconds since the first tick. */
  elapsed = 0;
  /** Every pull so far: the answer. */
  readonly pulls: Array<{ t: number; len: number }> = [];
  /** Each stroke sounded, in order: true for a weak one. */
  readonly sounded: boolean[] = [];
  weak = 0;
  holding = false;
  /** How much of the rope the pull in hand has drawn, 0 to 1. */
  len = 0;
  private grabbedAt = 0;
  private dragged = false;
  private rungTop = -1;

  constructor(readonly pub: BellPublic) {}

  get strokes(): number {
    return this.sounded.length;
  }

  get state(): BellState {
    if (this.weak > this.pub.maxWeak) return 'spoiled';
    if (this.strokes >= this.pub.strokes) return 'rung';
    return this.elapsed >= this.pub.timeLimitS ? 'late' : 'play';
  }

  get done(): boolean {
    return this.state !== 'play';
  }

  /** The time a swing takes, as the board was dealt it. */
  private get swingS(): number {
    return this.pub.periodS;
  }

  /** The index of the top nearest `t`: the rule's own reading. */
  private near(t: number): number {
    return bellTopNear(this.pub.tops, t);
  }

  /** Whether a grab at `t` would be on the swing. */
  onSwing(t = this.elapsed): boolean {
    const top = this.near(t);
    return top > this.rungTop && Math.abs(this.pub.tops[top]! - t) <= this.pub.bandS / 2;
  }

  /** How high the rope stands at `t`, 0 (down) to 1 (the top of its rise). */
  rise(t = this.elapsed): number {
    const top = this.pub.tops[this.near(t)];
    return top === undefined ? 0 : Math.max(0, 1 - Math.abs(top - t) / (this.swingS / 2));
  }

  /** The share of the rope's travel, from the top down, in which a grab is on the swing. */
  get zone(): number {
    return this.pub.bandS / this.swingS;
  }

  /** Where the bell hangs at `t`, -1 to 1: at either end when the rope is at the top. */
  lean(t = this.elapsed): number {
    const { tops } = this.pub;
    const first = tops[0] ?? 0;
    if (t <= first) return Math.cos(Math.PI * Math.min(1, (first - t) / this.swingS));
    let k = 0;
    while (k + 1 < tops.length && tops[k + 1]! <= t) k++;
    const gap = (tops[k + 1] ?? tops[k]! + this.swingS) - tops[k]!;
    return Math.cos(Math.PI * (k + Math.min(1, (t - tops[k]!) / gap)));
  }

  /** Takes the rope. `dragged`: the hand draws it (`drawTo`); otherwise it is drawn while held. */
  grab(dragged = false): boolean {
    const t = ms(this.elapsed);
    const last = this.pulls[this.pulls.length - 1];
    if (this.done || this.holding || (last !== undefined && t <= last.t)) return false;
    this.holding = true;
    this.dragged = dragged;
    this.grabbedAt = t;
    this.len = 0;
    return true;
  }

  /** A dragged rope: how far it has been drawn, as a share of the whole. It never runs back up the hand. */
  drawTo(share: number): void {
    if (this.holding && this.dragged) this.len = Math.max(this.len, Math.min(1, Math.max(0, share)));
  }

  /** Lets the rope go: the pull is recorded and the bell answers. */
  release(): BellClang | null {
    if (!this.holding) return null;
    this.holding = false;
    const t = this.grabbedAt;
    const len = ms(this.len);
    this.len = 0;
    this.pulls.push({ t, len });
    const on = this.onSwing(t);
    const weak = !on || len < this.pub.weakBelow;
    if (on) {
      this.rungTop = this.near(t);
      this.sounded.push(weak);
    }
    if (weak) this.weak += 1;
    return on ? (weak ? 'weak' : 'full') : 'off';
  }

  /** Advances the clock and a held pull; a rope drawn to its end, or held too long, lets itself go. */
  tick(dt: number): BellClang | null {
    if (this.done) return null;
    this.elapsed += dt;
    if (!this.holding) return null;
    if (!this.dragged) this.len = Math.min(1, this.len + dt / this.pub.pullS);
    const heldS = this.elapsed - this.grabbedAt;
    const spent = this.dragged ? heldS >= this.pub.pullS * DRAG_MAX : this.len >= 1;
    return spent || this.elapsed >= this.pub.timeLimitS ? this.release() : null;
  }

  answer(): BellAnswer {
    return { pulls: this.pulls.map((p) => ({ ...p })) };
  }
}

/** The bell's voice through the Web Audio API when the browser has one; a phone also buzzes. Failures are ignored. */
function clang(kind: BellClang): void {
  try {
    const Ctx = window.AudioContext;
    if (Ctx !== undefined) {
      const ctx = new Ctx();
      const lastsS = kind === 'full' ? 0.9 : 0.25;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(kind === 'full' ? 0.12 : 0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + lastsS);
      gain.connect(ctx.destination);
      // A hum and its partial for a true stroke; one dull note for a weak one.
      for (const hz of kind === 'full' ? [392, 988] : kind === 'weak' ? [330] : [180]) {
        const osc = ctx.createOscillator();
        osc.type = kind === 'off' ? 'square' : 'sine';
        osc.frequency.value = hz;
        osc.connect(gain);
        osc.start();
        osc.stop(ctx.currentTime + lastsS);
        osc.onended = () => void ctx.close().catch(() => undefined);
      }
    }
    navigator.vibrate?.(kind === 'full' ? 40 : 15);
  } catch {
    // No sound is fine: the bell and the marks on the board carry the same news.
  }
}

const stillOnly = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export const bellGame: MiniGameFactory = (host) => {
  const pub = host.pub as BellPublic;
  const model = new BellModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.bell;
  const piece = skin.pieces[0] ?? '';
  const still = stillOnly();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-bell-hint' },
    fill(C['minigame.bell.hint'], { station: skin.station, piece }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-bell-act' },
    C['minigame.bell.act'],
  );
  act.style.touchAction = 'none';
  // The count as text, for a reader that does not see the board: strokes rung of the strokes asked.
  const count = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-bell-count', role: 'status' });
  host.root.append(hint, act, count);

  const pixel = getComputedStyle(host.root).getPropertyValue('--wdi-font-pixel-text').trim() || 'sans-serif';
  const tower: Rect = { x: 6, y: 4, w: 96, h: 64 };
  const well: Rect = { x: 112, y: 4, w: 28, h: 64 };
  const pivot = { x: tower.x + tower.w / 2, y: tower.y + 16 };
  /** The rope's travel inside its well, in art pixels: the grip is 10 tall. */
  const travel = well.h - 4 - 10;
  let flashS = 0;
  let last: BellClang | null = null;

  const say = () => {
    const line = fill(
      C[
        model.state !== 'play'
          ? (`minigame.bell.${model.state}` as MinigameCopyId)
          : last !== null && last !== 'full'
            ? 'minigame.bell.weak'
            : 'minigame.bell.progress'
      ],
      { strokes: model.strokes, hour: pub.strokes },
    );
    if (count.textContent !== line) count.textContent = line;
    count.dataset.state = model.state;
    count.dataset.swing = model.onSwing() ? '1' : '0';
    count.dataset.weak = String(model.weak);
  };

  const drawBell = (g: CanvasRenderingContext2D) => {
    box(g, tower, COLORS.fog, skin.station);
    g.fillStyle = COLORS.ink;
    g.fillRect(tower.x + 6, tower.y + 11, tower.w - 12, tower.h - 15);
    // The headstock, then the bell under it, leaning with the swing (it hangs plumb under reduced motion).
    g.fillStyle = COLORS.fog;
    g.fillRect(pivot.x - 18, pivot.y - 3, 36, 4);
    g.save();
    g.translate(pivot.x, pivot.y);
    if (!still) g.rotate(model.lean() * 0.7);
    g.fillStyle =
      flashS > 0 ? COLORS.bone : last === 'full' || last === null ? COLORS.lantern : COLORS.mustard;
    g.fillRect(-3, 1, 6, 4);
    g.fillRect(-7, 5, 14, 9);
    g.fillRect(-10, 14, 20, 9);
    g.fillRect(-13, 23, 26, 5);
    g.fillStyle = COLORS.bone;
    g.fillRect(-2, 28, 4, 5);
    g.restore();
  };

  const drawRope = (g: CanvasRenderingContext2D) => {
    box(g, well, COLORS.slate);
    const top = well.y + 2;
    const zonePx = Math.max(3, Math.round(travel * model.zone));
    const on = model.onSwing();
    if (still) {
      // Reduced motion: the rope does not travel. Five lamps light one by one as it rises; the top one is the swing.
      const lamps = 5;
      const lit = on ? lamps : Math.min(lamps - 1, Math.floor(model.rise() * lamps));
      for (let i = 0; i < lamps; i++) {
        const y = well.y + well.h - 4 - (i + 1) * 11;
        const isTop = i === lamps - 1;
        box(g, { x: well.x + 6, y, w: 16, h: 9 }, i < lit ? (isTop ? COLORS.teal : COLORS.bone) : COLORS.ink);
      }
      return;
    }
    // The catch: the top of the rise, where a grab is on the swing.
    g.fillStyle = on ? COLORS.teal : COLORS.moon;
    g.fillRect(well.x + 2, top, well.w - 4, zonePx + 10);
    g.fillStyle = COLORS.slate;
    g.fillRect(well.x + 4, top + 2, well.w - 8, zonePx + 6);
    const y = model.holding
      ? top + Math.round(model.len * travel)
      : top + Math.round((1 - model.rise()) * travel);
    g.fillStyle = COLORS.bone;
    g.fillRect(well.x + well.w / 2 - 1, well.y + 1, 2, well.h - 2);
    // The grip: the striped wool a ringer holds.
    const stripes = [COLORS.blood, COLORS.bone, COLORS.moon, COLORS.bone, COLORS.blood];
    stripes.forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(well.x + well.w / 2 - 4, y + i * 2, 8, 2);
    });
    g.fillStyle = COLORS.bone;
    g.font = `6px ${pixel}`;
    g.fillText(piece, well.x + well.w + 3, well.y + 8, ART_W - well.x - well.w - 4);
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.slate;
    g.fillRect(0, 0, ART_W, ART_H);
    drawBell(g);
    drawRope(g);
    // The hour: one mark a stroke, teal for a true one and mustard for a weak one.
    for (let i = 0; i < pub.strokes; i++) {
      const weak = model.sounded[i];
      const tone = weak === undefined ? COLORS.fog : weak ? COLORS.mustard : COLORS.teal;
      box(g, { x: tower.x + i * 11, y: 73, w: 9, h: 9 }, tone);
    }
    // The weak clangs the ring forgives, and the one that spoils it.
    for (let i = 0; i <= pub.maxWeak; i++)
      box(g, { x: well.x + i * 8, y: 74, w: 6, h: 7 }, i < model.weak ? COLORS.magenta : COLORS.ink);
    // The time left.
    const left = Math.max(0, 1 - model.elapsed / pub.timeLimitS);
    g.fillStyle = COLORS.ink;
    g.fillRect(tower.x, 90, ART_W - 2 * tower.x, 4);
    g.fillStyle = left < 0.25 ? COLORS.magenta : COLORS.lantern;
    g.fillRect(tower.x, 90, Math.round((ART_W - 2 * tower.x) * left), 4);
    say();
  };

  const heard = (r: BellClang | null) => {
    if (r === null) return;
    last = r;
    flashS = r === 'full' ? 0.18 : 0.06;
    clang(r);
    say();
  };
  const grab = (e: Event, dragged: boolean) => {
    e.preventDefault();
    model.grab(dragged);
  };
  const letGo = () => heard(model.release());

  let fromY = 0;
  stage.canvas.addEventListener('pointerdown', (e) => {
    grab(e, true);
    fromY = stage.toArt(e).y;
    stage.canvas.setPointerCapture?.(e.pointerId);
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    model.drawTo((stage.toArt(e).y - fromY) / PULL_PX);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    stage.canvas.addEventListener(type, letGo);
  act.addEventListener('pointerdown', (e) => grab(e, false));
  // A touch the browser takes back lets the rope go, as a lifted finger does.
  for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const)
    act.addEventListener(type, letGo);
  const onKey = (e: KeyboardEvent, down: boolean) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    // Another control of the dialog keeps its own keys.
    const on = e.target instanceof Element ? e.target.closest('button') : null;
    if (on !== null && on !== act) return;
    e.preventDefault();
    if (down && !e.repeat) model.grab(false);
    else if (!down) letGo();
  };
  const keydown = (e: KeyboardEvent) => onKey(e, true);
  const keyup = (e: KeyboardEvent) => onKey(e, false);
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    heard(model.tick(dt));
    flashS = Math.max(0, flashS - dt);
    draw();
    if (model.done && !reported) {
      reported = true;
      act.disabled = true;
      const waitMs = model.state === 'rung' ? RUNG_HOLD_MS : SPOILED_HOLD_MS;
      hold = window.setTimeout(() => host.onDone(), waitMs);
    }
  });
  draw();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.done && !(model.state === 'rung'),
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      stage.destroy();
      hint.remove();
      act.remove();
      count.remove();
    },
  };
};
