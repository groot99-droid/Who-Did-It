// R13.4f (docs/round13/walk-match.md): the match around the walk, as pure reads of the room's public state and the
// private messages. Nothing here reads another seat's private view: the room's view holds none (ARCHITECTURE 5.4).
import rolesJson from '@wdi/content/data/roles.json';
import { TICK_RATE } from '@wdi/shared';
import { Phase, Winner } from '@wdi/shared/schema';

const ROLES = (rolesJson as { roles: Record<string, { name?: string }> }).roles;

/** A role id's card name, else the id in words. */
export const roleName = (id: string): string => ROLES[id]?.name ?? id.replace(/_/g, ' ');

const PHASE_WORDS: Record<number, string> = {
  [Phase.lobby]: 'Lobby',
  [Phase.roleReveal]: 'Your card',
  [Phase.grace]: 'Morning',
  [Phase.day]: 'Day',
  [Phase.dusk]: 'Dusk',
  [Phase.night]: 'Night',
  [Phase.dawn]: 'Dawn',
  [Phase.meetingDiscussion]: 'Meeting',
  [Phase.meetingVote]: 'Vote',
  [Phase.reveal]: 'The vote',
  [Phase.immunity]: 'Day',
  [Phase.finalNight]: 'Final Night',
  [Phase.gameOver]: 'Game over',
  [Phase.tribunal]: 'Tribunal',
};

export interface Clock {
  phase: number;
  phaseEndsTick: number;
  tick: number;
  round: number;
}

/** The banner's words: the phase, its day, and the time left as m:ss. */
export function bannerWords(c: Clock): string {
  const name = PHASE_WORDS[c.phase] ?? '';
  const day = c.round > 0 && (c.phase === Phase.day || c.phase === Phase.night) ? ` ${c.round}` : '';
  const left = Math.max(0, Math.ceil((c.phaseEndsTick - c.tick) / TICK_RATE));
  const time = c.phaseEndsTick > 0 ? ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '';
  return `${name}${day}${time}`;
}

export const isVoting = (phase: number): boolean => phase === Phase.meetingVote;
export const inMeeting = (phase: number): boolean =>
  phase === Phase.meetingDiscussion || phase === Phase.meetingVote || phase === Phase.reveal;

export interface VoteTarget {
  id: string;
  name: string;
}

interface Collection<T> {
  forEach(cb: (item: T, key: string) => void): void;
}

/** The seats a vote may name: the living ones, by name. */
export function voteTargets(state: unknown): VoteTarget[] {
  const out: VoteTarget[] = [];
  (
    state as { players?: Collection<{ id: string; name: string; alive: boolean }> } | undefined
  )?.players?.forEach((p) => {
    if (p.alive) out.push({ id: p.id, name: p.name });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const WINNER_WORDS: Record<number, string> = {
  [Winner.village]: 'The village wins',
  [Winner.cabal]: 'The Cabal wins',
  [Winner.drifter]: 'The Drifter wins',
  [Winner.paintTown]: 'The Killers painted the town red',
};

export const winnerWords = (w: number): string => WINNER_WORDS[w] ?? 'The match is over';

/** The vote result's line: who was voted out and as what, or that nobody was. */
export function voteWords(r: { ejectedId?: string; role?: string }, names: Map<string, string>): string {
  if (!r.ejectedId) return 'Nobody was voted out.';
  const who = names.get(r.ejectedId) ?? 'Someone';
  return r.role ? `${who} was voted out. They were the ${roleName(r.role)}.` : `${who} was voted out.`;
}
