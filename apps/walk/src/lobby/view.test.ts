import { describe, expect, it } from 'vitest';
import { Phase, type RoleRevealPayload } from '@wdi/shared';
import { lobbyView, roleLines } from './view';

const state = (
  leaderId: string,
  rows: Record<string, { name: string; ready?: boolean; connected?: boolean }>,
) => ({
  phase: Phase.lobby,
  leaderId,
  players: {
    forEach: (cb: (p: unknown, id: string) => void) => Object.entries(rows).forEach(([id, p]) => cb(p, id)),
  },
});

describe('the lobby panel (R13.4)', () => {
  it('lists the seats with the leader first and marks this one', () => {
    const v = lobbyView(
      state('b', { a: { name: 'Ann' }, b: { name: 'Bo', ready: true }, c: { name: 'Cy', connected: false } }),
      'a',
    );
    expect(v.seats.map((s) => s.name)).toEqual(['Bo', 'Ann', 'Cy']);
    expect(v.seats[0]).toMatchObject({ leader: true, ready: true, self: false });
    expect(v.seats[1]).toMatchObject({ self: true, leader: false });
    expect(v.seats[2]!.connected).toBe(false);
    expect(v.leader).toBe(false);
    expect(v.count).toBe('3 seats');
  });

  it('gives the leader the controls, and reads an empty room as a lobby', () => {
    expect(lobbyView(state('a', { a: { name: 'Ann' } }), 'a')).toMatchObject({
      leader: true,
      count: '1 seat',
    });
    expect(lobbyView(undefined, 'a')).toMatchObject({ phase: Phase.lobby, seats: [], leader: false });
  });

  it("titles the role card with the role's name and lists the Cabal's teammates", () => {
    const card = {
      roleId: 'killer',
      goal: 'Win with the Cabal.',
      cardText: 'Strike at night.',
      teammates: [{ id: 'x', name: 'Bo' }],
    } as unknown as RoleRevealPayload;
    expect(roleLines(card)).toEqual({
      title: 'You are the Killer',
      lines: ['Win with the Cabal.', 'Strike at night.', 'With you: Bo'],
    });
  });
});
