import { MIN_PLAYERS_TO_START } from '@wdi/shared';
import { describe, expect, it } from 'vitest';
import { canStart, cleanName, parseRoute, statusLine, type Roster } from '../../src/net/route';

describe('R13.4b: the match routes', () => {
  it.each([
    ['', { kind: 'none' }],
    ['#', { kind: 'none' }],
    ['#/play', { kind: 'play' }],
    ['#play', { kind: 'play' }],
    ['#/join/abc12', { kind: 'join', code: 'ABC12' }],
    ['#/join/ABCDEF', { kind: 'none' }],
    ['#/join/', { kind: 'none' }],
    ['#/somewhere', { kind: 'none' }],
  ])('reads %j', (hash, want) => {
    expect(parseRoute(hash)).toEqual(want);
  });
});

describe('R13.4b: the lobby helpers', () => {
  it('keeps a name within the server limits', () => {
    expect(cleanName('  Ada ')).toBe('Ada');
    expect(cleanName('A')).toBeNull();
    expect(cleanName('x'.repeat(17))).toBeNull();
  });

  const roster = (over: Partial<Roster>): Roster => ({
    code: 'ABCDE',
    selfId: 'a',
    leaderId: 'a',
    seats: [{ id: 'a', name: 'Ada', connected: true }],
    npcSeats: 0,
    ...over,
  });

  it('lets only the host start, and only with enough seats', () => {
    const short = roster({ npcSeats: MIN_PLAYERS_TO_START - 2 });
    expect(canStart(short)).toBe(false);
    expect(statusLine(short)).toBe(
      `Waiting for players: ${MIN_PLAYERS_TO_START - 1} of ${MIN_PLAYERS_TO_START}`,
    );
    const full = roster({ npcSeats: MIN_PLAYERS_TO_START - 1 });
    expect(canStart(full)).toBe(true);
    expect(statusLine(full)).toBe('Ready to start');
    const guest = roster({ npcSeats: MIN_PLAYERS_TO_START - 1, selfId: 'b' });
    expect(canStart(guest)).toBe(false);
    expect(statusLine(guest)).toBe('Waiting for the host to start');
  });
});
