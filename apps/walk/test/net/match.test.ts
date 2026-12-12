import { TICK_RATE } from '@wdi/shared';
import { Phase, Winner } from '@wdi/shared/schema';
import { describe, expect, it } from 'vitest';
import {
  bannerWords,
  inMeeting,
  isVoting,
  roleName,
  voteTargets,
  voteWords,
  winnerWords,
} from '../../src/net/match';

describe('R13.4f: the match panels read', () => {
  it('names a role by its card', () => {
    expect(roleName('killer')).toBe('Killer');
    expect(roleName('no_such_role')).toBe('no such role');
  });

  it('words the banner: the phase, the day and the time left', () => {
    const tick = 1000;
    expect(bannerWords({ phase: Phase.day, round: 2, tick, phaseEndsTick: tick + 95 * TICK_RATE })).toBe(
      'Day 2 · 1:35',
    );
    expect(bannerWords({ phase: Phase.meetingVote, round: 2, tick, phaseEndsTick: tick - 5 })).toBe(
      'Vote · 0:00',
    );
    expect(bannerWords({ phase: Phase.roleReveal, round: 0, tick, phaseEndsTick: 0 })).toBe('Your card');
  });

  it('knows when a meeting is on and when its vote is open', () => {
    expect(inMeeting(Phase.meetingDiscussion)).toBe(true);
    expect(isVoting(Phase.meetingDiscussion)).toBe(false);
    expect(isVoting(Phase.meetingVote)).toBe(true);
    expect(inMeeting(Phase.day)).toBe(false);
  });

  it('offers a vote on the living seats only, by name', () => {
    const players = {
      forEach: (cb: (p: { id: string; name: string; alive: boolean }) => void) =>
        [
          { id: 'b', name: 'Bea', alive: true },
          { id: 'a', name: 'Ada', alive: true },
          { id: 'c', name: 'Cal', alive: false },
        ].forEach(cb),
    };
    expect(voteTargets({ players })).toEqual([
      { id: 'a', name: 'Ada' },
      { id: 'b', name: 'Bea' },
    ]);
  });

  it('words the vote and the end', () => {
    const names = new Map([['a', 'Ada']]);
    expect(voteWords({}, names)).toBe('Nobody was voted out.');
    expect(voteWords({ ejectedId: 'a', role: 'killer' }, names)).toBe(
      'Ada was voted out. They were the Killer.',
    );
    expect(winnerWords(Winner.village)).toBe('The village wins');
  });
});
