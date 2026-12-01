// The `cards` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `cards.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion: no slide, a settle).
//
// A SERVED kind: the server holds the deck. The widget sends the record so far with `host.submit`, and the server's
// word comes back through `reveal` (`S2C.minigameEnd`): `done` false is a step, `done` true the end, after which the
// dialog closes by itself. The widget shows only the cards a reveal has turned; the house's second card is a back
// until the last word.
//
// The game (`rules/minigames/cards.ts`): twenty-one against the house. Lay a stake, see two cards and one of the
// house's, then turn another or stand.
//   Pointer: tap a stake, the first control (it deals, then turns a card), the Stand control; a tap on the deck
//   turns a card too.
//   Keys: 1 to 9 or Left and Right choose the stake, Enter deals and turns a card, 0 or Space stands.
import type { CardsAnswer, CardsPublic, CardsReveal } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import { reducedMotion } from '../vfx/motion';
import type { MiniGameFactory, MiniGameEnd } from './registry';
import { DEFAULT_SKINS } from './skin';
import { ART_H, ART_W, COLORS, createStage, inside, loop, type Rect } from './draw';

/** A record sent and not answered frees the controls again after this long (a refused stake sends no word back). */
export const UNLOCK_MS = 4000;
/** How long a dealt card slides, how long a natural lies before it is shown to the house, and the beat between the house's cards. */
const SLIDE_S = 0.22;
const NATURAL_HOLD_MS = 700;
const HOUSE_BEAT_S = 0.28;

/** Lines the deck does not hold yet (asked of the coordinator); the fallback is what the control says until it does. */
const line = (id: string, fallback: string): string => (C as Record<string, string>)[id] ?? fallback;

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
/** A card as the rule numbers it (rank `card % 13`, suit `floor(card / 13) % 4`), in letters. */
export const cardName = (card: number): string =>
  `${RANKS[card % 13] ?? '?'}${SUITS[Math.floor(card / 13) % 4] ?? ''}`;
const isRed = (card: number): boolean => [1, 2].includes(Math.floor(card / 13) % 4);

export type CardsPhase = 'stake' | 'wait' | 'play' | 'done';

/** The record the server has answered, the one on its way, and the cards the server has turned. */
export class CardsModel {
  /** The record the server has read. */
  moves: number[] = [];
  /** The record sent and not yet answered. */
  sent: number[] | null = null;
  /** The last record sent since the server's last word, kept when `sent` is forgotten: a late word is read against it. */
  private tried: number[] | null = null;
  /** The index of the stake to lay. */
  stake = 0;
  last: CardsReveal | null = null;
  end: MiniGameEnd | null = null;

  constructor(readonly pub: CardsPublic) {}

  get phase(): CardsPhase {
    if (this.end?.done) return 'done';
    if (this.sent) return 'wait';
    return this.moves.length === 0 ? 'stake' : 'play';
  }

  get stakeScrip(): number {
    return this.pub.stakes[this.stake] ?? 0;
  }

  /** A natural lies on the table: the only play is to show it. */
  get natural(): boolean {
    return this.phase === 'play' && this.last?.natural === true;
  }

  chooseStake(index: number): void {
    if (this.phase !== 'stake') return;
    this.stake = Math.max(0, Math.min(this.pub.stakes.length - 1, index));
  }

  private send(moves: number[]): CardsAnswer {
    this.sent = moves;
    this.tried = moves;
    return { moves: [...moves] };
  }

  /** The first control: the stake and the deal, then one more card. Null when there is nothing to send. */
  turn(): CardsAnswer | null {
    if (this.phase === 'stake') return this.send([this.stake]);
    if (this.phase === 'play' && !this.natural) return this.send([...this.moves, 1]);
    return null;
  }

  stand(): CardsAnswer | null {
    return this.phase === 'play' ? this.send([...this.moves, 0]) : null;
  }

  /**
   * A stake that got no word back (the purse could not cover it: the server refuses it in silence) is forgotten, so
   * another can be laid. Once a stake is laid a record is never forgotten: nothing refuses a play but a lost table.
   */
  unlock(): void {
    if (this.moves.length === 0) this.sent = null;
  }

  /** The server's word. Returns how many of the seat's cards it turned that were not on the table before. */
  told(end: MiniGameEnd): number {
    const r = end.reveal as Partial<CardsReveal> | undefined;
    let fresh = 0;
    if (r && Array.isArray(r.mine) && Array.isArray(r.house)) {
      fresh = r.mine.length - (this.last?.mine.length ?? 0);
      this.moves = this.sent ?? this.tried ?? this.moves;
      this.last = r as CardsReveal;
    }
    this.sent = null;
    this.tried = null;
    if (end.done) this.end = end;
    return Math.max(0, fresh);
  }

  answer(): CardsAnswer {
    return { moves: [...(this.sent ?? this.moves)] };
  }
}

const CARD_W = 22;
const CARD_H = 30;
/** Where the deck lies on the stage, in art pixels (a tap on it turns a card; the e2e taps it). */
export const DECK: Rect = { x: ART_W - CARD_W - 6, y: 13, w: CARD_W, h: CARD_H };
const HOUSE_Y = 13;
const MINE_Y = 52;

/** Where card `i` of `n` lies in a row that starts at `x0` and may not pass `x1`: side by side, or fanned when many. */
export function cardX(i: number, n: number, x0: number, x1: number): number {
  const step = n <= 1 ? 0 : Math.min(CARD_W + 3, Math.floor((x1 - x0 - CARD_W) / (n - 1)));
  return x0 + i * step;
}

/** The suits as five by five marks, row by row. */
const SUIT_MARKS: number[][] = [
  [0b00100, 0b01110, 0b11111, 0b10101, 0b01110],
  [0b01010, 0b11111, 0b11111, 0b01110, 0b00100],
  [0b00100, 0b01110, 0b11111, 0b01110, 0b00100],
  [0b01110, 0b10101, 0b11111, 0b10101, 0b01110],
];

const RESULT_NAME: Record<string, string> = { big: 'NATURAL', win: 'WIN', push: 'PUSH', loss: 'LOST' };

export const cardsGame: MiniGameFactory = (host) => {
  const pub = host.pub as CardsPublic;
  const skin = host.skin ?? DEFAULT_SKINS.cards;
  const model = new CardsModel(pub);
  const still = reducedMotion();
  const stage = createStage(host.root);
  stage.canvas.dataset.testid = 'minigame-cards-stage';

  const hint = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-cards-hint' });
  const stakes = pub.stakes.map((scrip, i) =>
    h(
      'button',
      { type: 'button', class: 'wdi-btn wdi-btn--sm', 'data-testid': `minigame-cards-stake-${i}` },
      String(scrip),
    ),
  );
  const act = h('button', {
    type: 'button',
    class: 'wdi-btn wdi-btn--primary',
    'data-testid': 'minigame-cards-act',
  });
  const stand = h(
    'button',
    { type: 'button', class: 'wdi-btn', 'data-testid': 'minigame-cards-stand' },
    line('minigame.cards.stand', 'Stand'),
  );
  const row = h('div', { 'data-testid': 'minigame-cards-controls' }, ...stakes, act, stand);
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center';
  // The table in letters, for a screen reader and the tests: the hand and its count, then what the house shows.
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-cards-status', role: 'status' });
  const told = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-cards-told', role: 'status' });
  host.root.append(hint, row, status, told);

  // The pixel face of the game's type, where the page has it.
  let face = 'monospace';
  try {
    const v = getComputedStyle(host.root).getPropertyValue('--wdi-font-pixel-display').trim();
    if (v !== '') face = v;
    void document.fonts?.load(`8px ${face}`);
  } catch {
    // The fallback face draws the same table.
  }

  // The widget's clock is the wall's: the house's cards and the table's time do not wait for a slow frame.
  const born = performance.now();
  const now = (): number => (performance.now() - born) / 1000;
  let clock = 0;
  /** When each of the seat's cards was turned, on the widget's clock, for its slide. */
  const turnedAt: number[] = [];
  let endAt = -1;
  let unlock = 0;
  let natural = 0;
  let downOnDeck = false;

  const refresh = () => {
    const phase = model.phase;
    const r = model.last;
    hint.textContent = fill(C['minigame.cards.hint'], { stake: model.stakeScrip });
    stakes.forEach((b, i) => {
      b.disabled = phase !== 'stake';
      b.hidden = model.moves.length > 0 || (phase !== 'stake' && phase !== 'wait');
      b.setAttribute('aria-pressed', String(i === model.stake));
      b.classList.toggle('wdi-btn--ghost', i !== model.stake);
    });
    act.textContent =
      model.moves.length === 0 ? C['minigame.cards.act'] : line('minigame.cards.hit', 'Another card');
    act.disabled = phase === 'wait' || phase === 'done' || model.natural;
    stand.disabled = phase !== 'play';
    stand.hidden = model.moves.length === 0;
    status.textContent = r
      ? `${r.mine.map(cardName).join(' ')} = ${r.total}  |  ${r.house.map(cardName).join(' ')}${r.result ? ` = ${r.houseTotal}` : ' ?'}  ${r.hitsLeft}/${pub.maxHits}`
      : pub.stakes.map((s, i) => (i === model.stake ? `[${s}]` : String(s))).join(' ');
    stage.canvas.dataset.phase = phase;
    stage.canvas.dataset.total = String(r?.total ?? 0);
    stage.canvas.dataset.cards = String(r?.mine.length ?? 0);
  };

  const send = (answer: CardsAnswer | null) => {
    if (!answer) return;
    host.submit?.(answer);
    window.clearTimeout(unlock);
    unlock = window.setTimeout(() => {
      model.unlock();
      refresh();
    }, UNLOCK_MS);
    refresh();
  };
  const doTurn = () => send(model.turn());
  const doStand = () => send(model.stand());

  const text = (s: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left') => {
    const g = stage.ctx;
    g.font = `8px ${face}`;
    g.textAlign = align;
    g.textBaseline = 'top';
    g.fillStyle = color;
    g.fillText(s, Math.round(x), Math.round(y));
  };
  /** A card's blank: a block with its corners stepped off, over its shadow. */
  const blank = (x: number, y: number, body: string) => {
    const g = stage.ctx;
    g.fillStyle = COLORS.ink;
    g.fillRect(x + 1, y + 1, CARD_W, CARD_H);
    g.fillStyle = body;
    g.fillRect(x + 1, y, CARD_W - 2, CARD_H);
    g.fillRect(x, y + 1, CARD_W, CARD_H - 2);
  };
  const drawCard = (card: number, x: number, y: number) => {
    const g = stage.ctx;
    x = Math.round(x);
    y = Math.round(y);
    blank(x, y, COLORS.bone);
    const ink = isRed(card) ? COLORS.blood : COLORS.ink;
    text(RANKS[card % 13] ?? '?', x + 2, y + 3, ink);
    const mark = SUIT_MARKS[Math.floor(card / 13) % 4]!;
    g.fillStyle = ink;
    for (let ry = 0; ry < 5; ry++)
      for (let rx = 0; rx < 5; rx++)
        if ((mark[ry]! & (1 << (4 - rx))) !== 0) g.fillRect(x + 6 + rx * 2, y + 15 + ry * 2, 2, 2);
  };
  const drawBack = (x: number, y: number) => {
    const g = stage.ctx;
    blank(x, y, COLORS.moon);
    g.fillStyle = COLORS.slate;
    for (let ry = 3; ry < CARD_H - 3; ry += 4)
      for (let rx = 3 + (ry % 8 === 3 ? 0 : 2); rx < CARD_W - 4; rx += 4) g.fillRect(x + rx, y + ry, 2, 2);
  };

  const draw = () => {
    const g = stage.ctx;
    const r = model.last;
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, ART_W, ART_H);
    g.fillStyle = COLORS.slate;
    g.fillRect(2, 2, ART_W - 4, ART_H - 8);
    g.fillStyle = COLORS.ink;
    g.fillRect(2, 47, ART_W - 4, 1);
    text('HOUSE', 5, 3, COLORS.fog);

    // The deck: where the cards come from, and a tap on it turns one.
    drawBack(DECK.x + 2, DECK.y - 1);
    drawBack(DECK.x, DECK.y);

    // The house: its open card and a back, then its whole hand a card at a time.
    let settled = false;
    if (r) {
      const whole = r.result !== undefined && endAt >= 0;
      const beats = still ? r.house.length : 1 + Math.floor((clock - endAt) / HOUSE_BEAT_S);
      const shown = whole ? Math.min(r.house.length, Math.max(1, beats)) : 1;
      settled = whole && shown === r.house.length;
      const n = whole ? r.house.length : 2;
      for (let i = 0; i < Math.max(2, shown); i++) {
        const x = cardX(i, n, 8, DECK.x - 6);
        if (i < shown) drawCard(r.house[i]!, x, HOUSE_Y);
        else drawBack(x, HOUSE_Y);
      }
      if (settled) text(String(r.houseTotal), DECK.x - 4, 3, COLORS.moon, 'right');
    }

    // The seat's hand: each card slides in from the deck.
    if (r) {
      r.mine.forEach((card, i) => {
        const x = cardX(i, r.mine.length, 8, ART_W - 8);
        const t = still ? 1 : Math.min(1, (clock - (turnedAt[i] ?? -1)) / SLIDE_S);
        drawCard(card, DECK.x + (x - DECK.x) * t, DECK.y + (MINE_Y - DECK.y) * t);
      });
      const over = r.total > pub.target;
      text(String(r.total), 5, 86, over ? COLORS.blood : r.total === pub.target ? COLORS.teal : COLORS.bone);
      if (r.soft) text('SOFT', 26, 86, COLORS.fog);
      for (let k = 0; k < pub.maxHits; k++) {
        g.fillStyle = k < r.hitsLeft ? COLORS.lantern : COLORS.fog;
        g.fillRect(ART_W - 10 - k * 6, 86, 4, 7);
      }
    } else {
      text(skin.station.toUpperCase(), 5, 86, COLORS.fog);
      text(String(model.stakeScrip), ART_W - 5, 86, COLORS.lantern, 'right');
    }
    // The verdict, in the foot between the hand and the marks.
    if (settled && r?.result) {
      const label = r.bust === 'mine' ? 'BUST' : (RESULT_NAME[r.result] ?? '');
      const won = r.result === 'big' || r.result === 'win';
      text(label, 92, 86, won ? COLORS.teal : r.result === 'push' ? COLORS.mustard : COLORS.blood, 'center');
    }
    // The table's clock: the board is lost when it runs out.
    const leftFrac = Math.max(0, 1 - clock / pub.boardS);
    g.fillStyle = COLORS.fog;
    g.fillRect(2, ART_H - 4, ART_W - 4, 2);
    g.fillStyle = leftFrac < 0.25 ? COLORS.blood : COLORS.lantern;
    g.fillRect(2, ART_H - 4, Math.round((ART_W - 4) * leftFrac), 2);
  };

  const onDeck = (e: PointerEvent): boolean => {
    const p = stage.toArt(e);
    return inside({ x: DECK.x - 6, y: DECK.y - 8, w: DECK.w + 12, h: DECK.h + 14 }, p.x, p.y);
  };
  const onDown = (e: PointerEvent) => {
    e.preventDefault();
    downOnDeck = onDeck(e);
  };
  const onUp = (e: PointerEvent) => {
    if (downOnDeck && onDeck(e)) doTurn();
    downOnDeck = false;
  };
  const onCancel = () => {
    downOnDeck = false;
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
  act.addEventListener('click', doTurn);
  stand.addEventListener('click', doStand);

  const keydown = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = e.target instanceof HTMLButtonElement;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      model.chooseStake(model.stake + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (/^[1-9]$/.test(e.key)) model.chooseStake(Number(e.key) - 1);
    else if (e.key === 'Enter' && !onButton) {
      e.preventDefault();
      doTurn();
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
      const before = model.last?.mine.length ?? 0;
      const fresh = model.told(end);
      clock = now();
      // The first two cards come one after the other; a hit comes at once.
      for (let i = 0; i < fresh; i++) turnedAt[before + i] = clock + (before === 0 ? i * SLIDE_S * 0.6 : 0);
      if (end.done) {
        endAt = clock + (fresh > 0 && !still ? SLIDE_S : 0);
        const result = (end.reveal as Partial<CardsReveal> | undefined)?.result;
        told.textContent =
          result === 'push'
            ? line('minigame.cards.push', 'Your stake comes back.')
            : C[
                result === 'big' || result === 'win' || (!result && end.won)
                  ? 'minigame.cards.won'
                  : 'minigame.cards.lost'
              ];
      } else if (model.natural) {
        // A natural has one play: it is shown to the house after a beat, so the hand is seen first.
        natural = window.setTimeout(doStand, still ? 0 : NATURAL_HOLD_MS);
      }
      refresh();
      draw();
    },
    destroy() {
      window.clearTimeout(unlock);
      window.clearTimeout(natural);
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
