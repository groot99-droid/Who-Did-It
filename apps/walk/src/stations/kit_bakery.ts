// Small helpers the bakery-row views share (knead, rake, peel, measure; DECISIONS A623): flat-coloured meshes, a
// canvas label where there is a document, and freeing what a view drew. Every colour is snapped to the game
// palette and painted with tone mapping off (look.ts, A625): the rooms' exposures would wash it to white.
import {
  BoxGeometry,
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { PAL, RAMP, nearest } from './look';

export const flat = (color: number, opacity = 1): MeshBasicMaterial =>
  new MeshBasicMaterial({
    color: nearest(color),
    toneMapped: false,
    ...(opacity < 1 ? { transparent: true, opacity, depthWrite: false } : {}),
  });

/** A box of `w` x `h` x `d` metres whose centre stands at (x, y, z). */
export function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), flat(color));
  m.position.set(x, y, z);
  return m;
}

export const mesh = (geo: BufferGeometry, color: number, opacity = 1): Mesh =>
  new Mesh(geo, flat(color, opacity));

/** A plane of `w` x `h` metres with `lines` written on it (a plain card where there is no canvas, as in tests). */
export function label(
  lines: readonly string[],
  w: number,
  h: number,
  ink: string = PAL.ink,
  paper: string = RAMP.plaster[3]!,
): Mesh {
  const plane = new PlaneGeometry(w, h);
  if (typeof document === 'undefined') return new Mesh(plane, flat(0xefe3c4));
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = Math.max(32, Math.round((256 * h) / w));
  const g = c.getContext('2d')!;
  g.fillStyle = paper;
  g.fillRect(0, 0, c.width, c.height);
  const size = Math.min(120, Math.floor(((c.height - 8) / Math.max(1, lines.length)) * 0.8));
  g.font = `bold ${size}px Georgia, serif`;
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((t, i) => g.fillText(t, c.width / 2, (c.height * (i + 0.5)) / lines.length, c.width - 8));
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return new Mesh(plane, new MeshBasicMaterial({ map: tex, toneMapped: false }));
}

/** Frees every geometry, material and texture under `root`. */
export function dispose(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    const mat = m.material as Material & { map?: { dispose(): void } | null };
    mat.map?.dispose();
    mat.dispose();
  });
}

/** Sets a flat material's colour. */
export const tint = (m: Mesh, color: number): void =>
  void (m.material as MeshBasicMaterial).color.set(nearest(color));
