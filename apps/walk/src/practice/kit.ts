// What the gathering views share (GDD 3.36): plain meshes, a gauge with its band, disposal, and the frame of a view
// that runs a rule machine live. Three.js primitives only; no assets. Everything paints with tone mapping off in the
// game palette (stations/look.ts, A625): the areas' exposures washed plain colours white and left lit ones black.
import {
  BoxGeometry,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  type Group,
  type Material,
  type Object3D,
} from 'three';
import type { Action } from '../stations/actions';
import { ink, nearest, surface } from '../stations/look';
import type { Pose, StationView, ViewHud } from '../stations/registry';
import { Live, isAct, type Machine } from './rules/machine';

/** A thing's paint: the palette colour nearest `color`, with a wood grain on browns, stone on greys, in shade. */
export function lit(color: number): MeshBasicMaterial {
  const [r, g, b] = [color >> 16, (color >> 8) & 255, color & 255];
  const tint = nearest(color);
  const m =
    r > g && g >= b && r - b > 24
      ? surface('wood', color & 255, tint)
      : Math.max(r, g, b) - Math.min(r, g, b) < 24 && r > 40
        ? surface('stone', color & 255, tint)
        : ink(tint);
  // Gathering happens out of doors at night: a thing takes the moonlit shade the woods have.
  m.color.multiplyScalar(0.55);
  return m;
}
export const flat = (color: number, opacity = 1): MeshBasicMaterial => ink(nearest(color), opacity);

export function box(
  w: number,
  h: number,
  d: number,
  m: Material,
  at: [number, number, number] = [0, 0, 0],
): Mesh {
  const b = new Mesh(new BoxGeometry(w, h, d), m);
  b.position.set(...at);
  return b;
}
export function cyl(
  r: number,
  h: number,
  m: Material,
  at: [number, number, number] = [0, 0, 0],
  seg = 18,
): Mesh {
  const c = new Mesh(new CylinderGeometry(r, r, h, seg), m);
  c.position.set(...at);
  return c;
}
export function ball(r: number, m: Material, at: [number, number, number] = [0, 0, 0]): Mesh {
  const b = new Mesh(new SphereGeometry(r, 16, 12), m);
  b.position.set(...at);
  return b;
}

export function dispose(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    (m.material as MeshBasicMaterial).map?.dispose();
    (m.material as Material).dispose();
  });
}

/** A vertical gauge at (x, y) facing +Z: a dark slot, a fill from the bottom and a green band. Values are 0 to 1. */
export class Gauge {
  private readonly fill: Mesh;
  private readonly band: Mesh;
  constructor(
    g: Group,
    private readonly x: number,
    private readonly y: number,
    private readonly h: number,
    fillColor: number,
    w = 0.05,
  ) {
    g.add(box(w + 0.02, h + 0.02, 0.01, flat(0x1b1714), [x, y + h / 2, 0]));
    this.band = box(w + 0.03, 1, 0.012, flat(0x5fb36a, 0.75), [x, y, 0.004]);
    this.fill = box(w, 1, 0.014, flat(fillColor), [x, y, 0.008]);
    g.add(this.band, this.fill);
  }
  set(v: number, lo: number, hi: number, showBand = true): void {
    const f = Math.max(0.002, Math.min(1, v));
    this.fill.scale.y = f * this.h;
    this.fill.position.set(this.x, this.y + (f * this.h) / 2, 0.008);
    this.band.visible = showBand;
    this.band.scale.y = Math.max(0.002, (hi - lo) * this.h);
    this.band.position.set(this.x, this.y + ((lo + hi) / 2) * this.h, 0.004);
  }
}

/** A view over a rule machine: the contract's plumbing, with the picture and the HUD the game's own. */
export function machineView<M extends Machine>(
  g: Group,
  m: M,
  dt: number,
  parts: { pose: () => Pose; draw: (dt: number) => void; hud: () => ViewHud },
): StationView {
  const live = new Live(m, dt);
  parts.draw(0);
  return {
    pose: parts.pose,
    input(a: Action, down: boolean) {
      if (isAct(a)) live.input(a, down);
    },
    update(dt: number) {
      live.update(dt);
      parts.draw(dt);
    },
    record: () => live.record(),
    over: () => m.done,
    hud: parts.hud,
    destroy: () => dispose(g),
  };
}

/** Sets a mesh's colour (its material is one of the kit's). */
export const tint = (m: Mesh, hex: number): void =>
  void (m.material as MeshBasicMaterial).color.set(nearest(hex));

/** `wrong side` -> `Wrong side`. */
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
