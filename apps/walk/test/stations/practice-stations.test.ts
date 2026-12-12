import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { mulberry32 } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { SEARCH_HOLD_S, boardGame, type Game } from '../../src/stations/games';
import { classesOfProp, thingOfProp, type SceneFile } from '../../src/stations/place';
import type { StationView, ViewModule } from '../../src/stations/registry';
import * as crates from '../../src/stations/v_crates';
import * as lockpick from '../../src/stations/v_lockpick';
import * as pour from '../../src/stations/v_pour';
import * as search from '../../src/stations/v_search';
import * as stoke from '../../src/stations/v_stoke';
import * as tap from '../../src/stations/v_tap';

const STEP = 0.02;
type Data = Record<string, number | string | boolean>;

function deal(mod: ViewModule, game: Game, level: number, seed: number) {
  const board = game.deal(level, mulberry32(seed));
  const view = mod.build({ group: new Group(), pub: board.public, level, still: true, dress: game.id });
  return { board, view };
}
function play(view: StationView, act: (d: Data) => void, ticks = 30000): void {
  for (let i = 0; i < ticks && !view.over(); i++) {
    act(view.hud().data);
    view.update(STEP);
  }
}
const press = (view: StationView, a: 'a' | 'up' | 'down' | 'left' | 'right') => (
  view.input(a, true),
  view.input(a, false)
);
const mid = (x: number, d: Data) =>
  x >= Number(d.band) + Number(d.bandFrac) * 0.25 && x <= Number(d.band) + Number(d.bandFrac) * 0.75;

/** The pour: hold A, let go in the middle of the band. */
function pourAct(v: StationView) {
  return (d: Data) => {
    if (!d.holding) v.input('a', true);
    else if (Number(d.level) >= Number(d.band) + Number(d.bandFrac) * 0.5) v.input('a', false);
  };
}

/** The lock: lift the selected pin to its set point, a short press of A, then the next pin. */
function lockAct(v: StationView) {
  return (d: Data) => {
    if (d.pressed) return v.input('a', false);
    if (d.pinSet) return press(v, 'right');
    const off = Number(d.setPoint) - Number(d.lift);
    if (Math.abs(off) > Number(d.band) * 0.4) return press(v, off > 0 ? 'up' : 'down');
    if (d.ready) v.input('a', true);
  };
}

const ACT: Record<string, { mod: ViewModule; act: (v: StationView) => (d: Data) => void }> = {
  tap: { mod: tap, act: (v) => (d) => mid(Number(d.marker), d) && press(v, 'a') },
  crates: { mod: crates, act: (v) => (d) => (!d.live || mid(Number(d.needle), d)) && press(v, 'a') },
  stoke: { mod: stoke, act: (v) => (d) => Number(d.heat) < Number(d.band) + 0.02 && press(v, 'a') },
  pour: { mod: pour, act: pourAct },
  lockpick: { mod: lockpick, act: lockAct },
};

const ROWS = [
  'armWrestle',
  'haggle',
  'altarOffering',
  'temper',
  'butcher',
  'fireKiln',
  'jailGym',
  'jailYard',
  'jailScrub',
  'lockpick',
  'pickContainer',
];

describe('the practice stations, the jail and the lock pick', () => {
  for (const id of ROWS)
    it(`${id}: played through the view at levels 1 to 5, the record passes the shared judge`, () => {
      const game = boardGame(id)!;
      expect(game, id).not.toBeNull();
      const p = ACT[game.view]!;
      for (let level = 1; level <= 5; level++) {
        const { board, view } = deal(p.mod, game, level, 17 * level + id.length);
        expect(view.hud().goal).not.toBe('');
        play(view, p.act(view));
        expect(view.over(), `${id} at ${level}`).toBe(true);
        expect(game.judge(board.solution, view.record()), `${id} at ${level}`).toBe(true);
        expect(game.pay(true, view.record(), board.solution)).toMatch(/^In the 2\.5D game/);
      }
    });

  it("each new row dresses its view (the door is the pick view's plain)", () => {
    for (const id of ROWS.filter((r) => r !== 'lockpick')) {
      const game = boardGame(id)!;
      const { view } = deal(ACT[game.view]!.mod, game, 1, 3);
      const plain = ACT[game.view]!.mod.build({
        group: new Group(),
        pub: game.deal(1, mulberry32(3)).public,
        level: 1,
        still: true,
      });
      expect(view.hud().goal, id).not.toBe(plain.hud().goal);
    }
  });

  it('a bad record fails: a snapped pick, an unset pin, a malformed trace', () => {
    const game = boardGame('lockpick')!;
    const { board, view } = deal(lockpick, game, 2, 9);
    view.input('a', true);
    play(view, () => {}, 1000);
    expect(view.hud().data).toMatchObject({ snapped: true, last: 'snap' });
    expect(game.judge(board.solution, view.record())).toBe(false);
    expect(game.title!(false, view.record(), board.solution)).toBe('Snapped');
    expect(game.pay(false, view.record(), board.solution)).toContain('Lockpicks be spent');

    const b = deal(lockpick, game, 1, 9);
    play(b.view, () => {}, 20);
    b.view.input('a', true);
    b.view.update(0.1);
    b.view.input('a', false);
    expect(b.view.over()).toBe(false);
    expect(game.judge(b.board.solution, b.view.record())).toBe(false);
    expect(game.judge(b.board.solution, { trace: [{ t: 0, pin: 9, lift: 0.5, tension: 0.2 }] })).toBe(false);
    expect(game.judge(b.board.solution, null)).toBe(false);

    const y = boardGame('jailYard')!;
    const c = deal(crates, y, 3, 4);
    press(c.view, 'a');
    expect(y.judge(c.board.solution, c.view.record())).toBe(false);
  });

  it('the jail games take their level and the yard its time from balance.json, and say what the cell would do', () => {
    expect(boardGame('jailGym')).toMatchObject({ view: 'tap', difficulty: balance.jail.gym.difficulty });
    expect(boardGame('jailYard')).toMatchObject({
      view: 'crates',
      difficulty: balance.jail.yard.difficulty,
      limitS: balance.jail.yard.boardS,
      sameOnLoss: false,
    });
    expect(boardGame('jailScrub')).toMatchObject({ view: 'pour', difficulty: balance.jail.scrub.difficulty });
    expect(boardGame('jailYard')!.pay(false, null, null)).toContain('county jail');
    expect(boardGame('armWrestle')!.limitS).toBe(20);
    expect(boardGame('haggle')!.pay(true, null, null)).toContain('a miss');
    expect(boardGame('temper')!.pay(true, null, null)).toContain('spare uses');
    expect(boardGame('butcher')!.pay(true, null, null)).toBe('In the 2.5D game a win gives 2 game fillings.');
  });

  it('a search is a hold of the hold time; let go early, the ring empties', () => {
    const game = boardGame('searchContainer')!;
    expect(SEARCH_HOLD_S).toBeGreaterThan(0);
    const { board, view } = deal(search, game, 1, 1);
    view.input('a', true);
    play(view, () => {}, Math.floor((SEARCH_HOLD_S * 0.5) / STEP));
    view.input('a', false);
    expect(view.hud().data).toMatchObject({ held: 0, holding: false });
    expect(game.judge(board.solution, view.record())).toBe(false);
    view.input('a', true);
    play(view, () => {});
    expect(view.over()).toBe(true);
    expect(game.judge(board.solution, view.record())).toBe(true);
    expect(game.title!(true, null, null)).toBe('Searched');
  });
});

describe('locks, containers and the new stations at their props', () => {
  const dir = fileURLToPath(new URL('../../../../packages/content/data/scenes/', import.meta.url));
  const props = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.nav.json'))
    .flatMap((f) => (JSON.parse(readFileSync(dir + f, 'utf8')) as SceneFile).props);
  const at = (id: string) => thingOfProp(props.find((p) => p.id === id)!);

  it('every placed locked door picks, a locked chest picks, a safe is cracked', () => {
    const doors = props.filter((p) => p.kind === 'lockedDoor');
    expect(doors.length).toBeGreaterThan(0);
    for (const d of doors)
      expect(thingOfProp(d), d.id).toMatchObject({ game: { id: 'pickLock', view: 'lockpick' } });
    expect(at('wb.blanket_chest')).toMatchObject({ label: 'Pick the lock', game: { id: 'pickContainer' } });
    expect(at('bl.footlocker_0')?.game?.id).toBe('pickContainer');
    expect(at('mh.tin_cabinet_b')?.game?.id).toBe('pickContainer');
    expect(at('mh.safe')?.game?.id).toBe('crackSafe');
  });

  it('an open container is searched; a class by id comes first', () => {
    expect(classesOfProp({ id: 'ov.hay_bale_1', kind: 'dressing' })).toEqual(['containerOpen']);
    expect(thingOfProp({ id: 'ov.hay_bale_1', kind: 'dressing' })).toMatchObject({
      label: 'Search',
      game: { id: 'searchContainer', view: 'search' },
    });
    expect(at('ov.hay_bale')?.game?.id).toBe('haggle');
  });

  it('the six stations and the jail games stand at their props', () => {
    const want: Record<string, string> = {
      'tb.tavern_table_b_0': 'armWrestle',
      'ov.hay_bale': 'haggle',
      'ch.votive_rack': 'altarOffering',
      'bf.forge': 'temper',
      'tk.shaping_table': 'butcher',
      'bw.kiln_0': 'fireKiln',
      'cj.barbell': 'jailGym',
      'cj.sparring_post': 'jailYard',
      'cj.scrub_pail': 'jailScrub',
    };
    for (const [prop, id] of Object.entries(want)) expect(at(prop)?.game?.id, prop).toBe(id);
  });
});
