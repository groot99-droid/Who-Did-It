import { Phase, type RoleRevealPayload } from '@wdi/shared';
import { Lobby } from '../lobby/lobby';
import { lobbyView } from '../lobby/view';
import { createParty, JoinError, joinParty, savedName, saveName, serverUrl, type Match } from './client';
import { selfSeatId } from './selfSeat';

/**
 * R13.4 (A629): a match in the walk, opened with `?play` (practice stays the default until R13.5). It holds the
 * connection and drives the lobby panel; later pieces (movement, figures, portals, phases) read `match` and `phase`.
 */
export class Play {
  match: Match | null = null;
  readonly lobby: Lobby;
  private card: RoleRevealPayload | null = null;
  private cardDone = false;
  private joining = false;
  private error = '';
  private readonly url: string;

  constructor(parent: HTMLElement, search: string, env: string | undefined) {
    this.url = serverUrl(search, env);
    this.lobby = new Lobby(parent, {
      create: (name) => void this.enter(name, () => createParty(this.url, name.trim())),
      join: (code, name) => void this.enter(name, () => joinParty(this.url, code, name.trim())),
      addNpc: () => this.match?.send('lobby.addNpc', {}),
      removeNpc: () => this.match?.send('lobby.removeNpc', {}),
      start: () => this.match?.send('lobby.start', {}),
      ready: () => {
        this.cardDone = true;
        this.match?.send('lobby.ready', { ready: true });
      },
    });
    this.lobby.showJoin(savedName());
  }

  /** The room's phase (`Phase`), or lobby before a party is joined. */
  get phase(): number {
    return (this.match?.state as { phase?: number } | undefined)?.phase ?? Phase.lobby;
  }

  /** This client's seat. */
  get selfId(): string {
    return this.match ? selfSeatId({ sessionId: this.match.sessionId, state: this.match.state }) : '';
  }

  /** Whether a panel covers the view: the walk stands still under it. */
  get busy(): boolean {
    return this.lobby.open;
  }

  private async enter(name: string, connect: () => Promise<Match>): Promise<void> {
    if (this.joining) return;
    this.joining = true;
    this.error = '';
    saveName(name.trim());
    this.lobby.showJoin(name, '', true);
    try {
      const m = await connect();
      this.match = m;
      this.card = null;
      this.cardDone = false;
      m.on('roleReveal', (card) => {
        this.card = card;
        this.cardDone = false;
      });
      m.on('left', () => {
        if (this.match === m) this.match = null;
        this.error = 'The party has closed.';
      });
    } catch (e) {
      this.error = e instanceof JoinError ? e.message : 'The server could not be reached.';
    } finally {
      this.joining = false;
    }
  }

  /** Called each frame: shows the panel the room's phase asks for. */
  frame(): void {
    const m = this.match;
    if (!m) {
      if (!this.joining) this.lobby.showJoin(savedName(), this.error);
      return;
    }
    const phase = this.phase;
    if (phase === Phase.lobby) {
      this.card = null;
      this.cardDone = false;
      this.lobby.showRoom(m.code, lobbyView(m.state, this.selfId));
    } else if (phase === Phase.roleReveal) {
      if (this.card && !this.cardDone) this.lobby.showCard(this.card);
      else this.lobby.showNote('Waiting', 'The day begins when every seat is ready.');
    } else {
      this.lobby.hide();
    }
  }
}
