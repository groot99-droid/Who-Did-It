// What the gathering views share (GDD 3.36): plain meshes, a gauge with its band, disposal, and the frame of a view
// that runs a rule machine live. Three.js primitives only; no assets.
import {
  BoxGeometry,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  type Group,
  type Material,
  type Object3D,
} from 'three';
import type { Action } from '../stations/actions';
import type { Pose, StationView, ViewHud } from '../stations/registry';
import { Live, isAct, type Machine } from './rules/machine';

export const lit = (color: number): MeshStandardMaterial =>
  new MeshStandardMaterial({ color, roughness: 0.85 });
export const flat = (color: number, opacity = 1): MeshBasicMaterial =>
  new MeshBasicMaterial({ color, transparent: opacity < 1, opacity });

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
export const tint = (m: Mesh, hex: number): void => void (m.material as MeshBasicMaterial).color.setHex(hex);

/** `wrong side` -> `Wrong side`. */
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
