import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type KneadPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_knead';
import type { StationView } from '../../src/stations/registry';
import type { Action } from '../../src/stations/actions';

const STEP = 0.02;
const WAYS: Action[] = ['up', 'right', 'down', 'left'];

function deal(level: number, seed: number) {
  const board = generateStation('knead', level, mulberry32(seed), balance.minigames.knead as never);
  const pub = board.public as KneadPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

type Data = { phase: string; ring: number; zoneFrom: number; zoneTo: number; fold: number; outcome: string };
const data = (v: StationView) => v.hud().data as unknown as Data;

/** Holds A until the dot is in the middle of the green (read off the HUD), lets go, folds the way shown. */
function playWell(view: StationView): void {
  for (let i = 0; i < 40 && !view.over(); i++) {
    view.input('a', true);
    for (let k = 0; k < 200; k++) {
      view.update(STEP);
      const d = data(view);
      if (d.ring >= (d.zoneFrom + d.zoneTo) / 2) break;
    }
    view.input('a', false);
    view.update(STEP);
    const way = WAYS[data(view).fold]!;
    view.input(way, true);
    view.input(way, false);
    view.update(0.3);
  }
}

describe('kneading at the trough', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a record made through the view's actions wins at level ${level}`, () => {
      const { board, view } = deal(level, 3 + level);
      playWell(view);
      expect(view.over()).toBe(true);
      expect(data(view).outcome).toBe('kneaded');
      expect(judge('knead', board.solution, view.record())).toBe(true);
    });

  it('pushes let go at once tear the dough, and the third spoils it', () => {
    const { board, view } = deal(2, 9);
    for (let i = 0; i < 10 && !view.over(); i++) {
      view.input('a', true);
      view.update(STEP);
      view.input('a', false);
      view.update(0.2);
    }
    expect(data(view)).toMatchObject({ outcome: 'torn' });
    expect(view.record()).toMatchObject({ strokes: [{ fold: -1 }, { fold: -1 }, { fold: -1 }] });
    expect(judge('knead', board.solution, view.record())).toBe(false);
  });

  it('a wrong fold tears it', () => {
    const { view } = deal(1, 2);
    view.input('a', true);
    for (let k = 0; k < 200 && data(view).ring < (data(view).zoneFrom + data(view).zoneTo) / 2; k++)
      view.update(STEP);
    view.input('a', false);
    const wrong = WAYS[(data(view).fold + 1) % 4]!;
    view.input(wrong, true);
    expect(view.hud().data).toMatchObject({ tears: 1, smooth: 0, last: 'misfold' });
    view.destroy();
  });
});
