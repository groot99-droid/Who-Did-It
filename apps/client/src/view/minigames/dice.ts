// The `dice` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `dice.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion: no tumble, a settle).
//
// A SERVED kind: the server holds every die. The widget sends the record so far with `host.submit`, and the server's
// word comes back through `reveal` (`S2C.minigameEnd`): `done` false is a step, `done` true the end, after which the
// dialog closes by itself. The widget shows only what a reveal has told it; it never guesses a die. The faces that
// flicker while dice tumble are a clock's, for the eye only.
//
// The game (`rules/minigames/dice.ts`): lay a stake, see the throw, then keep some dice and throw the rest again, or
// stand. The house throws once more than the seat did, so the board counts the throws it will get.
//   Pointer: tap a stake, tap a die to keep it (tap again to let it go), the Throw control, the Stand control.
//   Keys: 1 to 9 keep or free a die (a stake before the first throw), Left and Right move along the dice (or the
//   stakes), Up and Down keep or free the die under the mark, Enter throws, 0 or Space stands.
import type { DiceAnswer, DicePublic, DiceReveal } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory, MiniGameEnd } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, COLORS, createStage, inside, loop, type Rect } from './draw';

/** A record sent and not answered frees the controls again after this long (a refused stake sends no word back). */
export const UNLOCK_MS = 4000;
/** How long thrown dice tumble, and how long each of the house's throws lies before its next, in seconds. */
const TUMBLE_S = 0.4;
const HOUSE_BEAT_S = 0.3;
/** The dialog closes a moment after the last word (`END_HOLD_MS`), so the house's whole turn is shown inside this. */
const HOUSE_SHOW_S = 0.9;

/** Lines the deck does not hold yet (asked of the coordinator); the fallback is what the control says until it does. */
const line = (id: string, fallback: string): string => (C as Record<string, string>)[id] ?? fallback;

export type DicePhase = 'stake' | 'wait' | 'play' | 'done';

/** The record the server has answered, the one on its way, and what the seat has marked to keep. */
export class DiceModel {
  /** The record the server has read. */
  moves: number[] = [];
  /** The record sent and not yet answered. */
  sent: number[] | null = null;
  /** The last record sent since the server's last word, kept when `sent` is forgotten: a late word is read against it. */
  private tried: number[] | null = null;
  /** The index of the stake to lay. */
  stake = 0;
  /** The dice marked to keep, as the rule's mask (bit i is die i). */
  held = 0;
  /** The die under the keyboard's mark. */
  cursor = 0;
  last: DiceReveal | null = null;
  end: MiniGameEnd | null = null;

  constructor(readonly pub: DicePublic) {}

  /** The mask with every die kept: a stand. */
  get full(): number {
    return (1 << this.pub.dice) - 1;
  }

  get phase(): DicePhase {
    if (this.end?.done) return 'done';
    if (this.sent) return 'wait';
    return this.moves.length === 0 ? 'stake' : 'play';
  }

  /** What the stake to lay is, in Scrip. */
  get stakeScrip(): number {
    return this.pub.stakes[this.stake] ?? 0;
  }

  /** Throws the house will take if the seat stands now, and if it throws once more first. */
  get houseThrows(): number {
    return (this.last?.throws ?? 1) + this.pub.houseExtra;
  }

  isHeld(die: number): boolean {
    return (this.held & (1 << die)) !== 0;
  }

  chooseStake(index: number): void {
    if (this.phase !== 'stake') return;
    this.stake = Math.max(0, Math.min(this.pub.stakes.length - 1, index));
  }

  toggle(die: number): void {
    if (this.phase !== 'play' || die < 0 || die >= this.pub.dice) return;
    this.held ^= 1 << die;
    this.cursor = die;
  }

  /** Moves the keyboard's mark: along the stakes before the first throw, along the dice after it. */
  step(by: number): void {
    if (this.phase === 'stake') this.chooseStake(this.stake + by);
    else if (this.phase === 'play') this.cursor = (this.cursor + by + this.pub.dice) % this.pub.dice;
  }

  private send(moves: number[]): DiceAnswer {
    this.sent = moves;
    this.tried = moves;
    return { moves: [...moves] };
  }

  /** The Throw control: the stake and the first throw, or the dice not kept thrown again. Null when there is nothing to send. */
  throwDice(): DiceAnswer | null {
    if (this.phase === 'stake') return this.send([this.stake]);
    if (this.phase === 'play') return this.send([...this.moves, this.held]);
    return null;
  }

  /** The Stand control: the hand as it lies. */
  stand(): DiceAnswer | null {
    return this.phase === 'play' ? this.send([...this.moves, this.full]) : null;
  }

  /**
   * A stake that got no word back (the purse could not cover it: the server refuses it in silence) is forgotten, so
   * another can be laid. Once a stake is laid a record is never forgotten: nothing refuses a play but a lost table.
   */
  unlock(): void {
    if (this.moves.length === 0) this.sent = null;
  }

  /** The server's word. Returns the dice that were thrown for it (a mask), for the tumble. */
  told(end: MiniGameEnd): number {
    const r = end.reveal as Partial<DiceReveal> | undefined;
    let thrown = 0;
    if (r && Array.isArray(r.mine)) {
      const sent = this.sent ?? this.tried ?? this.moves;
      if (sent.length === 1) thrown = this.full;
      else if (sent.length > this.moves.length) thrown = this.full & ~sent[sent.length - 1]!;
      this.moves = sent;
      this.last = r as DiceReveal;
      // A die that was thrown is no longer kept; one that was kept stays marked.
      this.held &= ~thrown;
    }
    this.sent = null;
    this.tried = null;
    if (end.done) this.end = end;
    return thrown;
  }

  answer(): DiceAnswer {
    return { moves: [...(this.sent ?? this.moves)] };
  }
}

/** Where the seat's dice lie on the stage, in art pixels (the e2e taps them). */
export function dieRect(i: number, n: number): Rect {
  const gap = n > 3 ? 4 : 10;
  const size = Math.min(28, Math.floor((ART_W - 16 - gap * (n - 1)) / n));
  const x0 = Math.round((ART_W - (size * n + gap * (n - 1))) / 2);
  return { x: x0 + i * (size + gap), y: 46, w: size, h: size };
}
/** A die's touch target: the die and the gutter around it, down to the kept mark. */
const reach = (i: number, n: number): Rect => {
  const r = dieRect(i, n);
  const half = (n > 3 ? 4 : 10) / 2;
  return { x: r.x - half, y: r.y - 6, w: r.w + half * 2, h: r.h + 16 };
};
function houseRect(i: number, n: number): Rect {
  const gap = n > 3 ? 3 : 8;
  const size = Math.min(20, Math.floor((ART_W - 60 - gap * (n - 1)) / n));
  const x0 = Math.round((ART_W - (size * n + gap * (n - 1))) / 2);
  return { x: x0 + i * (size + gap), y: 13, w: size, h: size };
}

/** The pips of a face on a three by three grid, row by row. */
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

const HAND_NAME: Record<string, string> = { set: 'SET', run: 'RUN', pair: 'PAIR', pips: 'PIPS' };
const RESULT_NAME: Record<string, string> = { big: 'SET PAYS', win: 'WIN', push: 'PUSH', loss: 'LOST' };

export const diceGame: MiniGameFactory = (host) => {
  const pub = host.pub as DicePublic;
  const skin = host.skin ?? DEFAULT_SKINS.dice;
  const model = new DiceModel(pub);
  const still = reducedMotion();
  const stage = createStage(host.root);
  stage.canvas.dataset.testid = 'minigame-dice-stage';

  const hint = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-dice-hint' });
  const stakes = pub.stakes.map((scrip, i) =>
    h(
      'button',
      { type: 'button', class: 'wdi-btn wdi-btn--sm', 'data-testid': `minigame-dice-stake-${i}` },
      String(scrip),
    ),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-dice-act' },
    C['minigame.dice.act'],
  );
  const stand = h(
    'button',
    { type: 'button', class: 'wdi-btn', 'data-testid': 'minigame-dice-stand' },
    line('minigame.dice.stand', 'Stand'),
  );
  const row = h('div', { 'data-testid': 'minigame-dice-controls' }, ...stakes, act, stand);
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center';
  // The board in figures, for a screen reader and the tests: the dice, the kept ones in brackets, the throws left.
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-dice-status', role: 'status' });
  const told = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-dice-told', role: 'status' });
  host.root.append(hint, row, status, told);

  // The pixel face of the game's type, where the page has it.
  let face = 'monospace';
  try {
    const v = getComputedStyle(host.root).getPropertyValue('--wdi-font-pixel-display').trim();
    if (v !== '') face = v;
    void document.fonts?.load(`8px ${face}`);
  } catch {
    // The fallback face draws the same board.
  }

  // The widget's clock is the wall's: the house's throws and the table's time do not wait for a slow frame.
  const born = performance.now();
  const now = (): number => (performance.now() - born) / 1000;
  let clock = 0;
  /** When each of the seat's dice stops tumbling, on that clock. */
  const tumble = Array.from({ length: pub.dice }, () => 0);
  /** When the last reveal came, on the widget's clock: the house's throws are shown one by one from it. */
  let endAt = -1;
  let unlock = 0;
  let downDie = -1;
  /** The mark over a die shows once the keyboard has been used. */
  let keyed = false;

  const refresh = () => {
    const phase = model.phase;
    hint.textContent = fill(C['minigame.dice.hint'], { stake: model.stakeScrip });
    stakes.forEach((b, i) => {
      b.disabled = phase !== 'stake';
      b.hidden = phase !== 'stake' && phase !== 'wait' ? true : model.moves.length > 0;
      b.setAttribute('aria-pressed', String(i === model.stake));
      b.classList.toggle('wdi-btn--ghost', i !== model.stake);
    });
    act.disabled = phase === 'wait' || phase === 'done';
    stand.disabled = phase !== 'play';
    stand.hidden = model.moves.length === 0;
    const r = model.last;
    status.textContent = r
      ? `${r.mine.map((d, i) => (model.isHeld(i) ? `[${d}]` : String(d))).join(' ')}  ${HAND_NAME[r.hand] ?? ''}  ${r.left}/${pub.rerolls}  x${model.houseThrows}`
      : pub.stakes.map((s, i) => (i === model.stake ? `[${s}]` : String(s))).join(' ');
    stage.canvas.dataset.phase = phase;
    stage.canvas.dataset.held = String(model.held);
    stage.canvas.dataset.left = String(r?.left ?? pub.rerolls);
  };

  const send = (answer: DiceAnswer | null) => {
    if (!answer) return;
    host.submit?.(answer);
    window.clearTimeout(unlock);
    unlock = window.setTimeout(() => {
      model.unlock();
      refresh();
    }, UNLOCK_MS);
    refresh();
  };
  const doThrow = () => send(model.throwDice());
  const doStand = () => send(model.stand());

  const text = (s: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left', px = 8) => {
    const g = stage.ctx;
    g.font = `${px}px ${face}`;
    g.textAlign = align;
    g.textBaseline = 'top';
    g.fillStyle = color;
    g.fillText(s, Math.round(x), Math.round(y));
  };
  /** A die: a block with its corners stepped off, the pips as squares. */
  const drawDie = (r: Rect, value: number, body: string, pip: string) => {
    const g = stage.ctx;
    g.fillStyle = COLORS.ink;
    g.fillRect(r.x + 1, r.y + 1, r.w, r.h);
    g.fillStyle = body;
    g.fillRect(r.x + 1, r.y, r.w - 2, r.h);
    g.fillRect(r.x, r.y + 1, r.w, r.h - 2);
    const marks = PIPS[value];
    if (!marks) {
      if (value > 0) text(String(value), r.x + r.w / 2, r.y + r.h / 2 - 4, pip, 'center');
      return;
    }
    const dot = Math.max(2, Math.round(r.w / 7));
    g.fillStyle = pip;
    for (const m of marks) {
      const cx = r.x + Math.round((r.w * (1 + (m % 3))) / 4);
      const cy = r.y + Math.round((r.h * (1 + Math.floor(m / 3))) / 4);
      g.fillRect(cx - Math.floor(dot / 2), cy - Math.floor(dot / 2), dot, dot);
    }
  };

  const draw = () => {
    const g = stage.ctx;
    const n = pub.dice;
    const r = model.last;
    const phase = model.phase;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    // The house's side of the table, then the seat's.
    g.fillStyle = COLORS.slate;
    g.fillRect(2, 2, ART_W - 4, 36);
    g.fillRect(2, 40, ART_W - 4, ART_H - 46);
    text('HOUSE', 5, 4, COLORS.fog, 'left', 8);

    // The house: cups until the last word, then its throws one after another.
    const house = r?.house;
    let shown: number[] | null = null;
    let settled = false;
    if (house && house.length > 0 && endAt >= 0 && clock >= endAt) {
      // All of the house's throws are seen inside `HOUSE_SHOW_S`, however many it took.
      const beatS = Math.min(HOUSE_BEAT_S, HOUSE_SHOW_S / house.length);
      const beat = still ? house.length : Math.floor((clock - endAt) / beatS);
      const at = Math.min(house.length - 1, Math.max(0, beat));
      shown = house[at]!;
      settled = at === house.length - 1;
    }
    for (let i = 0; i < n; i++) {
      const hr = houseRect(i, n);
      if (shown) drawDie(hr, shown[i]!, COLORS.moon, COLORS.ink);
      else {
        g.fillStyle = COLORS.ink;
        g.fillRect(hr.x, hr.y, hr.w, hr.h);
        g.fillStyle = COLORS.fog;
        g.fillRect(hr.x + 2, hr.y + 2, hr.w - 4, hr.h - 4);
        g.fillStyle = COLORS.ink;
        g.fillRect(hr.x + 4, hr.y + hr.h - 6, hr.w - 8, 2);
      }
    }
    // How many throws the house gets: one mark a throw, lit as they are taken.
    const marks = house ? house.length : model.houseThrows;
    const taken = house && shown ? house.indexOf(shown) + 1 : 0;
    for (let k = 0; k < marks; k++) {
      g.fillStyle = k < taken ? COLORS.moon : COLORS.fog;
      g.fillRect(ART_W - 10 - (marks - 1 - k) * 6, 15, 4, 8);
    }
    if (settled && r?.houseHand) text(HAND_NAME[r.houseHand] ?? '', ART_W - 5, 4, COLORS.moon, 'right');

    // The seat's dice.
    for (let i = 0; i < n; i++) {
      const dr = dieRect(i, n);
      if (!r) {
        g.fillStyle = COLORS.ink;
        g.fillRect(dr.x, dr.y, dr.w, dr.h);
        g.strokeStyle = COLORS.fog;
        g.lineWidth = 1;
        g.strokeRect(dr.x + 0.5, dr.y + 0.5, dr.w - 1, dr.h - 1);
        continue;
      }
      const kept = model.isHeld(i);
      const rolling = tumble[i]! > clock;
      const value = rolling ? 1 + ((Math.floor(clock * 18) + i * 5) % Math.min(6, pub.sides)) : r.mine[i]!;
      const lift = kept ? 4 : rolling ? Math.round(Math.abs(Math.sin(clock * 20 + i)) * 3) : 0;
      drawDie({ ...dr, y: dr.y - lift }, value, kept ? COLORS.lantern : COLORS.bone, COLORS.ink);
      if (kept) {
        g.fillStyle = COLORS.teal;
        g.fillRect(dr.x + 2, dr.y + dr.h + 2, dr.w - 4, 3);
      }
      if (phase === 'play' && keyed && i === model.cursor) {
        g.fillStyle = COLORS.mustard;
        g.fillRect(dr.x + dr.w / 2 - 2, dr.y - 10, 4, 3);
      }
    }

    // The foot: the hand's name and the throws left, or the stake before the first throw.
    if (r) {
      text(HAND_NAME[r.hand] ?? '', 5, 84, COLORS.bone);
      for (let k = 0; k < pub.rerolls; k++) {
        g.fillStyle = k < r.left ? COLORS.lantern : COLORS.fog;
        g.fillRect(ART_W - 10 - k * 7, 84, 5, 8);
      }
    } else {
      text(skin.station.toUpperCase(), 5, 84, COLORS.fog);
      text(String(model.stakeScrip), ART_W - 5, 84, COLORS.lantern, 'right');
    }
    // The verdict, in the foot between the hand and the marks.
    if (settled && r?.result) {
      const won = r.result === 'big' || r.result === 'win';
      const label = RESULT_NAME[r.result] ?? '';
      text(label, 86, 84, won ? COLORS.teal : r.result === 'push' ? COLORS.mustard : COLORS.blood, 'center');
    }
    // The table's clock: the board is lost when it runs out.
    const leftFrac = Math.max(0, 1 - clock / pub.boardS);
    g.fillStyle = COLORS.fog;
    g.fillRect(2, ART_H - 4, ART_W - 4, 2);
    g.fillStyle = leftFrac < 0.25 ? COLORS.blood : COLORS.lantern;
    g.fillRect(2, ART_H - 4, Math.round((ART_W - 4) * leftFrac), 2);
  };

  const dieAt = (e: PointerEvent): number => {
    const p = stage.toArt(e);
    for (let i = 0; i < pub.dice; i++) if (inside(reach(i, pub.dice), p.x, p.y)) return i;
    return -1;
  };
  const onDown = (e: PointerEvent) => {
    e.preventDefault();
    downDie = dieAt(e);
  };
  const onUp = (e: PointerEvent) => {
    const die = dieAt(e);
    if (die >= 0 && die === downDie) {
      model.toggle(die);
      refresh();
    }
    downDie = -1;
  };
  const onCancel = () => {
    downDie = -1;
  };
  stage.canvas.addEventListener('pointerdown', onDown);
  stage.canvas.addEventListener('pointerup', onUp);
  stage.canvas.addEventListener('pointercancel', onCancel);
  stage.canvas.addEventListener('pointerleave', onCancel);
  stakes.forEach((b, i) =>
    b.addEventListener('click', () => {
      model.chooseStake(i);
      refresh();
    }),
  );
  act.addEventListener('click', doThrow);
  stand.addEventListener('click', doStand);

  const keydown = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = e.target instanceof HTMLButtonElement;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      keyed = true;
      model.step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      keyed = true;
      model.toggle(model.cursor);
    } else if (/^[1-9]$/.test(e.key)) {
      keyed = true;
      const at = Number(e.key) - 1;
      if (model.phase === 'stake') model.chooseStake(at);
      else model.toggle(at);
    } else if (e.key === 'Enter' && !onButton) {
      e.preventDefault();
      doThrow();
    } else if (e.key === '0' || (e.key === ' ' && !onButton)) {
      e.preventDefault();
      doStand();
    } else return;
    // A key the board has used goes no further: the world behind it has the same keys (the pockets, the walk).
    e.stopImmediatePropagation();
    refresh();
  };
  window.addEventListener('keydown', keydown, true);

  const halt = loop(() => {
    clock = now();
    draw();
  });
  refresh();
  draw();

  return {
    answer: () => model.answer(),
    reveal(end) {
      window.clearTimeout(unlock);
      const thrown = model.told(end);
      clock = now();
      if (!still)
        for (let i = 0; i < pub.dice; i++) if ((thrown & (1 << i)) !== 0) tumble[i] = clock + TUMBLE_S;
      if (end.done) {
        // The house throws once the seat's dice have come to rest.
        endAt = clock + (thrown !== 0 && !still ? TUMBLE_S : 0);
        const result = (end.reveal as Partial<DiceReveal> | undefined)?.result;
        told.textContent =
          result === 'push'
            ? line('minigame.dice.push', 'Your stake comes back.')
            : C[
                result === 'big' || result === 'win' || (!result && end.won)
                  ? 'minigame.dice.won'
                  : 'minigame.dice.lost'
              ];
      }
      refresh();
      draw();
    },
    destroy() {
      window.clearTimeout(unlock);
      halt();
      window.removeEventListener('keydown', keydown, true);
      stage.destroy();
      hint.remove();
      row.remove();
      status.remove();
      told.remove();
    },
  };
};
