import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { mulberry32 } from '@wdi/shared/rules';
import { BOARD_ROWS, TASKS, boardGame, choreGame } from '../../src/stations/games';
import { VIEWS, type StationView, type ViewModule } from '../../src/stations/registry';
import * as crates from '../../src/stations/v_crates';
import * as slide from '../../src/stations/v_slide';
import * as stoke from '../../src/stations/v_stoke';
import * as tap from '../../src/stations/v_tap';

const STEP = 0.02;
type Data = Record<string, number | string | boolean>;

/** A chore's board dealt at `level`, and its view dressed by the row. */
function deal(mod: ViewModule, rowId: string, level: number, seed: number) {
  const row = BOARD_ROWS[rowId]!;
  const game = choreGame(TASKS[row.task]!, row);
  const board = game.deal(level, mulberry32(seed));
  const view = mod.build({ group: new Group(), pub: board.public, level, still: true, dress: rowId });
  return { game, board, view };
}

/** Runs the view on, calling `act` with its HUD's figures each tick, until it is over. */
function play(view: StationView, act: (d: Data) => void, ticks = 30000): void {
  for (let i = 0; i < ticks && !view.over(); i++) {
    act(view.hud().data);
    view.update(STEP);
  }
}

const press = (view: StationView, a: 'a' | 'up' | 'down') => (view.input(a, true), view.input(a, false));
/** Whether a 0-to-1 figure sits in the middle half of its band. */
const mid = (x: number, d: Data) =>
  x >= Number(d.band) + Number(d.bandFrac) * 0.25 && x <= Number(d.band) + Number(d.bandFrac) * 0.75;

const PLAYS: Record<string, { mod: ViewModule; rows: string[]; act: (v: StationView) => (d: Data) => void }> =
  {
    slide: {
      mod: slide,
      rows: ['pumpSlide', 'proofSlide'],
      act: (v) => (d) =>
        press(v, d.sel === d.glowing ? 'a' : Number(d.sel) < Number(d.glowing) ? 'down' : 'up'),
    },
    tap: { mod: tap, rows: ['letterTap'], act: (v) => (d) => mid(Number(d.marker), d) && press(v, 'a') },
    crates: {
      mod: crates,
      rows: ['fenceCrates', 'flourCrates', 'coldCrates'],
      act: (v) => (d) => (!d.live || mid(Number(d.needle), d)) && press(v, 'a'),
    },
    stoke: {
      mod: stoke,
      rows: ['ovenStoke'],
      act: (v) => (d) => Number(d.heat) < Number(d.band) + 0.02 && press(v, 'a'),
    },
  };

describe('the chore boards in the walk', () => {
  for (const [kind, p] of Object.entries(PLAYS))
    it(`${kind}: played through the view at every level, every row's record passes the shared rule`, () => {
      for (const row of p.rows)
        for (let level = 1; level <= 5; level++) {
          const { game, board, view } = deal(p.mod, row, level, 31 * level + row.length);
          expect(view.hud().goal).not.toBe('');
          play(view, p.act(view));
          expect(view.over(), `${row} at ${level}`).toBe(true);
          expect(game.judge(board.solution, view.record()), `${row} at ${level}`).toBe(true);
        }
    });

  it('a bad record fails: the wrong slot comes back, a tap off the band restarts, an unfinished board loses', () => {
    const s = deal(slide, 'proofSlide', 1, 4);
    const wrong = (s.view.hud().data.glowing as number) === 0 ? 'down' : 'up';
    if (wrong === 'down') press(s.view, 'down');
    press(s.view, 'a');
    expect(s.view.hud().data).toMatchObject({ step: 0, last: 'back' });
    expect(s.game.judge(s.board.solution, s.view.record())).toBe(false);
    expect(s.game.judge(s.board.solution, { slots: [3, 2, 1, 0, 4] })).toBe(false);

    const t = deal(tap, 'letterTap', 1, 4);
    const off = (d: Data) => {
      const m = Number(d.marker);
      return m < Number(d.band) || m > Number(d.band) + Number(d.bandFrac);
    };
    play(t.view, (d) => off(d) && press(t.view, 'a'), 50);
    expect(t.view.hud().data).toMatchObject({ hits: 0, last: 'miss' });
    expect(t.game.judge(t.board.solution, t.view.record())).toBe(false);

    const c = deal(crates, 'coldCrates', 1, 4);
    press(c.view, 'a');
    expect(c.view.hud().data).toMatchObject({ placed: 1, live: false });
    expect(c.game.judge(c.board.solution, c.view.record())).toBe(false);

    const k = deal(stoke, 'ovenStoke', 1, 4);
    for (let i = 0; i < 6; i++) press(k.view, 'a');
    play(k.view, () => {}, 200);
    expect(k.view.over()).toBe(false);
    expect(k.game.judge(k.board.solution, k.view.record())).toBe(false);
  });

  it('every board row has a view, and plays alone by the dev hook', () => {
    for (const [id, row] of Object.entries(BOARD_ROWS)) {
      expect(VIEWS[row.kind], id).toBeDefined();
      expect(boardGame(id)?.needs, id).toBeUndefined();
    }
  });
});
