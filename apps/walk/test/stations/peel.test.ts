import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import {
  generateStation,
  mulberry32,
  solveStation,
  type PeelAnswer,
  type PeelPublic,
} from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_peel';
import type { StationView } from '../../src/stations/registry';
import type { Action } from '../../src/stations/actions';

const STEP = 0.01;

function deal(level: number, seed: number) {
  const board = generateStation('peel', level, mulberry32(seed), balance.minigames.peel as never);
  const pub = board.public as PeelPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

type Data = {
  outcome: string;
  standing: number;
  walking: boolean;
  set: number;
  untilMid: number;
  here: string;
};
const data = (v: StationView) => v.hud().data as unknown as Data;
const tap = (v: StationView, a: Action) => (v.input(a, true), v.input(a, false));
const until = (v: StationView, ok: () => boolean) => {
  for (let i = 0; i < 20000 && !ok() && !v.over(); i++) v.update(STEP);
};

/** Sets the row left to right, walks back and pulls each loaf at its band's middle line (read off the HUD), in the
 * order the rule's own plan finds best. Only the arrows and A. */
function playWell(view: StationView, pub: PeelPublic, solution: unknown): void {
  tap(view, 'a');
  for (let i = 1; i < pub.ovens; i++) tap(view, 'right');
  until(view, () => data(view).set === pub.ovens && !data(view).walking);
  for (const { slot } of (solveStation('peel', solution) as PeelAnswer).acts.slice(pub.ovens)) {
    const at = data(view).standing;
    for (let i = 0; i < Math.abs(slot - at); i++) tap(view, slot < at ? 'left' : 'right');
    until(view, () => data(view).standing === slot && !data(view).walking);
    until(view, () => data(view).untilMid <= STEP / 2);
    tap(view, 'a');
  }
}

describe('the peel at the ovens', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a record made through the view's actions wins at level ${level}`, () => {
      const { board, pub, view } = deal(level, 40 + level);
      playWell(view, pub, board.solution);
      expect(data(view).outcome).toBe('baked');
      expect(view.over()).toBe(true);
      expect(judge('peel', board.solution, view.record())).toBe(true);
    });

  it('a loaf left in burns and loses the batch', () => {
    const { board, view } = deal(2, 8);
    tap(view, 'a');
    tap(view, 'right');
    until(view, () => false);
    expect(data(view).outcome).toBe('spoiled');
    expect(judge('peel', board.solution, view.record())).toBe(false);
  });

  it('a pull before the gold is refused and not recorded', () => {
    const { view } = deal(1, 3);
    tap(view, 'a');
    view.update(0.5);
    tap(view, 'a');
    expect(view.record()).toEqual({ acts: [{ t: 0, slot: 0 }] });
    expect(data(view).here).toBe('pale');
    view.destroy();
  });
});
