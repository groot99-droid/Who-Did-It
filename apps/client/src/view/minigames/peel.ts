// The `peel` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `peel.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// Slide and pull. Loaves wait on the bench under the oven's mouth; drag one up into a place on the oven floor and it
// bakes at that place's heat, its gauge climbing beside it. Drag it back out while the gauge stands in the marked
// band: sooner and it goes back to the bench pale, later and the batch is lost. Several can bake at once. Keys: left
// and right pick a place, up slides a loaf in, down pulls it, Space does whichever the place wants.
import { loafState, type LoafState, type PeelAnswer, type PeelPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS, pieceAt } from './skin';
import { ART_H, ART_W, box, COLORS, createStage, loop } from './draw';

type Act = PeelAnswer['acts'][number];

export type { LoafState };
/** What the peel's last move came to. */
export type PeelResult = 'none' | 'wait' | 'slid' | 'pale' | 'baked' | 'spoiled';

/** A lost batch holds this long before it reports, so the loaf can be seen before the dialog sends. */
const FAIL_HOLD_MS = 900;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/** What a loaf is at an age in oven-seconds: the rule's own reading. */
export { loafState };

/**
 * The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays and repeats
 * that replay (`peelOutcome`) move by move, so the batch on the screen is the batch the server will find.
 */
export class PeelModel {
  /** When the loaf at each place went in, or null for an empty place. */
  readonly inAt: Array<number | null>;
  readonly acts: Act[] = [];
  bench: number;
  baked = 0;
  spoiled = false;
  /** Seconds since the first tick. */
  elapsed = 0;
  /** The place the keys and the control work on. */
  selected = 0;
  last: PeelResult = 'none';
  lastAt = -Infinity;
  private lastT = -Infinity;

  constructor(readonly pub: PeelPublic) {
    this.inAt = pub.heats.map(() => null);
    this.bench = pub.loaves;
  }

  get won(): boolean {
    return this.baked >= this.pub.loaves;
  }

  get late(): boolean {
    return this.elapsed > this.pub.timeLimitS;
  }

  get done(): boolean {
    return this.won || this.spoiled || this.late;
  }

  /** The age of the loaf at `slot` in oven-seconds at time `t`; 0 for an empty place. */
  age(slot: number, t = this.elapsed): number {
    const at = this.inAt[slot];
    return at === null || at === undefined ? 0 : Math.max(0, t - at) * this.pub.heats[slot]!;
  }

  state(slot: number): LoafState | 'empty' {
    return this.inAt[slot] === null ? 'empty' : loafState(this.pub, this.age(slot));
  }

  select(slot: number): void {
    this.selected = Math.min(this.inAt.length - 1, Math.max(0, Math.round(slot)));
  }

  private note(result: PeelResult): PeelResult {
    this.last = result;
    this.lastAt = this.elapsed;
    return result;
  }

  /** One move of the peel at `slot`: a loaf slides in where the place is empty, the loaf comes out where it is not. */
  act(slot = this.selected): PeelResult {
    if (this.done || slot < 0 || slot >= this.inAt.length) return 'none';
    const t = round3(this.elapsed);
    if (t - this.lastT < this.pub.gapS) return 'wait';
    const at = this.inAt[slot]!;
    if (at === null && this.bench <= 0) return 'none';
    this.lastT = t;
    this.acts.push({ t, slot });
    if (at === null) {
      this.bench -= 1;
      this.inAt[slot] = t;
      return this.note('slid');
    }
    const state = loafState(this.pub, this.age(slot, t));
    this.inAt[slot] = null;
    if (state === 'pale') {
      this.bench += 1;
      return this.note('pale');
    }
    if (state === 'baked') {
      this.baked += 1;
      return this.note('baked');
    }
    this.spoiled = true;
    return this.note('spoiled');
  }

  /** Slides a loaf in at `slot` if the place is empty; pulls nothing. */
  slide(slot = this.selected): PeelResult {
    return this.inAt[slot] === null ? this.act(slot) : 'none';
  }

  /** Pulls the loaf at `slot` if there is one; slides nothing in. */
  pull(slot = this.selected): PeelResult {
    return this.inAt[slot] === null ? 'none' : this.act(slot);
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    // A loaf left in past burning spoils the batch where it lies.
    if (this.inAt.some((_, slot) => this.state(slot) === 'burnt')) {
      this.spoiled = true;
      this.note('spoiled');
    }
  }

  answer(): PeelAnswer {
    return { acts: this.acts.map((a) => ({ ...a })) };
  }
}

// The oven in art pixels: the floor's places side by side above the mouth, the bench below it.
const FLOOR_X = 16;
const FLOOR_W = 128;
const OVEN_Y = 10;
const MOUTH_Y = 60;
const LOAF_Y = 38;
const GAUGE_Y = 15;
const GAUGE_H = 40;
const BENCH_Y = 80;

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

export const peelGame: MiniGameFactory = (host) => {
  const pub = host.pub as PeelPublic;
  const model = new PeelModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.peel;
  const still = reducedMotion();
  const stage = createStage(host.root);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-peel-hint' },
    fill(C['minigame.peel.hint'], { station: skin.station, piece: pieceAt(skin, 0) }),
  );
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
  host.root.append(hint, status, act);
  const n = pub.heats.length;
  const slotW = FLOOR_W / n;
  const slotX = (slot: number) => Math.round(FLOOR_X + slot * slotW);
  const loafRx = Math.max(5, Math.min(9, Math.round(slotW / 2) - 7));
  const hottest = Math.max(...pub.heats);
  const coolest = Math.min(...pub.heats);
  /** What the pointer carries: a loaf off the bench, or the loaf of a place; and where the pointer is. */
  let carry: { from: 'bench' } | { from: 'oven'; slot: number } | null = null;
  let at = { x: 0, y: 0 };

  const sync = () => {
    const phase = model.won ? 'baked' : model.spoiled ? 'spoiled' : model.late ? 'late' : 'play';
    const text = fill(
      C[phase === 'play' ? 'minigame.peel.progress' : (`minigame.peel.${phase}` as MinigameCopyId)],
      {
        baked: model.baked,
        loaves: pub.loaves,
      },
    );
    if (status.textContent !== text) status.textContent = text;
    const set = (key: string, value: string) => {
      if (status.dataset[key] !== value) status.dataset[key] = value;
    };
    set('phase', phase);
    set('selected', String(model.selected));
    set('bench', String(model.bench));
    set('states', pub.heats.map((_, slot) => model.state(slot)).join(','));
    set('last', model.last);
  };

  const draw = () => {
    const g = stage.ctx;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    const left = Math.max(0, 1 - model.elapsed / pub.timeLimitS);
    g.fillStyle = left < 0.25 ? COLORS.mustard : COLORS.fog;
    g.fillRect(FLOOR_X - 6, 3, Math.round((FLOOR_W + 12) * left), 2);
    // The oven: its floor's places, each as warm as its heat, and the mouth's lintel under them.
    box(g, { x: FLOOR_X - 6, y: OVEN_Y - 2, w: FLOOR_W + 12, h: MOUTH_Y - OVEN_Y + 4 }, COLORS.slate);
    for (let slot = 0; slot < n; slot++) {
      const x = slotX(slot);
      const w = Math.round(slotW) - 2;
      const warm = hottest > coolest ? (pub.heats[slot]! - coolest) / (hottest - coolest) : 0.5;
      g.fillStyle = COLORS.ink;
      g.fillRect(x + 1, OVEN_Y, w, MOUTH_Y - OVEN_Y - 2);
      g.globalAlpha = 0.25 + warm * 0.5;
      g.fillStyle = COLORS.blood;
      g.fillRect(x + 1, OVEN_Y, w, MOUTH_Y - OVEN_Y - 2);
      g.globalAlpha = 1;
      // The gauge: the baked band, the burning line above it, and the loaf's mark climbing.
      const gx = x + w - 4;
      const yAt = (age: number) => Math.round(GAUGE_Y + GAUGE_H * (1 - Math.min(1, age / pub.burnAfterS)));
      g.fillStyle = COLORS.slate;
      g.fillRect(gx, GAUGE_Y, 4, GAUGE_H);
      g.fillStyle = COLORS.blood;
      g.fillRect(gx, GAUGE_Y - 2, 4, 2);
      const state = model.state(slot);
      g.fillStyle = state === 'baked' ? COLORS.teal : COLORS.moon;
      g.fillRect(gx, yAt(pub.bakeS + pub.bandS), 4, yAt(pub.bakeS) - yAt(pub.bakeS + pub.bandS));
      const pulled = carry?.from === 'oven' && carry.slot === slot;
      if (state !== 'empty') {
        g.fillStyle = COLORS.bone;
        g.fillRect(gx - 2, yAt(model.age(slot)) - 1, 8, 2);
        const cx = pulled ? Math.round(at.x) : x + Math.round((w - 4) / 2);
        const cy = pulled ? Math.round(Math.max(LOAF_Y, at.y)) : LOAF_Y;
        loaf(g, pub, cx, cy, loafRx, model.age(slot));
        if (state === 'burnt' && !still) {
          g.fillStyle = COLORS.fog;
          const puff = Math.floor(model.elapsed * 6) % 3;
          g.fillRect(cx - 2 + puff, cy - 10 - puff * 2, 2, 2);
          g.fillRect(cx + 2 - puff, cy - 14 - puff, 2, 2);
        }
      }
      if (slot === model.selected) {
        g.strokeStyle = COLORS.bone;
        g.lineWidth = 1;
        g.strokeRect(x + 1.5, OVEN_Y + 0.5, w - 1, MOUTH_Y - OVEN_Y - 3);
        // The peel's blade waits at the place the keys and the control work on.
        g.fillStyle = COLORS.bone;
        g.fillRect(x + 3, MOUTH_Y + 2, w - 10, 2);
        g.fillRect(x + Math.round((w - 6) / 2), MOUTH_Y + 4, 2, 8);
      }
    }
    box(g, { x: FLOOR_X - 6, y: MOUTH_Y - 2, w: FLOOR_W + 12, h: 3 }, COLORS.fog);
    // The bench: the loaves that wait on the left, the baked ones cooling on the right.
    box(g, { x: FLOOR_X - 6, y: BENCH_Y + 8, w: FLOOR_W + 12, h: 6 }, COLORS.slate);
    const waiting = model.bench - (carry?.from === 'bench' ? 1 : 0);
    for (let i = 0; i < waiting; i++) loaf(g, pub, FLOOR_X + 6 + i * 15, BENCH_Y, 6, 0);
    for (let i = 0; i < model.baked; i++) loaf(g, pub, FLOOR_X + FLOOR_W - 6 - i * 15, BENCH_Y, 6, pub.bakeS);
    if (carry?.from === 'bench') loaf(g, pub, Math.round(at.x), Math.round(at.y), 6, 0);
    if (model.elapsed - model.lastAt < 0.45 && model.last !== 'none' && model.last !== 'slid') {
      g.strokeStyle =
        model.last === 'baked' ? COLORS.teal : model.last === 'spoiled' ? COLORS.blood : COLORS.mustard;
      g.lineWidth = 1;
      g.strokeRect(FLOOR_X - 5.5, OVEN_Y - 1.5, FLOOR_W + 11, MOUTH_Y - OVEN_Y + 3);
    }
    sync();
  };

  const slotAt = (x: number) => Math.min(n - 1, Math.max(0, Math.floor((x - FLOOR_X) / slotW)));
  stage.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (model.done) return;
    stage.canvas.setPointerCapture?.(e.pointerId);
    at = stage.toArt(e);
    if (at.y >= MOUTH_Y) {
      carry = model.bench > 0 ? { from: 'bench' } : null;
      return;
    }
    const slot = slotAt(at.x);
    model.select(slot);
    carry = model.inAt[slot] === null ? null : { from: 'oven', slot };
  });
  stage.canvas.addEventListener('pointermove', (e) => {
    if (carry !== null) at = stage.toArt(e);
  });
  stage.canvas.addEventListener('pointerup', (e) => {
    const p = stage.toArt(e);
    if (carry?.from === 'bench' && p.y < MOUTH_Y) {
      model.select(slotAt(p.x));
      model.slide();
    } else if (carry?.from === 'oven' && p.y >= MOUTH_Y) {
      model.pull(carry.slot);
    }
    carry = null;
  });
  stage.canvas.addEventListener('pointercancel', () => {
    carry = null;
  });

  act.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    model.act();
  });
  const keydown = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) model.act();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      model.select(model.selected + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!e.repeat) model.slide();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!e.repeat) model.pull();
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
