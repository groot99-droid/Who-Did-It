import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import {
  generateStation,
  mulberry32,
  solveStation,
  stationOutcome,
  type DicePublic,
} from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_dice';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.05;

function deal(level: number, seed: number) {
  const board = generateStation('dice', level, mulberry32(seed), balance.minigames.dice as never);
  const pub = board.public as DicePublic;
  const outcome = (m: readonly number[]) => stationOutcome('dice', board.solution, m);
  return { board, pub, view: build({ group: new Group(), pub, level, still: true, outcome }) };
}

const run = (view: StationView, s = 1) => {
  for (let t = 0; t < s; t += STEP) view.update(STEP);
};
const press = (view: StationView, a: Parameters<StationView['input']>[0]) => {
  view.input(a, true);
  view.input(a, false);
  run(view, 0.6);
};
const data = (view: StationView) =>
  view.hud().data as { phase: string; mine: string; hand: string; cursor: number };

/** The rule's own plain book (`solve`), played only through the view's buttons and what its HUD shows. */
function playBook(view: StationView, pub: DicePublic): void {
  press(view, 'a');
  for (let i = 0; i < 10 && data(view).phase === 'play'; i++) {
    const d = data(view);
    if (d.hand !== 'pips') {
      press(view, 'y');
      break;
    }
    const dice = d.mine.split(' ').map(Number);
    const best = dice.indexOf(Math.max(...dice));
    for (let k = 0; k < pub.dice; k++) {
      while (data(view).cursor !== k) press(view, 'right');
      press(view, k === best ? 'up' : 'down');
    }
    press(view, 'a');
  }
  run(view, 3);
}

describe('dice at the tavern table', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`the book played through the view's buttons is the rule's own record at level ${level}`, () => {
      const results = new Set<boolean>();
      for (let seed = 1; seed <= 12; seed++) {
        const { board, pub, view } = deal(level, seed * 31 + level);
        playBook(view, pub);
        expect(view.over()).toBe(true);
        expect(view.record()).toEqual(solveStation('dice', board.solution));
        const step = stationOutcome('dice', board.solution, (view.record() as { moves: number[] }).moves)!;
        expect(step.done).toBe(true);
        // The card's verdict is the rule's pay: a win or a set pays more than the stake.
        expect(judge('dice', board.solution, view.record())).toBe(step.payoutMult > 1);
        expect(view.hud().data.result).toBe((step.reveal as { result: string }).result);
        results.add(step.payoutMult > 1);
      }
      expect(results.size).toBe(2);
    });

  it('a stake laid and never played out is no win, and the stake chosen is the record', () => {
    const { board, view } = deal(1, 5);
    press(view, 'right');
    press(view, 'right');
    press(view, 'a');
    expect((view.record() as { moves: number[] }).moves).toEqual([2]);
    expect(view.over()).toBe(false);
    expect(judge('dice', board.solution, view.record())).toBe(false);
  });

  it('standing on the first throw ends the hand and shows the house', () => {
    const { board, view } = deal(3, 9);
    press(view, 'a');
    press(view, 'y');
    run(view, 3);
    expect(view.over()).toBe(true);
    expect(view.record()).toEqual({ moves: [0, 7] });
    const step = stationOutcome('dice', board.solution, [0, 7])!;
    const house = (step.reveal as { house: number[][] }).house;
    expect(view.hud().data.house).toBe(house.map((t) => t.join('')).join(' '));
    expect(view.hud().goal).toMatch(/^Your .* against the house's/);
    view.destroy();
  });
});
