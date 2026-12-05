// What the tavern's views (dice, cards, the well, the safe) share: a texture drawn once on a canvas, a plain colour,
// and the freeing of a station group's meshes. Nothing here knows a rule.
import { CanvasTexture, MeshBasicMaterial, type Group, type Material, type Mesh } from 'three';

/** A material whose map is drawn once on a `w` x `h` canvas; a plain colour where there is no canvas (tests). */
export function drawn(
  w: number,
  h: number,
  paint: (g: CanvasRenderingContext2D) => void,
  plain = 0xd9cfb8,
): MeshBasicMaterial {
  if (typeof document === 'undefined') return new MeshBasicMaterial({ color: plain });
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  tex.anisotropy = 4;
  return new MeshBasicMaterial({ map: tex, transparent: true });
}

export const flat = (color: number): MeshBasicMaterial => new MeshBasicMaterial({ color });

/** Frees every geometry, material and map under the group (a shared material is freed more than once, harmlessly). */
export function freeGroup(g: Group): void {
  g.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of [m.material].flat() as (Material & { map?: { dispose(): void } | null })[]) {
      mat.map?.dispose();
      mat.dispose();
    }
  });
}

/** Smoothstep on [0, 1]. */
export const ease = (u: number): number => {
  const k = Math.max(0, Math.min(1, u));
  return k * k * (3 - 2 * k);
};
