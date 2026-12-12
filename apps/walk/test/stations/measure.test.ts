import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type MeasurePublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_measure';
import type { StationView } from '../../src/stations/registry';
import type { Action } from '../../src/stations/actions';

const STEP = 0.02;

function deal(level: number, seed: number) {
  const board = generateStation('measure', level, mulberry32(seed), balance.minigames.measure as never);
  const pub = board.public as MeasurePublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

type Data = {
  outcome: string;
  needJar: number;
  needDrams: number;
  row: string;
  idx: number;
  places: string;
  net: number;
  poured: number;
  level: boolean;
};
const data = (v: StationView) => v.hud().data as unknown as Data;
const tap = (v: StationView, a: Action) => (v.input(a, true), v.input(a, false), v.update(STEP));
const ROWS = ['shelf', 'weights', 'pan'];

/** Where each weight goes to stand for `drams` (0 bench, 1 left pan, 2 beside the powder). */
function placesFor(weights: readonly number[], drams: number): number[] {
  let best: number[] | null = null;
  for (let code = 0; code < 3 ** weights.length; code++) {
    const p = weights.map((_, i) => Math.floor(code / 3 ** i) % 3);
    const net = p.reduce((a, x, i) => a + (x === 1 ? weights[i]! : x === 2 ? -weights[i]! : 0), 0);
    if (net === drams && (!best || p.filter((x) => x).length < best.filter((x) => x).length)) best = p;
  }
  return best!;
}

function goTo(view: StationView, row: number, idx: number): void {
  while (ROWS.indexOf(data(view).row) !== row) tap(view, ROWS.indexOf(data(view).row) < row ? 'down' : 'up');
  while (data(view).idx !== idx) tap(view, data(view).idx < idx ? 'right' : 'left');
}

/** One line of the card through the arrows, A, X: take the vessel, set the weights, pour to level, tip in. */
function doLine(view: StationView, pub: MeasurePublic, jar: number, drams: number): void {
  goTo(view, 0, jar);
  tap(view, 'a');
  const want = placesFor(pub.weights, drams);
  want.forEach((place, i) => {
    goTo(view, 1, i);
    while (Number(data(view).places.split(',')[i]) !== place) tap(view, 'a');
  });
  goTo(view, 2, 0);
  view.input('a', true);
  for (let k = 0; k < 500 && data(view).poured < drams / pub.capacity - 0.003; k++) view.update(STEP);
  view.input('a', false);
  view.update(STEP);
  tap(view, 'x');
}

describe('measuring at the bench', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a record made through the view's actions wins at level ${level}`, () => {
      const { board, pub, view } = deal(level, 60 + level);
      for (let i = 0; i < 12 && !view.over(); i++)
        doLine(view, pub, data(view).needJar, data(view).needDrams);
      expect(data(view).outcome).toBe('mixed');
      expect(judge('measure', board.solution, view.record())).toBe(true);
    });

  it('the wrong vessel tipped in spoils the remedy', () => {
    const { board, pub, view } = deal(2, 6);
    const d = data(view);
    doLine(view, pub, (d.needJar + 1) % pub.jars.length, d.needDrams);
    expect(data(view).outcome).toBe('spoiled');
    expect(judge('measure', board.solution, view.record())).toBe(false);
  });

  it('an over-poured pan cannot be tipped; Y empties it', () => {
    const { pub, view } = deal(1, 2);
    goTo(view, 0, data(view).needJar);
    tap(view, 'a');
    goTo(view, 2, 0);
    view.input('a', true);
    for (let k = 0; k < 100; k++) view.update(STEP);
    view.input('a', false);
    tap(view, 'x');
    expect(data(view)).toMatchObject({ level: false, outcome: 'play' });
    expect(data(view).poured).toBeGreaterThan(pub.toleranceFrac);
    tap(view, 'y');
    expect(data(view).poured).toBe(0);
    view.destroy();
  });
});
