import { Client, CloseCode, type Room } from '@colyseus/sdk';
import {
  BUILD_VERSION,
  ROOM_NAME,
  S2C,
  type C2SPayloads,
  type CreateOptions,
  type JoinOptions,
  type PartyVisibility,
  type S2CPayloads,
} from '@wdi/shared';

/**
 * R13.4 (A629): the walk's connection to a `PartyRoom` (the frozen 2.5D client's `NetworkService`, written again for
 * the walk, not imported). A party is private: its five-letter code is the room id, created with `create` and joined
 * with `joinById` (ARCHITECTURE 5.3). Every join failure reads the same on the wire (`JOIN_ERROR_MESSAGE`).
 */

export type C2SType = keyof C2SPayloads;
export type S2CType = keyof S2CPayloads;
type Listener<K extends S2CType> = (payload: S2CPayloads[K]) => void;

/** The server address: `?server=`, else the build's `VITE_SERVER_URL`, else the local dev server. */
export function serverUrl(search: string, env: string | undefined): string {
  const asked = new URLSearchParams(search).get('server');
  return (asked || env || 'http://localhost:2567').replace(/\/+$/, '');
}

/** localStorage, which can throw (a private window, blocked site data): reads fall back, writes are skipped. */
const store = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* not kept */
    }
  },
};

/** A stable random id for this browser (the server's room bans read it; not a secret). Shared with the 2.5D key. */
export function deviceId(): string {
  let id = store.get('wdi:deviceId');
  if (id === null || id.length < 8) {
    id = crypto.randomUUID();
    store.set('wdi:deviceId', id);
  }
  return id;
}

export const savedName = (): string => store.get('wdi:walk:name') ?? '';
export const saveName = (name: string): void => store.set('wdi:walk:name', name);

/** One match: the live room, a typed `send` and the server's messages by type. */
export class Match {
  private readonly listeners = new Map<string, Set<(p: unknown) => void>>();
  private left = false;

  constructor(readonly room: Room) {
    for (const type of Object.values(S2C)) {
      room.onMessage(type, (payload: unknown) => this.emit(type, payload));
    }
    room.onLeave((code: number) => {
      this.left = true;
      this.emit('left', { consented: code === CloseCode.CONSENTED });
    });
  }

  get code(): string {
    return this.room.roomId;
  }

  get sessionId(): string {
    return this.room.sessionId;
  }

  get state(): unknown {
    return this.room.state;
  }

  get open(): boolean {
    return !this.left;
  }

  send<K extends C2SType>(type: K, payload: C2SPayloads[K]): void {
    if (!this.left) this.room.send(type, payload);
  }

  on<K extends S2CType>(type: K, fn: Listener<K>): () => void;
  on(type: 'left', fn: (p: { consented: boolean }) => void): () => void;
  on(type: string, fn: (p: never) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn as (p: unknown) => void);
    return () => set.delete(fn as (p: unknown) => void);
  }

  private emit(type: string, payload: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
  }

  async leave(): Promise<void> {
    if (!this.left) await this.room.leave(true);
  }
}

/** Thrown by `createParty` and `joinParty` for every cause; the lobby shows one line. */
export class JoinError extends Error {
  constructor() {
    super('That party could not be joined.');
    this.name = 'JoinError';
  }
}

async function enter(connect: () => Promise<Room>): Promise<Match> {
  try {
    return new Match(await connect());
  } catch {
    throw new JoinError();
  }
}

export function createParty(
  url: string,
  name: string,
  visibility: PartyVisibility = 'private',
): Promise<Match> {
  const options: CreateOptions = { name, build: BUILD_VERSION, deviceId: deviceId(), visibility };
  return enter(() => new Client(url).create(ROOM_NAME, options));
}

export function joinParty(url: string, code: string, name: string): Promise<Match> {
  const options: JoinOptions = { name, build: BUILD_VERSION, deviceId: deviceId() };
  return enter(() => new Client(url).joinById(code.trim().toUpperCase(), options));
}
