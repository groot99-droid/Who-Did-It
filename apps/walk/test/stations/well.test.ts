import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { generateStation, mulberry32, stationOutcome, type WellPublic } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { judge } from '../../src/stations/flow';
import { arcs, build } from '../../src/stations/v_well';

const STEP = 0.05;

function deal(seed: number, still: boolean) {
  const board = generateStation('well', 1, mulberry32(seed), balance.minigames.well as never);
  const pub = board.public as WellPublic;
  const outcome = (m: readonly number[]) => stationOutcome('well', board.solution, m);
  return { board, pub, view: build({ group: new Group(), pub, level: 1, still, outcome }) };
}

describe('the well', () => {
  for (const still of [false, true])
    it(`a dropped coin settles the needle on the band the rule reveals (${still ? 'still' : 'moving'})`, () => {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 40; seed++) {
        const { board, pub, view } = deal(seed, still);
        expect(view.over()).toBe(false);
        view.input('a', true);
        view.input('a', false);
        view.input('a', true); // a second drop is nothing
        for (let t = 0; t < pub.spinS + 0.5; t += STEP) view.update(STEP);
        expect(view.over()).toBe(true);
        expect(view.record()).toEqual({ moves: [0] });
        const step = stationOutcome('well', board.solution, [0])!;
        const band = (step.reveal as { band: string }).band;
        const d = view.hud().data as { band: string; needle: number };
        expect(d.band).toBe(band);
        const arc = arcs(pub).find((a) => a.band === band)!;
        expect(d.needle).toBeGreaterThan(arc.from);
        expect(d.needle).toBeLessThan(arc.to);
        expect(view.hud().goal).toMatch(/^The needle settles on /);
        // The runner's verdict is the rule's: only a band that pays more than the coin is a win (none does).
        expect(judge('well', board.solution, view.record())).toBe(step.payoutMult > 1);
        seen.add(band);
      }
      expect(seen.size).toBeGreaterThanOrEqual(4);
    });

  it('nothing is dropped until A, and a well with no coin dropped is no play', () => {
    const { board, view } = deal(3, false);
    for (let t = 0; t < 5; t += STEP) view.update(STEP);
    expect(view.over()).toBe(false);
    expect(judge('well', board.solution, view.record())).toBe(false);
    view.destroy();
  });
});
