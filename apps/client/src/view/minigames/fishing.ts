// The `fishing` widget (GDD 3.35, A620). BUILDER-OWNED: this file and `fishing.test.ts` beside it belong to the kind's
// builder; `docs/minigames/README.md` is the contract and `docs/round8/stations.md` 2 the rules every widget keeps
// (touch at 1280x720 and on a phone, reduced motion, the answer a record of play, never a bare "done").
//
// PLACEHOLDER (phase 1): the board's title and one labelled control, which answers the one step the server asked.
import type { FishingAnswer, FishingPublic } from '@wdi/shared/rules';
import { fill } from '../../ui/copy';
import { MINIGAME_COPY as C } from '../../ui/copy/minigames';
import { h } from '../../ui/dom';
import type { MiniGameFactory } from './registry';
import { DEFAULT_SKINS } from './skin';

/** The board as the widget plays it: built from the server's `public`, it keeps the record `check` replays. */
export class FishingModel {
  readonly marks: number[] = [];

  constructor(readonly pub: FishingPublic) {}

  get done(): boolean {
    return this.marks.length >= this.pub.steps;
  }

  /** The one control: answers the next step. */
  act(): void {
    if (!this.done) this.marks.push(this.pub.mark);
  }

  answer(): FishingAnswer {
    return { marks: [...this.marks] };
  }
}

export const fishingGame: MiniGameFactory = (host) => {
  const model = new FishingModel(host.pub as FishingPublic);
  const skin = host.skin ?? DEFAULT_SKINS.fishing;
  const hint = h(
    'p',
    { class: 'wdi-hint', 'data-testid': 'minigame-fishing-hint' },
    fill(C['minigame.fishing.hint'], { station: skin.station, piece: skin.pieces[0] ?? '' }),
  );
  const act = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--primary', 'data-testid': 'minigame-fishing-act' },
    C['minigame.fishing.act'],
  );
  host.root.append(hint, act);
  act.addEventListener('click', () => {
    model.act();
    if (model.done) host.onDone();
  });
  return {
    answer: () => model.answer(),
    destroy() {
      hint.remove();
      act.remove();
    },
  };
};
