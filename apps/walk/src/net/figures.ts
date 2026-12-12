// R13.4e (docs/round13/walk-match.md): the others in your scene, drawn where the server says they are. The view holds
// the avatars and mobs of the scene this client stands in only (Visibility.ts), so nothing more can be drawn. This
// first cut draws each avatar as a figure tinted by its look and each mob as a low block; the character models
// (`char-models`) replace the figures once they are served.
import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  SphereGeometry,
} from 'three';
import { RENDER_DELAY_MS, Interp } from './drive';
import { type AreaFrame, gameToWalk, serverYawToWalk } from './frame';

/** What one figure is, read from the room's state. */
export interface FigureSnap {
  key: string;
  kind: 'avatar' | 'mob';
  /** An avatar's look id (its `lookOf` seat's look), a mob's kind. */
  look: string;
  x: number;
  y: number;
  yaw: number;
}

interface Collection<T> {
  forEach(cb: (item: T, key: string) => void): void;
}
interface StateLike {
  players?: Collection<{ id: string; look?: string; priv?: { avatar?: string } }>;
  scenes?: Collection<{
    avatars?: Collection<{ lookOf: string; x: number; y: number; yaw: number }>;
    mobs?: Collection<{ id: string; kind: string; x: number; y: number; yaw: number }>;
  }>;
}

/** Every avatar but your own, and every mob, of the scene in the view. */
export function readFigures(state: unknown): FigureSnap[] {
  const s = state as StateLike | undefined;
  const looks = new Map<string, string>();
  let own = '';
  s?.players?.forEach((p) => {
    looks.set(p.id, p.look ?? '');
    if (p.priv?.avatar) own = p.priv.avatar;
  });
  const out: FigureSnap[] = [];
  s?.scenes?.forEach((scene) => {
    scene.avatars?.forEach((a, handle) => {
      if (handle === own) return;
      out.push({
        key: `a:${handle}`,
        kind: 'avatar',
        look: looks.get(a.lookOf) || 'villager',
        x: a.x,
        y: a.y,
        yaw: a.yaw,
      });
    });
    scene.mobs?.forEach((m, id) => {
      out.push({ key: `m:${id}`, kind: 'mob', look: m.kind, x: m.x, y: m.y, yaw: m.yaw });
    });
  });
  return out;
}

/** A steady colour for a look id, so one character always reads the same. */
export function tintOf(look: string): Color {
  let h = 0;
  for (let i = 0; i < look.length; i++) h = (h * 31 + look.charCodeAt(i)) >>> 0;
  return new Color().setHSL((h % 360) / 360, 0.45, 0.5);
}

function makeFigure(snap: FigureSnap): Object3D {
  const g = new Group();
  const mat = new MeshStandardMaterial({ color: tintOf(snap.look), roughness: 0.8 });
  if (snap.kind === 'avatar') {
    const body = new Mesh(new CapsuleGeometry(0.28, 1.0, 4, 12), mat);
    body.position.y = 0.78;
    const head = new Mesh(new SphereGeometry(0.17, 16, 12), mat);
    head.position.y = 1.62;
    const nose = new Mesh(new BoxGeometry(0.06, 0.06, 0.14), mat);
    nose.position.set(0, 1.62, -0.18); // faces -z, the walk's forward at yaw 0
    g.add(body, head, nose);
  } else {
    const body = new Mesh(new BoxGeometry(0.4, 0.45, 0.9), mat);
    body.position.y = 0.3;
    g.add(body);
  }
  g.name = `Figure_${snap.key}`;
  return g;
}

/** The figures drawn in the open file, kept in step with the room. */
export class Figures {
  private readonly shown = new Map<string, { obj: Object3D; interp: Interp; yaw: number }>();

  constructor(private readonly parent: Object3D) {}

  get count(): number {
    return this.shown.size;
  }

  /** Where each figure stands (the debug hook reads it). */
  positions(): Array<[string, number, number, number]> {
    return [...this.shown].map(([k, f]) => [k, f.obj.position.x, f.obj.position.y, f.obj.position.z]);
  }

  /** Draws `snaps` in `frame`, `ground` giving the floor under a point; `frame` null hides them all. */
  update(
    now: number,
    snaps: FigureSnap[],
    frame: AreaFrame | null,
    ground: (x: number, z: number) => number | null,
  ): void {
    if (frame === null) snaps = [];
    const seen = new Set<string>();
    for (const s of snaps) {
      seen.add(s.key);
      let f = this.shown.get(s.key);
      if (!f) {
        f = { obj: makeFigure(s), interp: new Interp(), yaw: s.yaw };
        this.parent.add(f.obj);
        this.shown.set(s.key, f);
      }
      f.interp.push({ t: now, x: s.x, y: s.y });
      f.yaw = s.yaw;
      const at = f.interp.at(now - RENDER_DELAY_MS)!;
      const p = gameToWalk(at.x, at.y, frame!);
      f.obj.position.set(p.x, ground(p.x, p.z) ?? f.obj.position.y, p.z);
      f.obj.rotation.y = serverYawToWalk(f.yaw);
    }
    for (const [key, f] of this.shown)
      if (!seen.has(key)) {
        f.obj.removeFromParent();
        f.obj.traverse((o) => {
          if (o instanceof Mesh) {
            o.geometry.dispose();
            (o.material as MeshStandardMaterial).dispose();
          }
        });
        this.shown.delete(key);
      }
  }
}
