import {
  CapsuleGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  type Material,
  type Object3D,
} from 'three';
import looksJson from '@wdi/content/data/looks.json';
import paletteJson from '@wdi/content/data/palette.json';
import traitsJson from '@wdi/content/data/traits.json';
import { pxToWorld, yawFromServer, type Frame } from './coords';

/**
 * R13.4 (A629): the other seats in the walk. The server sends the figures of the client's own scene only, already
 * filtered by sight (`SceneState.avatars`, keyed by an opaque handle that re-rolls on every entry), so the walk draws
 * exactly what it is sent: one figure per handle, drawn as the roster row of `lookOf` at the avatar's own height, and
 * played back `DELAY_MS` behind the server like the 2.5D client. There are no character models in the walk yet: a
 * figure is a body and a head in its look's base and second colours (`looks.json`, `palette.json`).
 */

/** How far behind the server a figure is played back, and the jump (in server px) that is set down, not slid. */
export const DELAY_MS = 150;
export const SNAP_PX = 96;
/** `Avatar.statusBits` read here (append-only, `apps/client/src/view/animIds.ts` `StatusBit`). */
export const BIT = { ghost: 4 } as const;
/** The standing figure in metres, before its height trait. */
const BODY_M = { radius: 0.28, length: 0.9, head: 0.2 };

export interface Sample {
  t: number;
  x: number;
  y: number;
  yaw: number;
}

/** One handle's positions as received, and where it stands at a moment between them. */
export class Track {
  private readonly samples: Sample[] = [];

  push(s: Sample): void {
    const last = this.samples.at(-1);
    if (last && last.x === s.x && last.y === s.y && last.yaw === s.yaw) return;
    if (last && Math.hypot(s.x - last.x, s.y - last.y) > SNAP_PX) this.samples.length = 0;
    this.samples.push(s);
    while (this.samples.length > 2 && this.samples[1]!.t <= s.t - 1000) this.samples.shift();
  }

  /** The position at `t`: between the two samples around it, else the nearest one. */
  at(t: number): Sample | null {
    const s = this.samples;
    if (s.length === 0) return null;
    if (t <= s[0]!.t) return s[0]!;
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1]!;
      const b = s[i]!;
      if (t <= b.t) {
        const k = (t - a.t) / (b.t - a.t || 1);
        let d = b.yaw - a.yaw;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, yaw: a.yaw + d * k };
      }
    }
    return s.at(-1)!;
  }
}

/** The base and second colours of a look (a seat with no look yet, or a villager, wears bone and fog). */
export function lookColours(lookId: string): { body: string; head: string } {
  const c = paletteJson.colors as Record<string, string>;
  const p = (looksJson.looks as Record<string, { palette: { base: string; second: string } } | undefined>)[
    lookId
  ]?.palette;
  return { body: c[p?.base ?? 'bone'] ?? '#D9D2C2', head: c[p?.second ?? 'fog'] ?? '#6F7A8C' };
}

/** The drawn scale of a height trait index. */
export const heightScale = (i: number): number => traitsJson.axes.height.values[i]?.spriteScale ?? 1;

/** An avatar as the view holds it. */
export interface AvatarRow {
  lookOf: string;
  height: number;
  x: number;
  y: number;
  yaw: number;
  statusBits: number;
}

/** The avatars of the client's scene, without its own, from the room's state. */
export function avatarsOf(state: unknown, selfId: string): Map<string, AvatarRow> {
  type Each<V> = { forEach(fn: (v: V, k: string) => void): void; get?(k: string): V | undefined };
  const s = state as {
    scenes?: Each<{ avatars?: Each<AvatarRow> }>;
    players?: Each<{ priv?: { avatar?: string } }>;
  };
  const own = s.players?.get?.(selfId)?.priv?.avatar ?? '';
  const out = new Map<string, AvatarRow>();
  s.scenes?.forEach((scene) =>
    scene.avatars?.forEach((a, handle) => {
      if (handle !== own) out.set(handle, a);
    }),
  );
  return out;
}

/** The look a seat wears in public (`Player.look`), '' for none. */
export function lookIdOf(state: unknown, seatId: string): string {
  const players = (state as { players?: { get(id: string): { look?: string } | undefined } }).players;
  return players?.get(seatId)?.look ?? '';
}

interface Figure {
  root: Group;
  track: Track;
  look: string;
  ghost: boolean;
  materials: Material[];
}

/** The drawn figures of the other seats, under one group the walk adds to its scene. */
export class Figures {
  readonly root = new Group();
  private readonly figures = new Map<string, Figure>();
  private readonly body = new CapsuleGeometry(BODY_M.radius, BODY_M.length, 4, 12);
  private readonly head = new SphereGeometry(BODY_M.head, 16, 12);

  constructor() {
    this.root.name = 'net-figures';
  }

  get count(): number {
    return this.figures.size;
  }

  /** Brings the drawn figures to the state at `nowMs`; `ground` gives the floor under a point, or null. */
  update(
    state: unknown,
    selfId: string,
    frame: Frame | null,
    nowMs: number,
    ground: (x: number, z: number) => number | null,
  ): void {
    const rows = frame ? avatarsOf(state, selfId) : new Map<string, AvatarRow>();
    for (const [handle, f] of this.figures) if (!rows.has(handle)) this.drop(handle, f);
    if (!frame) return;
    for (const [handle, a] of rows) {
      const look = lookIdOf(state, a.lookOf);
      const ghost = (a.statusBits & BIT.ghost) !== 0;
      let f = this.figures.get(handle);
      if (f && (f.look !== look || f.ghost !== ghost)) {
        this.drop(handle, f);
        f = undefined;
      }
      if (!f) f = this.make(handle, look, ghost, a.height);
      f.track.push({ t: nowMs, x: a.x, y: a.y, yaw: a.yaw });
      const s = f.track.at(nowMs - DELAY_MS);
      if (!s) continue;
      const at = pxToWorld(s.x, s.y, frame);
      f.root.position.set(at.x, ground(at.x, at.z) ?? f.root.position.y, at.z);
      f.root.rotation.y = yawFromServer(s.yaw);
    }
  }

  /** What the e2e reads under `?debug`: each figure's handle, look and place. */
  debug(): { handle: string; look: string; ghost: boolean; at: number[] }[] {
    return [...this.figures].map(([handle, f]) => ({
      handle,
      look: f.look,
      ghost: f.ghost,
      at: f.root.position.toArray(),
    }));
  }

  clear(): void {
    for (const [handle, f] of this.figures) this.drop(handle, f);
  }

  private make(handle: string, look: string, ghost: boolean, height: number): Figure {
    const c = lookColours(look);
    const mat = (colour: string) =>
      new MeshStandardMaterial({
        color: colour,
        roughness: 0.8,
        transparent: ghost,
        opacity: ghost ? 0.4 : 1,
      });
    const bodyMat = mat(c.body);
    const headMat = mat(c.head);
    const root = new Group();
    root.name = `figure:${handle}`;
    const s = heightScale(height);
    const body = new Mesh(this.body, bodyMat);
    body.position.y = BODY_M.radius + BODY_M.length / 2;
    const head = new Mesh(this.head, headMat);
    head.position.y = BODY_M.radius * 2 + BODY_M.length + BODY_M.head * 0.8;
    root.add(body, head);
    root.scale.setScalar(s);
    this.root.add(root);
    const f: Figure = { root, track: new Track(), look, ghost, materials: [bodyMat, headMat] };
    this.figures.set(handle, f);
    return f;
  }

  private drop(handle: string, f: Figure): void {
    this.root.remove(f.root as Object3D);
    for (const m of f.materials) m.dispose();
    this.figures.delete(handle);
  }
}
