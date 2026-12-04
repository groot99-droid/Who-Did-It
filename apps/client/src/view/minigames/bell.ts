// The `bell` widget (GDD 3.35, A620, reworked after the owner's play). BUILDER-OWNED: this file and `bell.test.ts`
// beside it belong to the kind's builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2
// the rules every widget keeps (touch at 1280x720 and on a phone, reduced motion, the answer a record of play).
//
// The bell swings from one end of its arc to the other. At each end it hangs for a moment, and a pull in that moment
// rings a stroke of the hour: Perfect in the middle of it, Good at its edges. A pull at any other time is Early or
// Late (or Already rung) and is a weak pull; only a few are forgiven. The goal, the stroke count, the weak count and
// the verdict of every pull are plain words and numerals in the page; the canvas draws the bell, its arc and the ends
// of the arc. The record is the time of every pull, which the server replays (`rules/minigames/bell.ts`, `bellRead`);
// `BellModel` repeats that replay so the board knows when the ring is over.
import { bellJudge, type BellAnswer, type BellPublic, type BellVerdict } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C, type MinigameCopyId } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';
import { COLORS, loop } from './draw';

/** A finished board holds this long before it reports, so the last word is read. */
const RUNG_HOLD_MS = 1500;
const SPOILED_HOLD_MS = 2400;
/** A pull's verdict stays on the board this long, then the board goes back to the cue. */
const CALL_S = 1.3;
/** The widest the bell swings, in radians from the plumb line. */
const SWING = 0.95;

export type BellState = 'play' | 'rung' | 'spoiled' | 'late';

const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays. */
export class BellModel {
  /** Seconds since the first tick. */
  elapsed = 0;
  /** Every pull so far: the answer. */
  readonly pulls: number[] = [];
  /** The verdict of every pull, in order. */
  readonly verdicts: BellVerdict[] = [];
  strokes = 0;
  perfect = 0;
  weak = 0;
  /** The top index of the last stroke sounded, -1 before the first. */
  rungTop = -1;

  constructor(readonly pub: BellPublic) {}

  get state(): BellState {
    if (this.weak > this.pub.maxWeak) return 'spoiled';
    if (this.strokes >= this.pub.strokes) return 'rung';
    return this.elapsed >= this.pub.timeLimitS ? 'late' : 'play';
  }

  get done(): boolean {
    return this.state !== 'play';
  }

  /** The index of the first top whose moment has not ended and that has not been rung: the end the bell is heading to. */
  get next(): number {
    const { tops, bandS } = this.pub;
    for (let i = Math.max(0, this.rungTop + 1); i < tops.length; i++)
      if (tops[i]! + bandS / 2 >= this.elapsed) return i;
    return tops.length - 1;
  }

  /** Whether a pull now would ring a stroke. */
  get onSwing(): boolean {
    const v = bellJudge(this.pub, this.rungTop, this.elapsed).verdict;
    return v === 'perfect' || v === 'good';
  }

  /** The time a swing takes into top `k`, as the board was dealt it. */
  private gap(k: number): number {
    const { tops, periodS } = this.pub;
    return k > 0 ? tops[k]! - tops[k - 1]! : periodS;
  }

  /** Where the bell hangs at `t`, -1 to 1: at an end of its arc when it is at a top. */
  lean(t = this.elapsed): number {
    const { tops, periodS } = this.pub;
    const first = tops[0] ?? 0;
    if (t <= first) return Math.cos(Math.PI * Math.min(1, (first - t) / periodS));
    let k = 0;
    while (k + 1 < tops.length && tops[k + 1]! <= t) k++;
    const gap = (tops[k + 1] ?? tops[k]! + periodS) - tops[k]!;
    return Math.cos(Math.PI * (k + Math.min(1, (t - tops[k]!) / gap)));
  }

  /** Where the end `k` is, -1 (left) or 1 (right): the bell stands at +1 at the first top and alternates. */
  endOf(k: number): number {
    return k % 2 === 0 ? 1 : -1;
  }

  /** How far along the arc, 0 to 1 of the way from the plumb line to the end, the moment of top `k` begins. */
  zoneStart(k: number): number {
    return Math.cos((Math.PI * (this.pub.bandS / 2)) / this.gap(k));
  }

  /** Pulls the rope: the verdict, or null when the board is over or the pull is at the same instant as the last. */
  pull(): BellVerdict | null {
    const t = ms(this.elapsed);
    const last = this.pulls[this.pulls.length - 1];
    if (this.done || t > this.pub.timeLimitS || (last !== undefined && t <= last)) return null;
    const j = bellJudge(this.pub, this.rungTop, t);
    this.pulls.push(t);
    this.verdicts.push(j.verdict);
    if (j.verdict === 'perfect' || j.verdict === 'good') {
      this.rungTop = j.top;
      this.strokes += 1;
      if (j.verdict === 'perfect') this.perfect += 1;
    } else this.weak += 1;
    return j.verdict;
  }

  tick(dt: number): void {
    if (!this.done) this.elapsed += dt;
  }

  answer(): BellAnswer {
    return { pulls: [...this.pulls] };
  }
}

/** The bell's voice through the Web Audio API when the browser has one; a phone also buzzes. Failures are ignored. */
function clang(verdict: BellVerdict): void {
  try {
    const Ctx = window.AudioContext;
    const rang = verdict === 'perfect' || verdict === 'good';
    if (Ctx !== undefined) {
      const ctx = new Ctx();
      const lastsS = rang ? 0.9 : 0.2;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(rang ? (verdict === 'perfect' ? 0.14 : 0.1) : 0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + lastsS);
      gain.connect(ctx.destination);
      // A hum and its partial for a stroke; one dull note for a weak pull.
      for (const hz of rang ? [392, 988] : [180]) {
        const osc = ctx.createOscillator();
        osc.type = rang ? 'sine' : 'square';
        osc.frequency.value = hz;
        osc.connect(gain);
        osc.start();
        osc.stop(ctx.currentTime + lastsS);
        osc.onended = () => void ctx.close().catch(() => undefined);
      }
    }
    navigator.vibrate?.(rang ? 40 : 15);
  } catch {
    // No sound is fine: the words and the colours carry the same news.
  }
}

/** The widget's own look: flat dark panels, one amber accent, mono numerals; every value a token of the theme. */
const STYLE = `
.wdi-bell { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--wdi-space-2); width: 100%; min-width: 0; }
.wdi-bell > * { min-width: 0; }
.wdi-bell__goal { margin: 0; color: var(--wdi-text); font-size: var(--wdi-text-md); line-height: 1.35; }
.wdi-bell__card { display: grid; gap: var(--wdi-space-2); padding: var(--wdi-space-2) var(--wdi-space-3); background: var(--wdi-ink);
  border: 1px solid var(--wdi-hairline); border-radius: var(--wdi-radius-md); touch-action: none; user-select: none;
  -webkit-user-select: none; cursor: pointer; }
.wdi-bell__readout { display: grid; grid-template-columns: 1fr auto 1fr; align-items: baseline; gap: var(--wdi-space-2); }
.wdi-bell__count { font-family: var(--wdi-font-dossier-mono); font-size: var(--wdi-text-xs); color: var(--wdi-text-muted);
  text-transform: uppercase; letter-spacing: 0.04em; white-space: nowrap; }
.wdi-bell__count b { font-size: 1.75rem; line-height: 1; color: var(--wdi-mustard); font-weight: 700; letter-spacing: 0; }
.wdi-bell__hour { white-space: nowrap; font-family: var(--wdi-font-display); font-size: clamp(0.875rem, 4vw, 1.125rem); color: var(--wdi-text);
  letter-spacing: var(--wdi-tracking-display); text-transform: uppercase; text-align: center; }
.wdi-bell__weak { font-family: var(--wdi-font-dossier-mono); font-size: var(--wdi-text-xs); color: var(--wdi-text-muted);
  text-transform: uppercase; letter-spacing: 0.04em; text-align: right; white-space: nowrap; }
.wdi-bell__weak b { font-size: 1.25rem; color: var(--wdi-text); }
.wdi-bell__weak[data-last='1'] b { color: var(--wdi-magenta); }
.wdi-bell canvas { display: block; width: 100%; aspect-ratio: 12 / 5; }
.wdi-bell__call { min-height: 2.5rem; display: grid; place-items: center; text-align: center; gap: 2px; }
.wdi-bell__word { font-family: var(--wdi-font-display); font-size: 1.75rem; font-weight: 700; line-height: 1;
  text-transform: uppercase; letter-spacing: var(--wdi-tracking-display); color: var(--wdi-text-muted); }
.wdi-bell__call[data-tone='cue'] .wdi-bell__word { color: var(--wdi-teal); }
.wdi-bell__call[data-tone='perfect'] .wdi-bell__word { color: var(--wdi-mustard); }
.wdi-bell__call[data-tone='good'] .wdi-bell__word { color: var(--wdi-teal); }
.wdi-bell__call[data-tone='weak'] .wdi-bell__word { color: var(--wdi-magenta); }
.wdi-bell__call[data-tone='won'] .wdi-bell__word, .wdi-bell__call[data-tone='lost'] .wdi-bell__word {
  font-size: 1.25rem; line-height: 1.2; letter-spacing: 0; text-transform: none; font-family: var(--wdi-font-text); }
.wdi-bell__call[data-tone='won'] .wdi-bell__word { color: var(--wdi-teal); }
.wdi-bell__call[data-tone='lost'] .wdi-bell__word { color: var(--wdi-magenta); }
.wdi-bell__pips { display: flex; gap: var(--wdi-space-2); justify-content: center; flex-wrap: wrap; }
.wdi-bell__pip { width: 1.25rem; height: 1.25rem; border-radius: var(--wdi-radius-sm); background: var(--wdi-slate);
  border: 1px solid var(--wdi-hairline); }
.wdi-bell__pip[data-v='perfect'] { background: var(--wdi-mustard); border-color: var(--wdi-mustard); }
.wdi-bell__pip[data-v='good'] { background: var(--wdi-teal); border-color: var(--wdi-teal); }
.wdi-bell__how { margin: 0; color: var(--wdi-text); font-size: var(--wdi-text-sm); line-height: 1.35; text-align: center; }
.wdi-bell__how b { font-weight: 600; }
.wdi-bell__act { width: 100%; min-height: 3rem; font-size: var(--wdi-display-md); touch-action: none; }
.wdi-bell__act:disabled { opacity: 0.5; cursor: default; }
`;

export const bellGame: MiniGameFactory = (host) => {
  const pub = host.pub as BellPublic;
  const model = new BellModel(pub);
  const skin = host.skin ?? DEFAULT_SKINS.bell;
  const still = reducedMotion();

  const words = C['minigame.bell.hourWords'].split(' ');
  const hourWord = words[pub.strokes - 1] ?? String(pub.strokes);
  const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  /** A template's `{n}` as a bold numeral. */
  const withNumeral = (id: MinigameCopyId, n: number): Array<Node | string> => {
    const [pre = '', post = ''] = fill(C[id], { hour: pub.strokes, n: '\u0000' }).split('\u0000');
    return [pre, h('b', {}, String(n)), post];
  };

  const style = h('style', {}, STYLE);
  const goal = h(
    'p',
    { class: 'wdi-bell__goal', 'data-testid': 'minigame-bell-hint' },
    fill(C['minigame.bell.hint'], { hour: hourWord, maxWeak: pub.maxWeak, station: skin.station }),
  );
  const count = h('span', {
    class: 'wdi-bell__count',
    'data-testid': 'minigame-bell-stroke',
    'aria-hidden': 'true',
  });
  const hour = h(
    'span',
    { class: 'wdi-bell__hour', 'aria-hidden': 'true' },
    fill(C['minigame.bell.hourName'], { hour: title(hourWord) }),
  );
  const weakEl = h('span', {
    class: 'wdi-bell__weak',
    'data-testid': 'minigame-bell-weak',
    'aria-hidden': 'true',
  });
  const canvas = h('canvas', { 'data-testid': 'minigame-bell-stage', 'aria-hidden': 'true' });
  const word = h('span', { class: 'wdi-bell__word' });
  const call = h(
    'div',
    { class: 'wdi-bell__call', 'data-testid': 'minigame-bell-call', 'aria-hidden': 'true' },
    word,
  );
  const pips = h('div', { class: 'wdi-bell__pips', 'aria-hidden': 'true' });
  for (let i = 0; i < pub.strokes; i++) pips.append(h('span', { class: 'wdi-bell__pip' }));
  const card = h(
    'div',
    { class: 'wdi-bell__card', 'data-testid': 'minigame-bell-card' },
    h('div', { class: 'wdi-bell__readout' }, count, hour, weakEl),
    canvas,
    call,
    pips,
  );
  const how = h(
    'p',
    { class: 'wdi-bell__how' },
    h('b', {}, C['minigame.bell.how']),
    ' ',
    C['minigame.bell.keys'],
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary wdi-bell__act', 'data-testid': 'minigame-bell-act' },
    C['minigame.bell.act'],
  );
  // The play as text, for a reader that does not see the board.
  const status = h('p', { class: 'wdi-sr-only', 'data-testid': 'minigame-bell-count', role: 'status' });
  const wrap = h('div', { class: 'wdi-bell' }, style, goal, card, how, act, status);
  host.root.append(wrap);

  const g = canvas.getContext('2d');
  let dpr = 1;
  let cw = 0;
  let ch = 0;
  /** A pull's drop of the rope, seconds left, and the bell's flash. */
  let ropeS = 0;
  let flashS = 0;
  let lastVerdict: BellVerdict | null = null;
  let calledS = 0;

  const fit = () => {
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    if (w === cw && hgt === ch && ratio === dpr) return;
    cw = w;
    ch = hgt;
    dpr = ratio;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(hgt * dpr));
  };

  const draw = () => {
    if (g === null) return;
    fit();
    if (cw < 2 || ch < 2) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cw, ch);
    const pivot = { x: cw / 2, y: Math.max(18, ch * 0.1) };
    const len = Math.min((ch - pivot.y - 14) / 1.2, (cw / 2 - 40) / (1.1 * Math.sin(SWING)));
    const trackR = len * 1.12 + 8;
    const u = len / 130;
    const inSwing = model.onSwing && !model.done;
    const heading = model.next;

    // The beam the bell hangs from.
    g.fillStyle = COLORS.fog;
    g.fillRect(12, pivot.y - 9, cw - 24, 8);

    // The arc the bell travels, and the two ends of it where a pull rings.
    g.lineCap = 'round';
    g.lineWidth = 12 * Math.max(0.7, u);
    g.strokeStyle = COLORS.slate;
    g.beginPath();
    g.arc(pivot.x, pivot.y, trackR, Math.PI / 2 - SWING, Math.PI / 2 + SWING);
    g.stroke();
    for (const k of [heading, heading + 1]) {
      if (k >= pub.tops.length) continue;
      const end = model.endOf(k);
      // The moment starts where the bell is `zoneStart` of the way from plumb to the end of the arc (a cosine swing).
      const ang0 = Math.PI / 2 - end * model.zoneStart(k) * SWING;
      const ang1 = Math.PI / 2 - end * SWING;
      const live = k === heading && inSwing;
      g.strokeStyle = COLORS.teal;
      g.globalAlpha = live ? 1 : k === heading ? 0.75 : 0.4;
      g.lineWidth = (live ? 16 : 12) * Math.max(0.7, u);
      g.beginPath();
      g.arc(pivot.x, pivot.y, trackR, Math.min(ang0, ang1), Math.max(ang0, ang1));
      g.stroke();
      g.globalAlpha = 1;
    }

    // The rope, to the right of the beam: it drops when it is pulled.
    const drop = still ? 0 : Math.min(1, ropeS / 0.22) * 16 * Math.max(0.7, u);
    const rx = cw - 28;
    g.strokeStyle = COLORS.bone;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(rx, pivot.y - 1);
    g.lineTo(rx, pivot.y + 34 + drop);
    g.stroke();
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 === 0 ? COLORS.blood : COLORS.bone;
      g.fillRect(rx - 5, pivot.y + 34 + drop + i * 5, 10, 5);
    }

    // The bell, hung from the beam and leaning with the swing.
    const k = len / 96;
    const y0 = len - 66 * k;
    // (the bell's lip and its clapper reach `len` and a little beyond: the arc is drawn outside both)
    g.save();
    g.translate(pivot.x, pivot.y);
    g.rotate(-model.lean() * SWING);
    g.strokeStyle = COLORS.bone;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, y0);
    g.stroke();
    g.beginPath();
    g.moveTo(-10 * k, y0 + 10 * k);
    g.quadraticCurveTo(-10 * k, y0, 0, y0);
    g.quadraticCurveTo(10 * k, y0, 10 * k, y0 + 10 * k);
    g.bezierCurveTo(11 * k, y0 + 30 * k, 16 * k, y0 + 40 * k, 28 * k, y0 + 50 * k);
    g.lineTo(28 * k, y0 + 56 * k);
    g.lineTo(-28 * k, y0 + 56 * k);
    g.lineTo(-28 * k, y0 + 50 * k);
    g.bezierCurveTo(-16 * k, y0 + 40 * k, -11 * k, y0 + 30 * k, -10 * k, y0 + 10 * k);
    g.closePath();
    g.fillStyle = flashS > 0 && !still ? COLORS.bone : inSwing ? COLORS.mustard : COLORS.lantern;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = COLORS.ink;
    g.stroke();
    g.fillStyle = COLORS.ink;
    g.fillRect(-26 * k, y0 + 49 * k, 52 * k, 3 * k);
    g.beginPath();
    g.arc(0, y0 + 62 * k, 5 * k, 0, Math.PI * 2);
    g.fillStyle = COLORS.bone;
    g.fill();
    g.restore();
    g.fillStyle = COLORS.bone;
    g.beginPath();
    g.arc(pivot.x, pivot.y, 5, 0, Math.PI * 2);
    g.fill();
  };

  /** The words and numerals off the page, from the model. */
  const tell = () => {
    const n = Math.min(pub.strokes, Math.max(1, model.strokes + (model.state === 'play' ? 1 : 0)));
    count.replaceChildren(...withNumeral('minigame.bell.stroke', n));
    weakEl.replaceChildren(
      ...fill(C['minigame.bell.weakCount'], { weak: '\u0000', max: pub.maxWeak })
        .split('\u0000')
        .flatMap((part, i) => (i === 0 ? [part] : [h('b', {}, String(model.weak)), part])),
    );
    weakEl.dataset.last =
      lastVerdict !== null && model.weak > 0 && calledS > 0 && isWeak(lastVerdict) ? '1' : '0';
    pips.childNodes.forEach((pip, i) => {
      const v = model.verdicts.filter((x) => x === 'perfect' || x === 'good')[i];
      if (pip instanceof HTMLElement) pip.dataset.v = v ?? '';
    });
    // The call under the bell: the end of the ring, the last pull, the cue.
    let tone: string;
    let main: string;
    if (model.state !== 'play') {
      tone = model.state === 'rung' ? 'won' : 'lost';
      main = fill(C[`minigame.bell.${model.state}` as MinigameCopyId], { hour: hourWord });
    } else if (lastVerdict !== null && calledS > 0) {
      tone = isWeak(lastVerdict) ? 'weak' : lastVerdict;
      main = C[`minigame.bell.verdict.${lastVerdict}` as MinigameCopyId];
    } else if (model.onSwing) {
      tone = 'cue';
      main = C['minigame.bell.now'];
    } else {
      tone = 'idle';
      main = C['minigame.bell.wait'];
    }
    if (word.textContent !== main) word.textContent = main;
    call.dataset.tone = tone;
    const line =
      model.state === 'play'
        ? `${fill(C['minigame.bell.stroke'], { hour: pub.strokes, n })}. ${fill(C['minigame.bell.weakCount'], { weak: model.weak, max: pub.maxWeak })}. ${main}.`
        : main;
    if (status.textContent !== line) status.textContent = line;
    // What the board shows, for a test that plays it by hand.
    const d = status.dataset;
    d.state = model.state;
    d.swing = model.onSwing && !model.done ? '1' : '0';
    d.strokes = String(model.strokes);
    d.perfect = String(model.perfect);
    d.weak = String(model.weak);
    d.last = lastVerdict ?? '';
    d.hour = String(pub.strokes);
    d.maxWeak = String(pub.maxWeak);
    d.at = model.elapsed.toFixed(3);
    d.top = String(model.next);
  };

  const heard = (v: BellVerdict | null) => {
    if (v === null) return;
    lastVerdict = v;
    calledS = CALL_S;
    ropeS = 0.22;
    flashS = isWeak(v) ? 0 : 0.2;
    clang(v);
    tell();
    draw();
  };
  const pull = (e?: Event) => {
    e?.preventDefault();
    heard(model.pull());
  };
  // A press anywhere on the card, or on the control, is the pull; the keys too.
  card.addEventListener('pointerdown', pull);
  act.addEventListener('pointerdown', pull);
  // Space or Enter anywhere on the board, but never over another control: Step away and Done keep their keys.
  const elsewhere = (e: KeyboardEvent) =>
    e.target instanceof HTMLElement && e.target !== act && e.target.closest('button, a, input') !== null;
  const keydown = (e: KeyboardEvent) => {
    if ((e.key !== ' ' && e.key !== 'Enter') || elsewhere(e)) return;
    e.preventDefault();
    if (!e.repeat) pull();
  };
  window.addEventListener('keydown', keydown);

  let reported = false;
  let hold = 0;
  const halt = loop((dt) => {
    model.tick(dt);
    ropeS = Math.max(0, ropeS - dt);
    flashS = Math.max(0, flashS - dt);
    calledS = Math.max(0, calledS - dt);
    draw();
    tell();
    if (model.done && !reported) {
      reported = true;
      act.disabled = true;
      hold = window.setTimeout(() => host.onDone(), model.state === 'rung' ? RUNG_HOLD_MS : SPOILED_HOLD_MS);
    }
  });
  draw();
  tell();
  return {
    answer: () => model.answer(),
    // A lost board is dealt again by the dialog and not sent (GDD 3.35).
    lost: () => model.done && model.state !== 'rung',
    destroy() {
      window.clearTimeout(hold);
      halt();
      window.removeEventListener('keydown', keydown);
      wrap.remove();
    },
  };
};

const isWeak = (v: BellVerdict): boolean => v !== 'perfect' && v !== 'good';
