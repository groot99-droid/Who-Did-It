import { describe, expect, it } from 'vitest';
import { Phase, TICK_RATE, Winner } from '@wdi/shared';
import { clockLine, endLines, lightOf, meetingLine, resultLines, roleName, voteSeats } from './phases';

const names: Record<string, string> = { a: 'Ann', b: 'Bo', c: 'Cy' };
const name = (id: string) => names[id] ?? 'Someone';

describe("the match's clock and turns in the walk (R13.4)", () => {
  it('names the phase and counts down to its end', () => {
    expect(clockLine(Phase.day, 100 + 30 * TICK_RATE, 100)).toBe('Day · 30 s');
    expect(clockLine(Phase.night, 10, 50)).toBe('Night · 0 s');
    expect(clockLine(Phase.lobby, 0, 0)).toBe('');
    expect(clockLine(Phase.gameOver, 99, 0)).toBe('The end');
  });

  it('dims the night and leaves the day', () => {
    expect(lightOf(Phase.day)).toBe(1);
    expect(lightOf(Phase.night)).toBeLessThan(lightOf(Phase.dusk));
    expect(lightOf(Phase.finalNight)).toBe(lightOf(Phase.night));
  });

  it('opens a meeting with its reason and caller', () => {
    expect(meetingLine({ reason: 'bell', callerId: 'a', missing: [] }, name)).toBe(
      'The bell was rung. Ann called it.',
    );
  });

  it('lists the living seats to vote for', () => {
    const players = new Map([
      ['a', { name: 'Ann', alive: true, hasVoted: false }],
      ['b', { name: 'Bo', alive: false, hasVoted: false }],
      ['c', { name: 'Cy', alive: true, hasVoted: true }],
    ]);
    expect(voteSeats({ players }, 'a')).toEqual([
      { id: 'a', name: 'Ann', voted: false, self: true },
      { id: 'c', name: 'Cy', voted: true, self: false },
    ]);
  });

  it('reads the verdict without naming voters', () => {
    expect(resultLines({ tally: { skip: 1, b: 3 }, ejectedId: 'b' }, name)).toEqual([
      'Bo was sent away.',
      'Bo: 3',
      'Skip: 1',
    ]);
    expect(resultLines({ tally: { skip: 2 } }, name)[0]).toBe('Nobody was sent away.');
  });

  it("ends with the winner and every seat's role", () => {
    const end = endLines({ winner: Winner.village, roles: { a: 'detective' }, summary: 'Caught.' }, name);
    expect(end.title).toBe('The village wins.');
    expect(end.lines).toEqual(['Caught.', `Ann: the ${roleName('detective')}`]);
  });
});
