import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { mulberry32, type PourPublic } from '@wdi/shared/rules';
import { BOARD_ROWS, TASKS, boardGame, choreGame, stationGame } from '../../src/stations/games';
import { ROWS } from '../../src/stations/place';
import { build } from '../../src/stations/v_pour';
import type { StationView } from '../../src/stations/registry';

const STEP = 0.02;
const lantern = choreGame(TASKS.lightLanterns!, BOARD_ROWS.lanternPour!);

function deal(level: number, seed: number) {
  const board = lantern.deal(level, mulberry32(seed));
  const pub = board.public as PourPublic;
  return { board, pub, view: build({ group: new Group(), pub, level, still: true, dress: 'lanternPour' }) };
}

/** Pours through the view only: hold A until its HUD shows the level at the band's middle, then let go. */
function pour(view: StationView, aim = 0.5): void {
  for (let i = 0; i < 20000 && !view.over(); i++) {
    const d = view.hud().data as { level: number; band: number; bandFrac: number; holding: boolean };
    if (!d.holding) view.input('a', true);
    else if (d.level >= d.band + d.bandFrac * aim) view.input('a', false);
    view.update(STEP);
  }
}

describe('the pour board in the walk', () => {
  it('fills the lantern to the line at every level, and the shared rule agrees', () => {
    for (let level = 1; level <= 5; level++) {
      const { board, view, pub } = deal(level, 11 + level);
      pour(view);
      expect(view.over()).toBe(true);
      expect((view.record() as { holdsS: number[] }).holdsS).toHaveLength(pub.steps);
      expect(lantern.judge(board.solution, view.record())).toBe(true);
    }
  });

  it('spills past the rim and empties, and a record short of the steps fails', () => {
    const { board, view } = deal(1, 3);
    view.input('a', true);
    for (let i = 0; i < 400; i++) view.update(STEP);
    expect(view.hud().data).toMatchObject({ level: 0, step: 0, last: 'spilled' });
    expect(lantern.judge(board.solution, view.record())).toBe(false);
  });

  it('keeps a short pour and goes on from it', () => {
    const { view } = deal(1, 5);
    view.input('a', true);
    view.update(0.1);
    view.input('a', false);
    const kept = (view.hud().data as { level: number }).level;
    expect(view.hud().data).toMatchObject({ step: 0, last: 'short' });
    expect(kept).toBeGreaterThan(0);
  });
});

describe('games', () => {
  it('a chore wants its tool; the dev hook plays its board alone', () => {
    expect(lantern.needs).toMatchObject({ item: 'oil' });
    expect(lantern.needs!.fail).toContain('Oil');
    expect(boardGame('lanternPour')).toMatchObject({ id: 'lanternPour', view: 'pour' });
    expect(boardGame('lanternPour')!.needs).toBeUndefined();
    expect(boardGame('tavernDarts')).toMatchObject({ view: 'darts' });
    expect(boardGame('nothing')).toBeNull();
  });

  it('a station of a board kind is judged by the shared board rule', () => {
    const offer = stationGame(ROWS.altarOffering!);
    expect(offer.view).toBe('pour');
    const b = offer.deal(1, mulberry32(2));
    const p = b.public as PourPublic;
    const holds = p.bands.map((x) => (x + p.bandFrac / 2) / p.ratePerS);
    expect(offer.judge(b.solution, { holdsS: holds })).toBe(true);
    expect(offer.judge(b.solution, { holdsS: holds.slice(1) })).toBe(false);
  });
});
