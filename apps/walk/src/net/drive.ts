// R13.4c (docs/round13/walk-match.md): your seat in the walk. The server's position is the truth (A631 (3)): the
// keys go to it as `input.move` under the look's yaw, and the eye rides the position it sends back, drawn a little in
// the past so two samples can be blended. The walk's capsule only finds the ground under that position.
import type { Room } from '@colyseus/sdk';
import { TICK_RATE } from '@wdi/shared';
import { moveVector } from './frame';

/** How far in the past the eye is drawn: two server ticks, so a sample on each side is nearly always at hand. */
export const RENDER_DELAY_MS = (2 * 1000) / TICK_RATE;
/** Standing still, the input is repeated this often; moving, it is sent every tick (the 2.5D client's pace). */
export const IDLE_RESEND_MS = 500;

export interface Sample {
  t: number;
  x: number;
  y: number;
}

/** Keeps the recent server positions and blends them at a time in the past. */
export class Interp {
  private readonly samples: Sample[] = [];

  push(s: Sample): void {
    const last = this.samples[this.samples.length - 1];
    if (last && last.x === s.x && last.y === s.y) return; // standing still: the last sample holds
    // Moving again after standing: start the blend one tick back, at the still position, not at the old sample's time.
    const tick = 1000 / TICK_RATE;
    if (last && s.t - last.t > 2 * tick) this.samples.push({ t: s.t - tick, x: last.x, y: last.y });
    this.samples.push(s);
    while (this.samples.length > 8) this.samples.shift();
  }

  /** The position at `t`, clamped to the oldest and newest samples; null before the first. */
  at(t: number): { x: number; y: number } | null {
    const s = this.samples;
    if (s.length === 0) return null;
    if (t <= s[0]!.t) return { x: s[0]!.x, y: s[0]!.y };
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1]!;
      const b = s[i]!;
      if (t <= b.t) {
        const k = (t - a.t) / Math.max(b.t - a.t, 1e-6);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
    }
    const last = s[s.length - 1]!;
    return { x: last.x, y: last.y };
  }

  /** A jump (a portal, a respawn): forget the path so the eye does not slide across the map. */
  reset(): void {
    this.samples.length = 0;
  }
}

export interface MoveCmd {
  dx: number;
  dy: number;
  sprint: boolean;
  sneak: boolean;
}

/** Decides when a move is sent: every tick while moving, a change at once, standing still a slow repeat. */
export class MovePacer {
  private lastKey = '';
  private lastAt = -Infinity;
  private nextTickAt = -Infinity;

  /** The command to send at `now`, or null. */
  take(now: number, cmd: MoveCmd): MoveCmd | null {
    if (now < this.nextTickAt) return null;
    const moving = cmd.dx !== 0 || cmd.dy !== 0;
    const key = `${cmd.dx.toFixed(2)},${cmd.dy.toFixed(2)},${cmd.sprint},${cmd.sneak}`;
    if (!moving && key === this.lastKey && now - this.lastAt < IDLE_RESEND_MS) return null;
    this.lastKey = key;
    this.lastAt = now;
    this.nextTickAt = now + 1000 / TICK_RATE;
    return cmd;
  }
}

/** The keys of a frame as the walk reads them (`input.ts`). */
export interface Keys {
  forward: number;
  strafe: number;
  run: boolean;
}

interface PresenceLike {
  x: number;
  y: number;
  transitUntilTick: number;
}
interface StateLike {
  players?: {
    forEach(cb: (p: { id: string; presence?: PresenceLike; priv?: { seatId?: string } }) => void): void;
  };
}

export interface Pose {
  sceneId: string;
  x: number;
  y: number;
}

/** Your seat: reads its position from the room and sends the keys. */
export class MatchDriver {
  sceneId: string | null = null;
  private readonly interp = new Interp();
  private readonly pacer = new MovePacer();
  private seq = 0;
  /**
   * The position the seat held when `sceneEnter` came: the state's patch with the new spawn can come a tick after the
   * message, so until the position moves off this one it is the old scene's (or 0,0 before the first placement).
   */
  private stale: { x: number; y: number } | null = null;
  private readonly off: Array<() => void> = [];

  constructor(private readonly room: Room) {
    this.off.push(
      room.onMessage('sceneEnter', (m: { sceneId: string }) => {
        this.sceneId = m.sceneId;
        this.interp.reset();
        const p = this.own();
        this.stale = p ? { x: p.x, y: p.y } : null;
      }),
    );
  }

  /** This client's seat: its `Private.seatId` in a world match, else the session id (`apps/client` selfSeat.ts). */
  private own(): PresenceLike | null {
    let seat = '';
    let found: PresenceLike | null = null;
    const players = (this.room.state as StateLike | undefined)?.players;
    players?.forEach((p) => {
      if (seat === '' && p.priv?.seatId) seat = p.priv.seatId;
    });
    seat ||= this.room.sessionId;
    players?.forEach((p) => {
      if (p.id === seat && p.presence) found = p.presence;
    });
    return found;
  }

  /** Where your seat is drawn now (pixels of its scene), or null before the server has placed it. */
  pose(now: number): Pose | null {
    const p = this.own();
    if (p === null || this.sceneId === null) return null;
    if (this.stale !== null) {
      if (p.x === this.stale.x && p.y === this.stale.y) return null;
      this.stale = null;
    }
    this.interp.push({ t: now, x: p.x, y: p.y });
    const at = this.interp.at(now - RENDER_DELAY_MS);
    return at && { sceneId: this.sceneId, ...at };
  }

  /** Sends the frame's keys under the look's yaw, at the server's pace. */
  input(now: number, keys: Keys, yaw: number): void {
    const v =
      keys.forward !== 0 || keys.strafe !== 0 ? moveVector(keys.forward, keys.strafe, yaw) : { x: 0, y: 0 };
    const cmd = this.pacer.take(now, { dx: v.x, dy: v.y, sprint: keys.run, sneak: false });
    if (cmd) this.room.send('input.move', { seq: ++this.seq, ...cmd });
  }

  dispose(): void {
    for (const off of this.off) off();
  }
}
