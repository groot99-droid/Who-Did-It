import rolesJson from '@wdi/content/data/roles.json';
import { Phase, TICK_RATE, Winner, type S2CPayloads } from '@wdi/shared';

/**
 * R13.4 (A629): the match's clock and its turns in the walk: the phase line at the top, the light by the hour, the
 * meeting's seats and the end. Pure, so the lobby panel and the tests read the same lines.
 */

const NAMES: Record<number, string> = {
  [Phase.grace]: 'Morning',
  [Phase.day]: 'Day',
  [Phase.dusk]: 'Dusk',
  [Phase.night]: 'Night',
  [Phase.dawn]: 'Dawn',
  [Phase.meetingDiscussion]: 'Meeting',
  [Phase.meetingVote]: 'Vote',
  [Phase.reveal]: 'The verdict',
  [Phase.immunity]: 'Day',
  [Phase.finalNight]: 'The last night',
  [Phase.gameOver]: 'The end',
  [Phase.tribunal]: 'The Tribunal',
};

/** The line at the top: the phase and the seconds left in it, or '' outside a match's play. */
export function clockLine(phase: number, endsTick: number, tick: number): string {
  const name = NAMES[phase];
  if (!name) return '';
  const left = Math.max(0, Math.ceil((endsTick - tick) / TICK_RATE));
  return endsTick > 0 && phase !== Phase.gameOver ? `${name} · ${left} s` : name;
}

/**
 * The walk's light by the hour outdoors, a share of the area's own exposure. These are the walk's looks, not rules:
 * the dark of a night is the server's (who can see whom), the walk only shows the hour.
 */
export function lightOf(phase: number): number {
  if (phase === Phase.night || phase === Phase.finalNight) return 0.45;
  if (phase === Phase.dusk) return 0.7;
  if (phase === Phase.dawn) return 0.8;
  return 1;
}

/** A role id's name (`roles.json`). */
export const roleName = (id: string): string =>
  (rolesJson.roles as Record<string, { name?: string } | undefined>)[id]?.name ?? id;

const REASONS: Record<string, string> = {
  body: 'A body was found.',
  bell: 'The bell was rung.',
  missing: 'Someone is missing.',
  final: 'The last meeting.',
};

/** The meeting's opening line. */
export const meetingLine = (m: S2CPayloads['meetingStart'], name: (id: string) => string): string =>
  `${REASONS[m.reason] ?? 'A meeting.'}${m.callerId ? ` ${name(m.callerId)} called it.` : ''}`;

export interface VoteSeat {
  id: string;
  name: string;
  voted: boolean;
  self: boolean;
}

/** The living seats a vote may name, in seat order. */
export function voteSeats(state: unknown, selfId: string): VoteSeat[] {
  const players = (
    state as {
      players?: {
        forEach(fn: (p: { name: string; alive: boolean; hasVoted: boolean }, id: string) => void): void;
      };
    }
  ).players;
  const out: VoteSeat[] = [];
  players?.forEach((p, id) => {
    if (p.alive) out.push({ id, name: p.name, voted: p.hasVoted, self: id === selfId });
  });
  return out;
}

/** The verdict's lines: who was ejected (and their role when told), then the count of each name. */
export function resultLines(r: S2CPayloads['voteResult'], name: (id: string) => string): string[] {
  const head = r.ejectedId
    ? `${name(r.ejectedId)} was sent away${r.role ? `: the ${roleName(r.role)}` : ''}.`
    : 'Nobody was sent away.';
  const counts = Object.entries(r.tally)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `${id === 'skip' ? 'Skip' : name(id)}: ${n}`);
  return [head, ...counts];
}

const WINNERS: Record<number, string> = {
  [Winner.village]: 'The village wins.',
  [Winner.cabal]: 'The killers win.',
  [Winner.drifter]: 'The Drifter wins.',
  [Winner.paintTown]: 'The town is painted red.',
};

/** The end's lines: who won, the summary, and every seat's role. */
export function endLines(
  g: S2CPayloads['gameOver'],
  name: (id: string) => string,
): { title: string; lines: string[] } {
  return {
    title: WINNERS[g.winner] ?? 'The match is over.',
    lines: [
      g.summary,
      ...Object.entries(g.roles).map(([id, role]) => `${name(id)}: the ${roleName(role)}`),
    ].filter(Boolean),
  };
}
