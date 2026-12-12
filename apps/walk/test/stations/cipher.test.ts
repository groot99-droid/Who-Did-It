import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type CipherPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_cipher';
import type { Action } from '../../src/stations/actions';
import type { StationView } from '../../src/stations/registry';

function deal(level: number, seed: number) {
  const board = generateStation('cipher', level, mulberry32(seed), balance.minigames.cipher as never);
  const pub = board.public as CipherPublic;
  const key = (board.solution as { key: number[] }).key;
  return { board, pub, key, view: build({ group: new Group(), pub, level, still: true }) };
}

const press = (view: StationView, a: Action, n = 1): void => {
  for (let i = 0; i < n; i++) {
    view.input(a, true);
    view.input(a, false);
    view.update(0.05);
  }
};

/** Turns wheel `w` (picked with left and right) to `to` the short way round, one press a place. */
function setWheel(view: StationView, w: number, to: number): void {
  const d = view.hud().data as { selected: number; positions: string };
  press(view, d.selected < w ? 'right' : 'left', Math.abs(w - d.selected));
  const at = Number(d.positions.split(',')[w]);
  const up = (((to - at) % 26) + 26) % 26;
  if (up <= 13) press(view, 'up', up);
  else press(view, 'down', 26 - up);
}

describe('the wire at the telegraph desk', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`wheels turned to the word and sent win at level ${level}`, () => {
      const { board, pub, key, view } = deal(level, 7 + level);
      expect(view.hud().data.wheels).toBe(pub.wheels);
      key.forEach((k, w) => setWheel(view, w, k));
      expect(view.hud().data.reads).toBe(pub.clear.map((c) => String.fromCharCode(65 + c)).join(''));
      press(view, 'a');
      expect(view.over()).toBe(true);
      expect(view.hud().data.solved).toBe(true);
      expect(judge('cipher', board.solution, view.record())).toBe(true);
    });

  it('a wrong send leaves the right letters lit, then the right one still wins', () => {
    const { board, pub, key, view } = deal(3, 5);
    if (pub.wheels > 1) setWheel(view, 1, key[1]!);
    setWheel(view, 0, key[0]! === 1 ? 2 : 1);
    press(view, 'a');
    expect(view.hud().line).toMatch(/^Wrong/);
    expect(view.hud().data.set).toBe(pub.wheels - 1);
    setWheel(view, 0, key[0]!);
    press(view, 'a');
    expect(judge('cipher', board.solution, view.record())).toBe(true);
  });

  it('six wrong sends close the line', () => {
    const { board, pub, key, view } = deal(1, 9);
    const wrong = [1, 2, 3, 4, 5, 6, 7].filter((p) => p !== key[0]);
    for (let i = 0; i < pub.maxGuesses; i++) {
      setWheel(view, 0, wrong[i]!);
      press(view, 'a');
    }
    expect(view.over()).toBe(true);
    expect(view.hud().line).toMatch(/No guesses left/);
    expect(judge('cipher', board.solution, view.record())).toBe(false);
  });

  it('a held turn runs on, and the same wheels sent twice are one guess', () => {
    const { view } = deal(1, 4);
    view.input('up', true);
    for (let i = 0; i < 20; i++) view.update(0.05);
    view.input('up', false);
    expect(Number((view.hud().data.positions as string).split(',')[0])).toBeGreaterThan(5);
    press(view, 'a');
    press(view, 'a');
    expect(view.hud().data.sends).toBe(1);
    view.destroy();
  });
});
