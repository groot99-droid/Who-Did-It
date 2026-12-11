import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, type FishingPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { build } from '../../src/stations/v_fishing';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.02;

function deal(level: number, seed: number) {
  const board = generateStation('fishing', level, mulberry32(seed), balance.minigames.fishing as never);
  const pub = board.public as FishingPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true }) };
}

interface Data {
  phase: string;
  power: number;
  shoalLo: number;
  shoalHi: number;
  biting: boolean;
  tension: number;
  bandLo: number;
  bandHi: number;
}

const tap = (view: StationView): void => {
  view.input('a', true);
  view.input('a', false);
};

/** Plays only through A and what the HUD shows: hold to swing, let go with the ring over the shoal on the way up,
 * strike when the float goes under, reel whenever the needle stands in the band. */
function playWell(view: StationView): void {
  let prev = 0;
  let since = 1;
  for (let i = 0; i < 4000 && !view.over(); i++) {
    const d = view.hud().data as unknown as Data;
    since += STEP;
    if (d.phase === 'idle') view.input('a', true);
    else if (d.phase === 'swing') {
      const mid = (d.shoalLo + d.shoalHi) / 2;
      if (d.power > prev && Math.abs(d.power - mid) < (d.shoalHi - d.shoalLo) / 4) view.input('a', false);
      prev = d.power;
    } else if (d.phase === 'wait' && d.biting) tap(view);
    else if (d.phase === 'reel' && since >= 0.05 && d.tension >= d.bandLo && d.tension <= d.bandHi) {
      tap(view);
      since = 0;
    }
    view.update(STEP);
  }
}

describe('fishing off the jetty', () => {
  for (const level of [1, 2, 3, 4, 5])
    it(`a record made through A wins at level ${level}`, () => {
      const { board, view } = deal(level, 7 + level);
      playWell(view);
      expect(view.over()).toBe(true);
      expect(view.hud().data.outcome).toBe('landed');
      expect(judge('fishing', board.solution, view.record())).toBe(true);
    });

  it('casts let go at once land in dead water and spend the bait', () => {
    const { board, view } = deal(2, 11);
    for (let i = 0; i < 2000 && !view.over(); i++) {
      if (i % 25 === 0) tap(view);
      view.update(STEP);
    }
    expect(view.hud().data.outcome).toBe('spent');
    expect(judge('fishing', board.solution, view.record())).toBe(false);
  });

  it('a strike before the bite scares the fish', () => {
    const { board, view } = deal(1, 3);
    view.input('a', true);
    for (let i = 0; i < 400; i++) {
      const d = view.hud().data as unknown as Data;
      if (d.phase !== 'swing') break;
      if (d.power >= (d.shoalLo + d.shoalHi) / 2) view.input('a', false);
      view.update(STEP);
    }
    view.update(STEP);
    tap(view);
    expect(view.hud().line).toMatch(/Too soon/);
    expect(judge('fishing', board.solution, view.record())).toBe(false);
  });

  it('stands on the jetty and disposes what it drew', () => {
    const { view } = deal(1, 1);
    expect(view.pose().eye[2]).toBeCloseTo(0.6);
    expect(view.hud().goal).toMatch(/^Land a fish · 3 of 3 casts/);
    view.destroy();
  });
});
