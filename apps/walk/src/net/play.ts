import { Phase, type RoleRevealPayload } from '@wdi/shared';
import { Lobby } from '../lobby/lobby';
import { lobbyView } from '../lobby/view';
import { createParty, JoinError, joinParty, savedName, saveName, serverUrl, type Match } from './client';
import { doorAction, Doors } from './doors';
import { Figures } from './figures';
import { sceneAreas, type SceneArea } from './sceneAreas';
import { NetSelf, type WalkHost, type Wish } from './self';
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
  private host: WalkHost | null = null;
  private areas: SceneArea[] = [];
  /** The walker as a seat, once a party is joined and the walk has lent its host. */
  self: NetSelf | null = null;
  /** The other seats, drawn under a group the walk adds to its scene. */
  readonly figures = new Figures();
  private doors: Doors | null = null;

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

  /** Whether the walk must stand still: a panel covers it, or the seat is crossing or in an unbuilt scene. */
  get busy(): boolean {
    return this.lobby.open || (this.self?.held ?? false);
  }

  /** The walk's index (the raw JSON), for the areas that draw each server scene. */
  useIndex(raw: unknown): void {
    this.areas = sceneAreas(raw);
  }

  /** What the walk lends the match: its area, its walker. Called once, after the walk is set up. */
  attach(host: WalkHost): void {
    this.host = host;
    this.wire();
  }

  private wire(): void {
    if (!this.match || !this.host || this.self) return;
    const host = this.host;
    this.doors = new Doors(this.match, (text) => host.say(text));
    this.self = new NetSelf(
      this.match,
      () => this.selfId,
      this.host,
      () => this.areas,
    );
  }

  /** Each frame, with the walk's wish: the seat's arrivals and drift, and `input.move`. */
  update(dt: number, wish: Wish): void {
    const now = performance.now();
    this.self?.update(dt, wish, this.phase, now);
    const s = this.self;
    const frame = s && s.placed && !s.held && s.scene ? s.frame(s.scene) : null;
    this.figures.update(
      this.match?.state,
      this.selfId,
      frame,
      now,
      (x, z) => this.host?.ground(x, z) ?? null,
    );
  }

  /**
   * A portal the walker reached: 'local' when the walk takes it itself (no match, or a seam within the seat's scene),
   * 'held' when the server decides (the door was asked, or it is no door of the game).
   */
  door(viewerId: string): 'local' | 'held' {
    if (!this.match || !this.host) return 'local';
    const area = this.areas.find((a) => a.id === this.host!.areaId());
    const action = doorAction(area, viewerId);
    if (action.kind === 'seam') return 'local';
    if (action.kind === 'server') this.doors?.ask(action.portalId);
    else this.host.say('That way is not open in the game.');
    return 'held';
  }

  /** What the e2e reads under `?debug`. */
  debug(): {
    code: string;
    phase: number;
    sceneId: string | null;
    seats: number;
    figures: ReturnType<Figures['debug']>;
  } {
    const players = (this.match?.state as { players?: { size: number } } | undefined)?.players;
    return {
      code: this.match?.code ?? '',
      phase: this.phase,
      sceneId: this.self?.scene ?? null,
      seats: players?.size ?? 0,
      figures: this.figures.debug(),
    };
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
      this.self = null;
      this.doors = null;
      this.figures.clear();
      this.wire();
      this.card = null;
      this.cardDone = false;
      m.on('roleReveal', (card) => {
        this.card = card;
        this.cardDone = false;
      });
      m.on('left', () => {
        if (this.match === m) {
          this.match = null;
          this.self = null;
          this.doors = null;
          this.figures.clear();
        }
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
