// Small pieces the board views share (DECISIONS A624): a box, a gauge with its band and needle, and the clean-up.
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Material } from 'three';

/** A box of `w` x `h` x `d` metres; `flat` is unlit (a cue that must read in any light). */
export const box = (w: number, h: number, d: number, color: number, flat = false): Mesh =>
  new Mesh(
    new BoxGeometry(w, h, d),
    flat ? new MeshBasicMaterial({ color }) : new MeshStandardMaterial({ color }),
  );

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
  const track = dir === 'y' ? box(0.05, len, 0.02, 0x222222, true) : box(len, 0.05, 0.02, 0x222222, true);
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
    (m.material as Material).dispose();
  });
}
