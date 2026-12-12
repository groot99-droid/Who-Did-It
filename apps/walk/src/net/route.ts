// R13.4b (docs/round13/walk-match.md): the walk's match routes and the lobby's pure helpers. `#/play` opens the lobby;
// `#/join/CODE` opens it on that party, as the 2.5D client's deep link did. Any other address is the walk as before.
import { MIN_PLAYERS_TO_START, NAME_MAX_LENGTH, NAME_MIN_LENGTH } from '@wdi/shared';

export type MatchRoute = { kind: 'none' } | { kind: 'play' } | { kind: 'join'; code: string };

/** Party codes are five letters or digits (`CodeRegistry`); the code is read upper-case. */
const CODE = /^[A-Za-z0-9]{5}$/;

export function parseRoute(hash: string): MatchRoute {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'play') return { kind: 'play' };
  const m = /^join\/([^/?]+)$/.exec(h);
  if (m && CODE.test(m[1]!)) return { kind: 'join', code: m[1]!.toUpperCase() };
  return { kind: 'none' };
}

/** The name as sent, trimmed, or null when it is too short or too long (the server's own limits). */
export function cleanName(name: string): string | null {
  const n = name.trim();
  return n.length >= NAME_MIN_LENGTH && n.length <= NAME_MAX_LENGTH ? n : null;
}

/** One roster row as the lobby draws it. */
export interface Seat {
  id: string;
  name: string;
  connected: boolean;
}

export interface Roster {
  code: string;
  selfId: string;
  leaderId: string;
  seats: Seat[];
  npcSeats: number;
}

/** Whether this player may press Start: the leader, with enough seats counting the NPC seats. */
export function canStart(r: Roster): boolean {
  return r.selfId === r.leaderId && r.seats.length + r.npcSeats >= MIN_PLAYERS_TO_START;
}

/** The lobby's status line. */
export function statusLine(r: Roster): string {
  const n = r.seats.length + r.npcSeats;
  if (n < MIN_PLAYERS_TO_START) return `Waiting for players: ${n} of ${MIN_PLAYERS_TO_START}`;
  return r.selfId === r.leaderId ? 'Ready to start' : 'Waiting for the host to start';
}
