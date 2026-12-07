import rolesJson from '@wdi/content/data/roles.json';
import { Phase, type RoleRevealPayload } from '@wdi/shared';

/**
 * R13.4 (A629): what the lobby panel and the role card show, read from the room's state and the role card's payload.
 * Pure, so it is tested without a server.
 */

export interface SeatRow {
  id: string;
  name: string;
  leader: boolean;
  ready: boolean;
  connected: boolean;
  self: boolean;
}

export interface LobbyView {
  phase: number;
  seats: SeatRow[];
  leader: boolean;
  /** The seat count shown on the panel. */
  count: string;
}

interface PlayerLike {
  name?: string;
  ready?: boolean;
  connected?: boolean;
}
interface StateLike {
  phase?: number;
  leaderId?: string;
  players?: { forEach(cb: (p: PlayerLike, id: string) => void): void };
}

/** The lobby's rows, the leader first, from the room state; `selfId` is this client's seat. */
export function lobbyView(state: unknown, selfId: string): LobbyView {
  const s = (state ?? {}) as StateLike;
  const seats: SeatRow[] = [];
  s.players?.forEach((p, id) =>
    seats.push({
      id,
      name: p.name ?? '',
      leader: id === s.leaderId,
      ready: p.ready === true,
      connected: p.connected !== false,
      self: id === selfId,
    }),
  );
  seats.sort((a, b) => Number(b.leader) - Number(a.leader));
  return {
    phase: s.phase ?? Phase.lobby,
    seats,
    leader: s.leaderId === selfId,
    count: `${seats.length} ${seats.length === 1 ? 'seat' : 'seats'}`,
  };
}

/** The role card's lines: the role's name, its goal, the card's text, and the Cabal's teammates when any. */
export function roleLines(card: RoleRevealPayload): { title: string; lines: string[] } {
  const name =
    (rolesJson.roles as Record<string, { name?: string } | undefined>)[card.roleId]?.name ?? card.roleId;
  const lines = [card.goal, card.cardText].filter((l): l is string => typeof l === 'string' && l.length > 0);
  if (card.teammates.length > 0) lines.push(`With you: ${card.teammates.map((t) => t.name).join(', ')}`);
  return { title: `You are the ${name}`, lines };
}
