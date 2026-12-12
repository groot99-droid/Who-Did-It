import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import {
  cardPips,
  cardsAdvice,
  generateStation,
  mulberry32,
  solveStation,
  stationOutcome,
  type CardsPublic,
} from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_cards';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.05;

function deal(level: number, seed: number) {
  const board = generateStation('cards', level, mulberry32(seed), balance.minigames.cards as never);
  const pub = board.public as CardsPublic;
  const outcome = (m: readonly number[]) => stationOutcome('cards', board.solution, m);
  return { board, pub, view: build({ group: new Group(), pub, level, still: false, outcome }) };
}

const run = (view: StationView, s = 0.2) => {
  for (let t = 0; t < s; t += STEP) view.update(STEP);
};
const press = (view: StationView, a: Parameters<StationView['input']>[0]) => {
  view.input(a, true);
  view.input(a, false);
  run(view);
};
type Data = { phase: string; choice: number; total: number; soft: boolean; natural: boolean; shows: number };
const data = (view: StationView) => view.hud().data as Data;

/** The rule's book (`cardsAdvice`, what `solve` plays), played only through the view's buttons and its HUD. */
function playBook(view: StationView): void {
  press(view, 'a');
  for (let i = 0; i < 10 && data(view).phase === 'play'; i++) {
    const d = data(view);
    const shows = cardPips(d.shows);
    const want = d.natural ? 0 : cardsAdvice(d.total, d.soft, shows === 1 ? 11 : shows);
    while (data(view).choice !== want) press(view, 'right');
    press(view, 'a');
  }
  run(view, 6);
}

describe('cards at the baize', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`the book played through the view's buttons is the rule's own record at level ${level}`, () => {
      const results = new Set<boolean>();
      for (let seed = 1; seed <= 12; seed++) {
        const { board, view } = deal(level, seed * 17 + level);
        playBook(view);
        expect(view.over()).toBe(true);
        expect(view.record()).toEqual(solveStation('cards', board.solution));
        const step = stationOutcome('cards', board.solution, (view.record() as { moves: number[] }).moves)!;
        expect(step.done).toBe(true);
        expect(judge('cards', board.solution, view.record())).toBe(step.payoutMult > 1);
        expect(view.hud().data.result).toBe((step.reveal as { result: string }).result);
        expect(view.hud().data.houseCards).toBe((step.reveal as { house: number[] }).house.length);
        results.add(step.payoutMult > 1);
      }
      expect(results.size).toBe(2);
    });

  it('hitting to the end busts or stops at the last hit, and a bust loses', () => {
    let busts = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { board, view } = deal(1, seed);
      press(view, 'a');
      for (let i = 0; i < 8 && data(view).phase === 'play'; i++) {
        if (data(view).natural) break;
        press(view, 'a');
      }
      run(view, 6);
      const step = stationOutcome('cards', board.solution, (view.record() as { moves: number[] }).moves);
      if ((step?.reveal as { bust?: string } | undefined)?.bust === 'mine') {
        busts++;
        expect(judge('cards', board.solution, view.record())).toBe(false);
        expect(view.hud().goal).toMatch(/over 21: the house takes it/);
      }
    }
    expect(busts).toBeGreaterThan(5);
  });

  it('the dealt stake is the record, and a hand not played out is no win', () => {
    const { board, view } = deal(1, 3);
    press(view, 'right');
    press(view, 'a');
    expect((view.record() as { moves: number[] }).moves).toEqual([1]);
    expect(view.over()).toBe(false);
    expect(judge('cards', board.solution, view.record())).toBe(false);
    view.destroy();
  });
});
