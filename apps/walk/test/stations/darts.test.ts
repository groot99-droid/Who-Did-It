import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type DartsPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_darts';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.02;

function deal(level: number, seed: number) {
  const board = generateStation('darts', level, mulberry32(seed), balance.minigames.darts as never);
  const pub = board.public as DartsPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true, dress: 'tavernDarts' }) };
}

/** Plays as `solve` does, but only through the view's actions and what its HUD shows: A held to steady while the
 * breath will see the shake into the bull, let go to throw once it is there. */
function playWell(view: StationView, pub: DartsPublic): void {
  const calm = pub.bullFrac * 0.8;
  const need = Math.min(1, ((pub.tremorMax - calm) / pub.calmPerS) * pub.drainPerS + 0.05);
  let held = false;
  for (let i = 0; i < 6000 && !view.over(); i++) {
    const d = view.hud().data as { ready: boolean; tremor: number; breath: number; winded: boolean };
    if (d.ready && d.tremor <= calm) {
      if (!held) view.input('a', true);
      view.input('a', false);
      held = false;
    } else if (!held && d.ready && d.breath >= (d.tremor <= pub.tremorStart ? 0 : need)) {
      view.input('a', true);
      held = true;
    }
    view.update(STEP);
  }
}

describe('darts at the oche', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a record made through the view's actions wins at level ${level}`, () => {
      const { board, pub, view } = deal(level, 7 + level);
      playWell(view, pub);
      expect(view.over()).toBe(true);
      expect(view.hud().data.outcome).toBe('won');
      expect(judge('darts', board.solution, view.record())).toBe(true);
    });

  it('a hand thrown off the board loses', () => {
    const { board, view } = deal(2, 11);
    view.input('right', true);
    for (let i = 0; i < 200; i++) view.update(STEP);
    view.input('right', false);
    for (let i = 0; i < 3000 && !view.over(); i++) {
      if (i % 50 === 0) {
        view.input('a', true);
        view.input('a', false);
      }
      view.update(STEP);
    }
    expect(view.hud().data).toMatchObject({ outcome: 'spent' });
    expect(view.hud().data.total).toBeLessThan(30);
    expect(judge('darts', board.solution, view.record())).toBe(false);
  });

  it('stands at the oche and draws nothing it does not dispose', () => {
    const { view } = deal(1, 1);
    expect(view.pose().eye[2]).toBeCloseTo(2.37);
    expect(view.hud().goal).toMatch(/^Score 100 or more with 5 darts/);
    view.destroy();
  });
});
