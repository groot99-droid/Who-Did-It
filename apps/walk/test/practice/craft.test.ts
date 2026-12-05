import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { mulberry32 } from '@wdi/shared/rules';
import interactionsJson from '@wdi/content/data/interactions.json';
import {
  CRAFT_BOARDS,
  RECIPES,
  craftById,
  craftGame,
  craftLevel,
  craftsOfProp,
} from '../../src/practice/craft';
import { choices, pick, thingOfProp, thingStand } from '../../src/stations/place';
import type { StationView, ViewModule } from '../../src/stations/registry';
import * as crates from '../../src/stations/v_crates';
import * as pour from '../../src/stations/v_pour';
import * as slide from '../../src/stations/v_slide';
import * as stoke from '../../src/stations/v_stoke';
import * as tap from '../../src/stations/v_tap';

const STEP = 0.02;
type Data = Record<string, number | string | boolean>;
const MODS: Record<string, ViewModule> = { pour, slide, tap, crates, stoke };

const press = (view: StationView, a: 'a' | 'up' | 'down') => (view.input(a, true), view.input(a, false));
const mid = (x: number, d: Data) =>
  x >= Number(d.band) + Number(d.bandFrac) * 0.25 && x <= Number(d.band) + Number(d.bandFrac) * 0.75;

/** A scripted hand per board, reading only the view's HUD figures and pressing through its input. */
const ACT: Record<string, (v: StationView) => (d: Data) => void> = {
  pour: (v) => (d) => {
    if (!d.holding) v.input('a', true);
    else if (Number(d.level) >= Number(d.band) + Number(d.bandFrac) * 0.5) v.input('a', false);
  },
  slide: (v) => (d) =>
    press(v, d.sel === d.glowing ? 'a' : Number(d.sel) < Number(d.glowing) ? 'down' : 'up'),
  tap: (v) => (d) => mid(Number(d.marker), d) && press(v, 'a'),
  crates: (v) => (d) => (!d.live || mid(Number(d.needle), d)) && press(v, 'a'),
  stoke: (v) => (d) => Number(d.heat) < Number(d.band) + 0.02 && press(v, 'a'),
};

const CLASSES = (interactionsJson as unknown as { classes: Record<string, { match: { kinds?: string[] } }> })
  .classes;
const stationRecipes = Object.values(RECIPES).filter((r) => r.station);

describe('crafting in the walk', () => {
  it('every station class a recipe names has a board, and every board a view and its dress', () => {
    const used = new Set(stationRecipes.map((r) => r.station!));
    for (const cls of used) {
      expect(CRAFT_BOARDS[cls], `unmapped station class ${cls}`).toBeDefined();
      expect(MODS[CRAFT_BOARDS[cls]!.view], cls).toBeDefined();
    }
  });

  it('the level is the hold halved and rounded up, from 1 to 3', () => {
    expect(craftLevel({ ...RECIPES.torch!, craftS: 2 })).toBe(1);
    expect(craftLevel({ ...RECIPES.torch!, craftS: 3 })).toBe(2);
    expect(craftLevel({ ...RECIPES.torch!, craftS: 5 })).toBe(3);
    expect(craftLevel({ ...RECIPES.torch!, craftS: 8 })).toBe(3);
    expect(craftLevel({ ...RECIPES.torch!, craftS: 0 })).toBe(1);
  });

  it('a hand recipe is left out', () => {
    for (const r of Object.values(RECIPES).filter((x) => !x.station)) expect(craftGame(r), r.id).toBeNull();
    expect(craftById('torch')).toBeNull();
    expect(craftById('nothing')).toBeNull();
  });

  it('every station recipe deals its board, and a scripted hand through the view passes the judge at its level', () => {
    for (const r of stationRecipes) {
      const g = craftGame(r)!;
      const b = CRAFT_BOARDS[r.station!]!;
      expect(g).toMatchObject({ id: r.id, view: b.view, dress: b.dress, difficulty: craftLevel(r) });
      const level = g.difficulty;
      const board = g.deal(level, mulberry32(r.id.length * 17 + level));
      const view = MODS[g.view]!.build({
        group: new Group(),
        pub: board.public,
        level,
        still: true,
        dress: b.dress,
      });
      expect(view.hud().goal, r.id).not.toMatch(
        /^(Pour to the line|Fill the slots|Tap in the band|Load the crates|Keep the fire)/,
      );
      const act = ACT[g.view]!(view);
      for (let i = 0; i < 30000 && !view.over(); i++) {
        act(view.hud().data);
        view.update(STEP);
      }
      expect(view.over(), r.id).toBe(true);
      expect(g.judge(board.solution, view.record()), r.id).toBe(true);
      // Nothing played is a loss.
      expect(
        g.judge(
          board.solution,
          MODS[g.view]!.build({ group: new Group(), pub: board.public, level, still: true }).record(),
        ),
        r.id,
      ).toBe(false);
    }
  });

  it('the result card names the hold, the station and the output', () => {
    expect(craftById('lantern')!.pay(true, null, null)).toBe(
      'In the 2.5D game this is a 4 s hold at the oven that makes Lantern, from 1 Tin Ore and 1 Pine Resin (given here).',
    );
    expect(craftById('herbBread')!.pay(true, null, null)).toContain(
      '6 s hold at the brick oven that makes Herb Bread',
    );
    expect(craftById('tinMail')!.label).toBe('Make Tin Mail');
  });

  it('a station prop offers its recipes after its station and chore', () => {
    const kind = (k: string) => ({ id: `xx.${k}`, kind: k });
    for (const cls of new Set(stationRecipes.map((r) => r.station!))) {
      const k = CLASSES[cls]!.match.kinds![0]!;
      const want = stationRecipes.filter((r) => r.station === cls).map((r) => r.id);
      expect(
        craftsOfProp(kind(k)).map((g) => g.id),
        cls,
      ).toEqual(want);
      const t = thingOfProp(kind(k))!;
      const list = choices(t, null);
      expect(
        list.slice(-want.length).map((x) => x.game?.id),
        cls,
      ).toEqual(want);
    }
    // The kiln: its station game leads, then the Tin Ingot.
    const kiln = choices(thingOfProp(kind('kiln'))!, null);
    expect(kiln.map((x) => x.label)).toEqual(['Fire the kiln', 'Make Tin Ingot']);
    // A basin has no station game: the first recipe leads.
    const basin = thingOfProp(kind('basin'))!;
    expect(pick(basin, null).game?.id).toBe('spade');
    expect(choices(basin, null)).toHaveLength(stationRecipes.filter((r) => r.station === 'basin').length);
    // A game whose view is not loaded is not offered, and the place stands at the first one that is.
    const oven = thingOfProp(kind('oven'))!;
    const can = (v: string) => v !== 'peel';
    expect(choices(oven, null, (g) => can(g.view))[0]?.game?.id).toBe('lantern');
    expect(thingStand(oven, (v) => (can(v) ? 1.2 : null))).toBe(1.2);
    expect(thingOfProp({ id: 'xx.chair', kind: 'chair' })).toBeNull();
  });
});
