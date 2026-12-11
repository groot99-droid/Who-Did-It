import { describe, expect, it } from 'vitest';
import { generateStation, mulberry32, solveStation } from '@wdi/shared/rules';
import balance from '@wdi/content/data/balance.json';
import { IDLE, again, begin, end, judge, leave, payWords, type StationRow } from '../../src/stations/flow';
import { ROWS } from '../../src/stations/place';
import { stationGame } from '../../src/stations/games';

const darts = stationGame(ROWS.tavernDarts!);
const knead = stationGame(ROWS.kneadDough!);

describe('station flow', () => {
  it('goes idle, play, result and back', () => {
    const f = begin(darts, 9, 7);
    expect(f).toMatchObject({ phase: 'play', level: 5, seed: 7, won: null });
    const r = end(f, false);
    expect(r).toMatchObject({ phase: 'result', won: false });
    expect(end(IDLE, true)).toBe(IDLE);
    expect(leave()).toEqual(IDLE);
  });

  it('deals a lost skill board again, and a one-round or won board anew', () => {
    expect(again(end(begin(knead, 2, 7), false)).seed).toBe(7);
    expect(again(end(begin(knead, 2, 7), true)).seed).not.toBe(7);
    expect(again(end(begin(darts, 2, 7), false))).toMatchObject({ phase: 'play', won: null });
    expect(again(end(begin(darts, 2, 7), false)).seed).not.toBe(7);
  });

  it('judges only through the shared rules', () => {
    const b = generateStation('darts', 2, mulberry32(3), balance.minigames.darts as never);
    expect(judge('darts', b.solution, solveStation('darts', b.solution))).toBe(true);
    expect(judge('darts', b.solution, { log: [] })).toBe(false);
    expect(judge('dice', {}, null)).toBe(false);
  });

  it('says what the 2.5D game would give', () => {
    expect(payWords(ROWS.tavernDarts!)).toBe('In the 2.5D game a 1 Scrip stake pays 2 Scrip.');
    expect(payWords(ROWS.ringBell!)).toBe('In the 2.5D game a win gives 2 Scrip and 1 Faith.');
    expect(payWords(ROWS.peelLoaves!)).toBe('In the 2.5D game a win gives a wake loaf.');
    expect(payWords(ROWS.tavernDice as StationRow, { payoutWin: 2 })).toBe(
      'In the 2.5D game a win pays 2 times the stake.',
    );
  });
});
