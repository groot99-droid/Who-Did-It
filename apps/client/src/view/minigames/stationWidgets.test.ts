// The contract every station kind's widget keeps (GDD 3.35, A620; docs/minigames/README.md). SHARED FILE: a kind's
// builder does not edit it. It reads the kinds through the registry and the tables, so it holds whatever a builder
// makes of a board.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import interactions from '@wdi/content/data/interactions.json';
import minigames from '@wdi/content/data/minigames.json';
import {
  STATION_KINDS,
  STATION_MODE,
  checkMinigame,
  generateMinigame,
  isServedKind,
  mulberry32,
  solveStation,
  type MinigameBases,
} from '@wdi/shared/rules';
import type { MinigameKind } from '@wdi/shared/protocol';
import { MINIGAME_COPY } from '../../ui/copy/minigames';
import { STATION_COPY } from '../../ui/copy/stations';
import { devBoard } from '../../ui/M5bLayer';
import { bandRng, drawsOf } from './board';
import { endLine } from './endLine';
import { MINIGAMES } from './registry';
import { DEFAULT_SKINS, skinOf } from './skin';
import { gameOfProp, stationOfProp, stationRows, stationSpots, stemOf } from './stations';

const bases: MinigameBases = balance.minigames;
const copy = MINIGAME_COPY as Record<string, string>;

describe('station widgets: every kind is wired once', () => {
  it.each(STATION_KINDS)('%s has a widget, a skin, a hint, a control and its numbers', (kind) => {
    expect(typeof MINIGAMES[kind]).toBe('function');
    expect(DEFAULT_SKINS[kind].pieces.length).toBeGreaterThan(0);
    expect(copy[`minigame.${kind}.hint`]).toBeTruthy();
    expect(copy[`minigame.${kind}.act`]).toBeTruthy();
    expect(balance.minigames[kind]).toBeTruthy();
    // A station kind draws its board from the server's `public`, never from the band rng.
    expect(drawsOf(kind, {})).toEqual([0]);
    expect(bandRng(kind, {})()).toBe(0);
  });

  it.each(STATION_KINDS.filter((k) => isServedKind(k)))('%s has its two last words', (kind) => {
    expect(copy[`minigame.${kind}.won`]).toBeTruthy();
    expect(copy[`minigame.${kind}.lost`]).toBeTruthy();
  });

  it('the dev hook deals a board of every kind that its own rule solves', () => {
    for (const kind of STATION_KINDS) {
      const board = devBoard(kind);
      expect(board.puzzle.kind).toBe(kind);
      expect(board.taskId).toBe(`dev.${kind}`);
      expect(board.title).toBeTruthy();
      expect(checkMinigame(board.puzzle, solveStation(kind, board.puzzle.solution))).toBe(true);
      // A wager and the well have no Done control.
      if (STATION_MODE[kind] !== 'skill') expect(board.assistS).toBe(0);
    }
  });

  it('deals from the same numbers the server reads', () => {
    for (const kind of STATION_KINDS)
      expect(generateMinigame(kind, 1, mulberry32(2), bases)).toEqual(
        generateMinigame(kind, 1, mulberry32(2), balance.minigames),
      );
  });
});

describe('station rows and their props', () => {
  const rows = stationRows();

  it('every station kind has a row, and every row a name and a skin of its own kind', () => {
    for (const kind of STATION_KINDS)
      expect(
        rows.some((r) => r.kind === kind),
        kind,
      ).toBe(true);
    for (const r of rows) {
      expect(r.name.length).toBeGreaterThan(0);
      expect(Object.hasOwn(MINIGAMES, r.kind), r.id).toBe(true);
    }
    expect(new Set(rows.map((r) => r.skin.station)).size).toBe(rows.length);
  });

  it('every row is opened by one live interaction', () => {
    const live = Object.values(interactions.interactions).filter((i) => i.status === 'live');
    for (const r of Object.values(minigames.stations))
      expect(
        live.filter((i) => i.modes.some((m) => (m as { minigame?: string }).minigame === r.id)).length,
        r.id,
      ).toBe(1);
  });

  it('finds the game a prop plays, by stem or by kind, and the skin with it', () => {
    expect(stemOf('tb.tavern_table_2')).toBe('tavern_table');
    expect(gameOfProp({ id: 'tb.tavern_table_2', kind: 'dressing' })?.station?.id).toBe('tavernDice');
    expect(gameOfProp({ id: 'tb.tavern_table_b_0', kind: 'dressing' })?.station?.id).toBe('armWrestle');
    expect(gameOfProp({ id: 'tk.card_table', kind: 'dressing' })?.station?.id).toBe('tavernCards');
    expect(gameOfProp({ id: 'ov.water_bucket', kind: 'dressing' })?.station?.id).toBe('wellLuck');
    expect(gameOfProp({ id: 'ba.water_bucket', kind: 'dressing' })).toBeUndefined();
    expect(gameOfProp({ id: 'ch.rope', kind: 'decor' })?.station?.id).toBe('ringBell');
    expect(gameOfProp({ id: 'tb.dartboard', kind: 'dartboard' })?.station?.id).toBe('tavernDarts');
    expect(gameOfProp({ id: 'co.brick_oven', kind: 'brickOven' })?.station?.id).toBe('rakeCoals');
    expect(gameOfProp({ id: 'bk.oven', kind: 'oven' })?.station?.id).toBe('peelLoaves');
    expect(gameOfProp({ id: 'mh.safe', kind: 'decor' })?.station?.id).toBe('crackSafe');
    // A locked chest is the lock-pick's, a locked door too: a game with no station row.
    const chest = gameOfProp({ id: 'wb.blanket_chest', kind: 'dressing' });
    expect(chest?.it.label).toBe('Pick the lock');
    expect(chest?.station).toBeUndefined();
    expect(gameOfProp({ id: 'mu.study_door', kind: 'lockedDoor' })?.it.label).toBe('Pick the lock');
    expect(gameOfProp({ id: 'ov.fern_1', kind: 'dressing' })).toBeUndefined();
    expect(stationOfProp('tk.card_table')?.name).toBe('Tavern cards');
    expect(skinOf('tk.card_table', 'cards')).toEqual(minigames.stations.tavernCards.skin);
    expect(skinOf('tk.card_table', 'dice')).toBe(DEFAULT_SKINS.dice);
  });

  it('remembers the props a scene showed it, kind and all', () => {
    const spots = stationSpots(
      [
        { id: 'tb.dartboard', kind: 'dartboard', x: 6, y: 0 },
        { id: 'tb.rug', kind: 'dressing', x: 3, y: 3 },
      ],
      64,
    );
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ propId: 'tb.dartboard', x: 416, y: 32, label: 'Throw darts' });
    expect(stationOfProp('tb.dartboard')?.id).toBe('tavernDarts');
  });
});

describe('the last word of a station board', () => {
  it('says the line, the Scrip and the pockets, and nothing for a step', () => {
    expect(endLine({ done: false, won: false })).toBe('');
    expect(endLine({ done: true, won: false, line: 'well.loitering' })).toBe('You dawdled at the well.');
    expect(endLine({ done: true, won: true, scrip: 4 })).toBe('4 Scrip in your purse.');
    expect(endLine({ done: true, won: true, items: [{ item: 'lockpicks', qty: 1 }] })).toMatch(
      /^You pocket /,
    );
    expect(endLine({ done: true, won: false, line: 'no.such.line' })).toBe('');
  });

  it('has a line for each of the five bands of the well', () => {
    for (const band of ['luck', 'coinBack', 'rareItem', 'nothing', 'loitering'])
      expect((STATION_COPY as Record<string, string>)[`well.${band}`]).toBeTruthy();
  });

  it('no line tells a role', () => {
    for (const line of [...Object.values(STATION_COPY), ...Object.values(MINIGAME_COPY)])
      expect(line).not.toMatch(/killer|cabal|accomplice|detective|your role|your card/i);
  });
});

// The kinds as the protocol names them: a kind added there without a widget fails here, not in a live match.
const ALL: MinigameKind[] = ['crates', 'pour', 'slide', 'stoke', 'tap', 'lockpick', ...STATION_KINDS];
describe('the registry', () => {
  it('holds a widget for every kind of the protocol', () => {
    expect(Object.keys(MINIGAMES).sort()).toEqual([...ALL].sort());
  });
});
