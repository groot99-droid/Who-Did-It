import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, levelPlan, mulberry32, type RakePublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_rake';
import type { StationView } from '../../src/stations/registry';
import type { Action } from '../../src/stations/actions';

const STEP = 0.02;

function deal(level: number, seed: number) {
  const board = generateStation('rake', level, mulberry32(seed), balance.minigames.rake as never);
  const pub = board.public as RakePublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

type Data = {
  outcome: string;
  phase: string;
  col: number;
  leave: number;
  facing: number;
  heaps: string;
  x: number;
  lit: number;
};
const data = (v: StationView) => v.hud().data as unknown as Data;
const tap = (v: StationView, a: Action) => (v.input(a, true), v.input(a, false), v.update(STEP));

/** Rakes the board's own fewest-stroke plan (`levelPlan`) through the arrows, X and A only. */
function level(view: StationView, pub: RakePublic): void {
  const plan = levelPlan(pub.heaps, pub.level, pub.depth)!;
  for (const k of plan) {
    if (data(view).phase !== 'level') break;
    while (data(view).col !== k.from) tap(view, data(view).col < k.from ? 'right' : 'left');
    while (data(view).leave !== k.leave) tap(view, data(view).leave < k.leave ? 'up' : 'down');
    if (data(view).facing !== k.to - k.from) tap(view, 'x');
    tap(view, 'a');
  }
}

/** Carries the billet over each spot by holding left or right (X held near it), and lets it go there. */
function setAll(view: StationView, pub: RakePublic): void {
  for (const s of pub.spots) {
    for (let i = 0; i < 2000 && Math.abs(data(view).x - s) > 0.006; i++) {
      const way: Action = data(view).x < s ? 'right' : 'left';
      const fine = Math.abs(data(view).x - s) < 0.03;
      if (fine) view.input('x', true);
      view.input(way, true);
      view.update(STEP);
      view.input(way, false);
      if (fine) view.input('x', false);
    }
    tap(view, 'a');
  }
}

describe('raking at the brick oven', () => {
  for (const lv of [1, 2, 3, 4, 5])
    it(`a record made through the view's actions wins at level ${lv}`, () => {
      const { board, pub, view } = deal(lv, 20 + lv);
      level(view, pub);
      expect(data(view).phase).toBe('set');
      setAll(view, pub);
      expect(view.over()).toBe(true);
      expect(data(view).outcome).toBe('set');
      expect(judge('rake', board.solution, view.record())).toBe(true);
    });

  it('billets let go at the wall are spent and lose', () => {
    const { board, pub, view } = deal(2, 5);
    level(view, pub);
    view.input('left', true);
    for (let i = 0; i < 200; i++) view.update(STEP);
    view.input('left', false);
    expect(data(view).x).toBe(0);
    for (let i = 0; i < 10 && !view.over(); i++) tap(view, 'a');
    expect(data(view).outcome).toBe('spent');
    expect(judge('rake', board.solution, view.record())).toBe(false);
  });

  it('a stroke that moves nothing is not made', () => {
    const { view } = deal(1, 4);
    while (data(view).leave < 10) tap(view, 'up');
    tap(view, 'a');
    expect(view.record()).toEqual({ strokes: [], sets: [] });
    expect(data(view).phase).toBe('level');
    view.destroy();
  });
});
