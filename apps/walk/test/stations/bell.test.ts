import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type BellPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_bell';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.02;

function deal(level: number, seed: number) {
  const board = generateStation('bell', level, mulberry32(seed), balance.minigames.bell as never);
  const pub = board.public as BellPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

const pull = (view: StationView): void => {
  view.input('a', true);
  view.input('a', false);
};

describe('ringing the hours', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`pulls made when the lit end says so ring the hour at level ${level}`, () => {
      const { board, view } = deal(level, 7 + level);
      for (let i = 0; i < 6000 && !view.over(); i++) {
        if (view.hud().data.onSwing) pull(view);
        view.update(STEP);
      }
      expect(view.hud().data).toMatchObject({ state: 'rung', weak: 0 });
      expect(judge('bell', board.solution, view.record())).toBe(true);
    });

  it('pulls on the beat of a clock, not the swing, spoil the ring', () => {
    const { board, view } = deal(3, 11);
    for (let i = 0; i < 6000 && !view.over(); i++) {
      if (i % 37 === 0 && !view.hud().data.onSwing) pull(view);
      view.update(STEP);
    }
    expect(view.hud().data.state).toBe('spoiled');
    expect(view.hud().line).toMatch(/spoiled/);
    expect(judge('bell', board.solution, view.record())).toBe(false);
  });

  it('an hour left alone passes unrung', () => {
    const { board, pub, view } = deal(1, 2);
    for (let t = 0; t <= pub.timeLimitS + 1; t += 0.5) view.update(0.5);
    expect(view.over()).toBe(true);
    expect(view.hud().data.state).toBe('late');
    expect(judge('bell', board.solution, view.record())).toBe(false);
  });

  it('stands under the bell and disposes what it drew', () => {
    const { view } = deal(1, 1);
    expect(view.pose().look[1]).toBeGreaterThan(view.pose().eye[1]);
    expect(view.hud().goal).toMatch(/^Ring 6 strokes on the swing/);
    view.update(0.1);
    view.destroy();
  });
});
