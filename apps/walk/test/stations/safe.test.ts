import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { checkStation, generateStation, mulberry32, type SafePublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_safe';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.01;

function deal(level: number, seed: number) {
  const board = generateStation('safe', level, mulberry32(seed), balance.minigames.safe as never);
  const pub = board.public as SafePublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}
type Data = { state: string; feel: number; set: number; pos: number; stops: number };
const data = (view: StationView) => view.hud().data as Data;

/** Plays by feel only, as a cracker would: hold a way until the HUD says the gate sits deep, then turn back (the
 * stop) and keep turning that way for the next wheel. */
function crack(view: StationView): void {
  let key: 'left' | 'right' = 'right';
  view.input(key, true);
  for (let i = 0; i < 9000 && !view.over(); i++) {
    const d = data(view);
    if (d.feel === 2) {
      const before = d.set;
      view.input(key, false);
      key = key === 'right' ? 'left' : 'right';
      view.input(key, true);
      // A stop too soon binds; the held key tries again on its next mark.
      for (let k = 0; k < 200 && data(view).set === before && !view.over() && data(view).feel === 2; k++)
        view.update(STEP);
    }
    view.update(STEP);
  }
  view.input(key, false);
}

describe('the safe', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a dial turned by feel through the view's buttons opens the door at level ${level}`, () => {
      const { board, view } = deal(level, 40 + level);
      crack(view);
      expect(view.over()).toBe(true);
      expect(data(view).state).toBe('open');
      expect(checkStation('safe', board.solution, view.record())).toBe(true);
      expect(judge('safe', board.solution, view.record())).toBe(true);
    });

  it('stops anywhere but the gate drop every wheel and the door stays shut', () => {
    const { board, pub, view } = deal(3, 12);
    let way: 'left' | 'right' = 'right';
    for (let n = 0; n < pub.maxAttempts + 2 && !view.over(); n++) {
      for (let k = 0; k < 3; k++) {
        view.input(way, true);
        view.input(way, false);
        view.update(0.2);
      }
      way = way === 'right' ? 'left' : 'right';
      if (data(view).set > 0) break;
    }
    for (let t = 0; t < pub.timeLimitS + 1 && !view.over(); t += 0.5) view.update(0.5);
    expect(view.over()).toBe(true);
    expect(data(view).state).toBe('shut');
    expect(judge('safe', board.solution, view.record())).toBe(false);
  });

  it('kneels at the dial, and the dial turns a mark a press', () => {
    const { view } = deal(1, 1);
    expect(view.pose().eye[2]).toBeCloseTo(0.62);
    view.input('right', true);
    view.input('right', false);
    expect(data(view).pos).toBe(1);
    view.input('right', true);
    view.update(0.36 + 0.13 * 3); // 1 mark on the press, then at 0.35, 0.48, 0.61 and 0.74 s
    view.input('right', false);
    expect(data(view).pos).toBe(6);
    view.destroy();
  });
});
