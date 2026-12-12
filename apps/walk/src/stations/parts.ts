// Small pieces the board views share (DECISIONS A624): a box, a gauge with its band and needle, and the clean-up.
// Every box paints with tone mapping off in the game palette (look.ts, A632): the rooms' exposures (1 to 180) washed
// plain colours to white and left lit ones black; a brown box takes a wood grain and a grey one iron.
import { BoxGeometry, Group, Mesh, type Material, type MeshBasicMaterial } from 'three';
import { ink, nearest, surface } from './look';

/** A thing's paint: its colour snapped to the palette, with a grain when it is wood or iron. */
function paint(color: number): MeshBasicMaterial {
  const [r, g, b] = [color >> 16, (color >> 8) & 255, color & 255];
  const tint = nearest(color);
  if (r > g && g >= b && r - b > 24) return surface('wood', color & 255, tint);
  if (Math.max(r, g, b) - Math.min(r, g, b) < 24 && r > 40) return surface('iron', color & 255, tint);
  return ink(tint);
}

/** A box of `w` x `h` x `d` metres; `flat` is unlit (a cue that must read in any light). */
export const box = (w: number, h: number, d: number, color: number, flat = false): Mesh =>
  new Mesh(new BoxGeometry(w, h, d), flat ? ink(nearest(color)) : paint(color));

/**
 * A gauge `len` metres long, upright (`dir` 'y') or across ('x'), its foot at its group's origin (`group`, to be placed): a dark track, the
 * green band and a needle. `set(band, frac, at)` places them, each 0 to 1 along it.
 */
export function gauge(parent: Group, len: number, dir: 'x' | 'y') {
  const g = new Group();
  parent.add(g);
  const across = (m: Mesh, k: number) => (dir === 'y' ? m.scale.set(1, k, 1) : m.scale.set(k, 1, 1));
  const along = (m: Mesh, u: number, z: number) =>
    dir === 'y' ? m.position.set(0, u * len, z) : m.position.set((u - 0.5) * len, 0, z);
  const track = dir === 'y' ? box(0.05, len, 0.02, 0x12141c, true) : box(len, 0.05, 0.02, 0x12141c, true);
  const band = dir === 'y' ? box(0.06, 1, 0.022, 0x5fb36a, true) : box(1, 0.06, 0.022, 0x5fb36a, true);
  const needle =
    dir === 'y' ? box(0.09, 0.012, 0.03, 0xf2efe6, true) : box(0.012, 0.09, 0.03, 0xf2efe6, true);
  along(track, 0.5, 0);
  g.add(track, band, needle);
  return {
    set(start: number, frac: number, at: number) {
      across(band, frac * len);
      along(band, start + frac / 2, 0.005);
      along(needle, at, 0.015);
    },
    group: g,
  };
}

export function dispose(g: Group): void {
  g.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    (m.material as MeshBasicMaterial).map?.dispose();
    (m.material as Material).dispose();
  });
}
