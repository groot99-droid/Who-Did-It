// R13.4b (docs/round13/walk-match.md): the walk's connection to a `PartyRoom`. It sends the same create and join
// options as the 2.5D client (`apps/client/src/net/NetworkService.ts`), so the server cannot tell the two apart.
import { Callbacks, Client, CloseCode, type Room } from '@colyseus/sdk';
import { JOIN_ERROR_MESSAGE } from '@wdi/shared';
import { ROOM_NAME, type C2SPayloads, type C2SType, type RoleRevealPayload } from '@wdi/shared/protocol';
import { BUILD_VERSION } from '@wdi/shared/version';
import type { Roster } from './route';

/** The server the walk plays on: `VITE_SERVER_URL` (`.env.production` for the Pages build), else a local server. */
export const SERVER_URL: string = (import.meta.env.VITE_SERVER_URL || 'http://localhost:2567').replace(
  /\/$/,
  '',
);

const DEVICE_KEY = 'wdi:deviceId'; // the 2.5D client's key, so one browser is one device for room bans

function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (id === null || id.length < 8) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

interface PlayerState {
  id: string;
  name: string;
  connected: boolean;
}

interface LobbyCallbacks {
  onAdd(prop: 'players', fn: (p: PlayerState, key: string) => void): () => void;
  onRemove(prop: 'players', fn: (p: PlayerState, key: string) => void): () => void;
  onChange(instance: object, fn: () => void): () => void;
  listen(prop: 'leaderId', fn: (v: string) => void): () => void;
  listen(prop: 'settings', fn: (v: { npcSeats: number }) => void): () => void;
}

export interface ConnectionEvents {
  roster: (r: Roster) => void;
  role: (card: RoleRevealPayload) => void;
  phase: (p: { phase: number; endsTick: number }) => void;
  left: (consented: boolean) => void;
}

export class JoinFailed extends Error {
  constructor() {
    super(JOIN_ERROR_MESSAGE);
    this.name = 'JoinFailed';
  }
}

export class Connection {
  room: Room | null = null;
  private readonly client: Client;
  private readonly players = new Map<string, PlayerState>();
  private leaderId = '';
  private npcSeats = 0;
  private readonly handlers = new Set<{ type: string; fn: (p: unknown) => void; off: () => void }>();
  private readonly listeners: { [K in keyof ConnectionEvents]: Set<ConnectionEvents[K]> } = {
    roster: new Set(),
    role: new Set(),
    phase: new Set(),
    left: new Set(),
  };

  constructor(url = SERVER_URL) {
    this.client = new Client(url);
  }

  on<K extends keyof ConnectionEvents>(type: K, fn: ConnectionEvents[K]): () => void {
    this.listeners[type].add(fn);
    return () => this.listeners[type].delete(fn);
  }

  create(name: string): Promise<string> {
    const options = { name, build: BUILD_VERSION, deviceId: deviceId(), visibility: 'open' as const };
    return this.enter(() => this.client.create(ROOM_NAME, options));
  }

  join(code: string, name: string): Promise<string> {
    const options = { name, build: BUILD_VERSION, deviceId: deviceId() };
    return this.enter(() => this.client.joinById(code.toUpperCase(), options));
  }

  /** A server message of the room, for the match panels: heard from the room joined now or later. */
  message<T>(type: string, fn: (payload: T) => void): () => void {
    const entry = { type, fn: fn as (p: unknown) => void, off: () => {} };
    this.handlers.add(entry);
    if (this.room) entry.off = this.room.onMessage(type, entry.fn);
    return () => {
      entry.off();
      this.handlers.delete(entry);
    };
  }

  send<K extends C2SType>(type: K, payload: C2SPayloads[K]): void {
    this.room?.send(type, payload);
  }

  async leave(): Promise<void> {
    const room = this.room;
    this.room = null;
    await room?.leave(true);
  }

  private emit<K extends keyof ConnectionEvents>(type: K, ...args: Parameters<ConnectionEvents[K]>): void {
    for (const fn of this.listeners[type]) (fn as (...a: Parameters<ConnectionEvents[K]>) => void)(...args);
  }

  private async enter(connect: () => Promise<Room>): Promise<string> {
    let room: Room;
    try {
      room = await connect();
    } catch {
      throw new JoinFailed();
    }
    this.room = room;
    this.players.clear();
    room.onMessage('roleReveal', (card: RoleRevealPayload) => this.emit('role', card));
    room.onMessage('phaseChange', (p: { phase: number; endsTick: number }) => this.emit('phase', p));
    for (const h of this.handlers) h.off = room.onMessage(h.type, h.fn);
    room.onMessage('*', () => {}); // the messages no panel reads; unhandled ones must not warn
    room.onLeave((code) => {
      if (this.room === room) this.room = null;
      this.emit('left', code === CloseCode.CONSENTED);
    });
    const cb = Callbacks.get(room) as unknown as LobbyCallbacks;
    const roster = () => this.emitRoster(room);
    cb.onAdd('players', (p, key) => {
      this.players.set(key, p);
      cb.onChange(p, roster);
      roster();
    });
    cb.onRemove('players', (_p, key) => {
      this.players.delete(key);
      roster();
    });
    cb.listen('leaderId', (v) => {
      this.leaderId = v;
      roster();
    });
    cb.listen('settings', (v) => {
      const read = () => {
        this.npcSeats = v.npcSeats;
        roster();
      };
      cb.onChange(v, read);
      read();
    });
    return room.roomId;
  }

  private emitRoster(room: Room): void {
    this.emit('roster', {
      code: room.roomId,
      selfId: room.sessionId,
      leaderId: this.leaderId,
      seats: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      npcSeats: this.npcSeats,
    });
  }
}
