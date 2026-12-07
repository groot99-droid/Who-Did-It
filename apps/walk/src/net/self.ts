import { Phase } from '@wdi/shared';
import { loadScene, TILE_M } from '../stations/place';
import { pxToWorld, wishToMove, yawFromServer, type Frame } from './coords';
import type { Match } from './client';
import { areaOfScene, type SceneArea } from './sceneAreas';

/**
 * R13.4 (A629): the walker as a seat of the match. The server is the authority on where a seat stands (no client
 * prediction, as in 2.5D): the walk sends its wish as `input.move`, walks on its own 3D collision at the server's
 * speeds, and is eased back to the seat's `presence` when the two part, or set down there when they part far. A
 * `sceneEnter` (the start, a door, a meeting) opens the area that draws the seat's scene and sets the walker there.
 */

/** The phases in which the server moves seats (`apps/server/src/sim/World.ts` `isWorldPhase`). */
const WORLD_PHASES: ReadonlySet<number> = new Set([
  Phase.grace,
  Phase.day,
  Phase.dusk,
  Phase.night,
  Phase.dawn,
  Phase.immunity,
  Phase.finalNight,
]);
export const isWorldPhase = (phase: number): boolean => WORLD_PHASES.has(phase);

/** What the walk lends the match: its open area, its world's metres to a tile, and the walker. */
export interface WalkHost {
  areaId(): string | null;
  /** Crosses to an area of the index; resolves once the walker stands in it. */
  openArea(areaId: string): Promise<void>;
  tileM(): number | null;
  position(): { x: number; z: number } | null;
  /** Sets the walker down at (x, z) on the ground there, facing `yaw` when given. */
  place(x: number, z: number, yaw: number | null): void;
  /** Moves the walker by (dx, dz) without a fade. */
  nudge(dx: number, dz: number): void;
  say(text: string): void;
  /** The floor under (x, z) near the walker's height, or null. */
  ground(x: number, z: number): number | null;
}

export interface Wish {
  x: number;
  z: number;
  run: boolean;
}

/**
 * `input.move` pacing: at once when the wish changes, at `everyMs` while it moves, and a heartbeat at `idleMs` while
 * still, under the server's 500 ms stale cut and its 25 a second limit (`RATE_LIMITS`).
 */
export class MoveSender {
  private seq = 0;
  private last = { dx: 0, dy: 0, sprint: false };
  private lastAt = -Infinity;

  constructor(
    private readonly everyMs = 50,
    private readonly idleMs = 400,
  ) {}

  next(
    nowMs: number,
    wish: Wish,
  ): { seq: number; dx: number; dy: number; sprint: boolean; sneak: boolean } | null {
    const { dx, dy } = wishToMove(wish);
    const moving = Math.hypot(dx, dy) > 1e-3;
    const changed =
      Math.abs(dx - this.last.dx) > 0.05 ||
      Math.abs(dy - this.last.dy) > 0.05 ||
      wish.run !== this.last.sprint;
    const due = nowMs - this.lastAt >= (moving ? this.everyMs : this.idleMs);
    if (!changed && !due) return null;
    if (changed && nowMs - this.lastAt < 1000 / 25) return null; // the rate the server keeps
    this.last = { dx, dy, sprint: wish.run };
    this.lastAt = nowMs;
    return { seq: ++this.seq, dx, dy, sprint: wish.run, sneak: false };
  }
}

/** How far the walker may stray from its seat, in tiles: eased back past `ease`, set down past `snap`. */
export const STRAY = { ease: 0.4, snap: 1.5, ratePerS: 6 } as const;

/** The correction toward the seat: none, an eased step of (dx, dz), or a snap to (x, z). */
export function reconcile(
  at: { x: number; z: number },
  seat: { x: number; z: number },
  tileM: number,
  dt: number,
): { kind: 'none' } | { kind: 'ease'; dx: number; dz: number } | { kind: 'snap'; x: number; z: number } {
  const dx = seat.x - at.x;
  const dz = seat.z - at.z;
  const off = Math.hypot(dx, dz) / tileM;
  if (off > STRAY.snap) return { kind: 'snap', x: seat.x, z: seat.z };
  if (off <= STRAY.ease) return { kind: 'none' };
  const k = Math.min(1, STRAY.ratePerS * dt);
  return { kind: 'ease', dx: dx * k, dz: dz * k };
}

interface Presence {
  x: number;
  y: number;
  yaw: number;
}

export class NetSelf {
  private sceneId: string | null = null;
  private arrival: { sceneId: string; facing: string } | null = null;
  private crossing = false;
  /** Whether the walker stands in the seat's scene (its area is open and it has been set down). */
  placed = false;
  /** A scene with no 3D area: the seat stands there, the walk cannot draw it. */
  unbuilt: string | null = null;
  private readonly sender = new MoveSender();
  /** Each server scene's size in tiles, read from its scene file on the first arrival there. */
  private readonly sizes = new Map<string, { w: number; h: number } | null>();

  constructor(
    private readonly match: Match,
    private readonly selfId: () => string,
    private readonly host: WalkHost,
    private readonly areas: () => readonly SceneArea[],
  ) {
    match.on('sceneEnter', (e) => {
      this.arrival = { sceneId: e.sceneId, facing: e.facing };
    });
  }

  get scene(): string | null {
    return this.sceneId;
  }

  /** Whether the walker must stand still: crossing, or in a scene the walk cannot draw. */
  get held(): boolean {
    return this.crossing || this.unbuilt !== null;
  }

  private presence(): Presence | null {
    const players = (
      this.match.state as { players?: { get(id: string): { presence?: Presence } | undefined } }
    )?.players;
    return players?.get(this.selfId())?.presence ?? null;
  }

  /** The frame of a server scene in the open world: its size in tiles and the world's metres to a tile. */
  frame(sceneId: string): Frame {
    const size = this.sizes.get(sceneId);
    return { w: size?.w ?? 64, h: size?.h ?? 48, tileM: this.host.tileM() ?? TILE_M };
  }

  /** Each frame, after the walk has its wish: arrivals, the drift back to the seat, and `input.move`. */
  update(dt: number, wish: Wish, phase: number, nowMs: number): void {
    const p = this.presence();
    if (this.arrival && p && !this.crossing) this.arrive(this.arrival, p);
    else if (this.placed && !this.held && p && this.sceneId) this.drift(p, dt);
    if (!isWorldPhase(phase)) return;
    const still = this.held ? { x: 0, z: 0, run: false } : wish;
    const msg = this.sender.next(nowMs, still);
    if (msg) this.match.send('input.move', msg);
  }

  private arrive(a: { sceneId: string; facing: string }, p: Presence): void {
    this.arrival = null;
    if (!this.sizes.has(a.sceneId)) {
      // The scene's frame first (its file is fetched on demand, as the stations do); then the arrival again.
      this.crossing = true;
      void loadScene(a.sceneId)
        .then((s) => this.sizes.set(a.sceneId, s?.size ?? null))
        .catch(() => this.sizes.set(a.sceneId, null))
        .finally(() => {
          this.crossing = false;
          this.arrival ??= a;
        });
      return;
    }
    this.sceneId = a.sceneId;
    const at = pxToWorld(p.x, p.y, this.frame(a.sceneId));
    const area = areaOfScene(this.areas(), a.sceneId, at.x, at.z);
    if (!area) {
      this.unbuilt = a.sceneId;
      this.host.say(`${a.sceneId.replace(/_/g, ' ')} is not built in 3D yet`);
      return;
    }
    this.unbuilt = null;
    const setDown = () => {
      const now = this.presence() ?? p;
      const there = pxToWorld(now.x, now.y, this.frame(a.sceneId));
      this.host.place(there.x, there.z, yawFromServer(now.yaw));
      this.placed = true;
    };
    if (area.id === this.host.areaId()) {
      setDown();
      return;
    }
    this.crossing = true;
    this.host
      .openArea(area.id)
      .then(setDown)
      .catch(() => this.host.say(`Could not open ${area.id}`))
      .finally(() => (this.crossing = false));
  }

  private drift(p: Presence, dt: number): void {
    const at = this.host.position();
    if (!at) return;
    const f = this.frame(this.sceneId!);
    const fix = reconcile(at, pxToWorld(p.x, p.y, f), f.tileM, dt);
    if (fix.kind === 'snap') this.host.place(fix.x, fix.z, null);
    else if (fix.kind === 'ease') this.host.nudge(fix.dx, fix.dz);
  }
}
