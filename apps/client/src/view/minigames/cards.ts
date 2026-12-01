// The `cards` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `cards.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion: no spin, a settle).
//
// A SERVED kind: the server holds the draw. The widget sends the record so far with `host.submit`, and the server's
// word comes back through `reveal` (`S2C.minigameEnd`): `done` false is a step, `done` true the end, after which the
// dialog closes by itself. The widget shows only what a reveal has told it; it never guesses the draw.
//
// PLACEHOLDER (phase 1): the board's title and one labelled control, which sends the whole record at once at the smallest stake.
import type { CardsAnswer, CardsPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import type { MiniGameFactory, MiniGameEnd } from './registry';

/** The record the widget has sent and what the server has told it. */
export class CardsModel {
  moves: number[] = [];
  last: MiniGameEnd | null = null;

  constructor(readonly pub: CardsPublic) {}

  get sent(): boolean {
    return this.moves.length > 0;
  }

  /** The one control: the whole record, the smallest stake first. */
  act(): CardsAnswer {
    this.moves = [0, 0];
    return this.answer();
  }

  answer(): CardsAnswer {
    return { moves: [...this.moves] };
  }
}

export const cardsGame: MiniGameFactory = (host) => {
  const pub = host.pub as CardsPublic;
  const model = new CardsModel(pub);
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-cards-hint' },
    fill(C['minigame.cards.hint'], { stake: pub.stakes[0] ?? 0 }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-cards-act' },
    C['minigame.cards.act'],
  );
  const told = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-cards-told', role: 'status' });
  host.root.append(hint, act, told);
  act.addEventListener('click', () => {
    if (model.sent) return;
    act.disabled = true;
    host.submit?.(model.act());
  });
  return {
    answer: () => model.answer(),
    reveal(end) {
      model.last = end;
      told.textContent = end.done ? C[end.won ? 'minigame.cards.won' : 'minigame.cards.lost'] : '';
    },
    destroy() {
      hint.remove();
      act.remove();
      told.remove();
    },
  };
};
