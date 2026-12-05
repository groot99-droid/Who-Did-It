// The look of the station views (DECISIONS A623, A625; GDD 3.35): one file shared by every `v_<kind>.ts`, so a view
// looks like the room and prop it stands at and like its 2.5D widget, and the mechanics never change for it.
// - A view's own parts are painted with `toneMapped` off: the rooms run at exposures from about 1 to 180 (each area's
//   `wdi_exposure`), which would wash a plain colour to white. They take the game palette (`palette.json`, the 2.5D
//   widgets' colours) and its world ramps (wood, brass, stone ...), with a grain baked in where a surface is large.
// - The prop itself is a plate: an orthographic picture of the very prop in its published walk-area GLB, with its
//   texture and baked light (`tools/blender/station_plates.py`, `public/stations/<kind>_<front|top>.webp`).
// - While a view is open the world's own copy of that prop is hidden, so it is not drawn twice.
import {
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Group,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import paletteJson from '@wdi/content/data/palette.json';

export const PAL = paletteJson.colors;
export const RAMP = paletteJson.world.ramps;
const DOM = typeof document !== 'undefined';

const SWATCHES = [...Object.values(PAL), ...Object.values(RAMP).flat()].map(
  (h) => [h, parseInt(h.slice(1), 16)] as const,
);

/** The palette colour nearest a plain one (by sRGB distance), so a view's old colours come out in the game's own. */
export function nearest(colour: number): string {
  const d = (a: number, b: number) =>
    ((a >> 16) - (b >> 16)) ** 2 + (((a >> 8) & 255) - ((b >> 8) & 255)) ** 2 + ((a & 255) - (b & 255)) ** 2;
  let best = SWATCHES[0]!;
  for (const s of SWATCHES) if (d(s[1], colour) < d(best[1], colour)) best = s;
  return best[0];
}

/** A view's own paint: shown as authored, never through the room's exposure or tone mapping. */
export function ink(colour: string | number, opacity = 1): MeshBasicMaterial {
  return new MeshBasicMaterial({ color: colour, toneMapped: false, transparent: opacity < 1, opacity });
}

/** The picture of a station's prop, front or top (a plain bone colour where there is no page, as in tests). */
export function plate(kind: string, side: 'front' | 'top'): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ toneMapped: false, transparent: true, alphaTest: 0.02 });
  if (!DOM) return (m.setValues({ color: PAL.bone }), m);
  new TextureLoader().load(`${import.meta.env.BASE_URL}stations/${kind}_${side}.webp`, (tex) => {
    tex.colorSpace = SRGBColorSpace;
    m.map = tex;
    m.needsUpdate = true;
  });
  return m;
}

/** A flat plate `w` x `h` metres, standing (front) or lying face up (top), its centre at the origin. */
export function platePlane(kind: string, side: 'front' | 'top', w: number, h: number): Mesh {
  const m = new Mesh(new PlaneGeometry(w, h), plate(kind, side));
  if (side === 'top') m.rotation.x = -Math.PI / 2;
  return m;
}

/** A seeded grain, so a surface reads the same on every visit. */
function grain(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

export type Stuff = 'wood' | 'felt' | 'paper' | 'iron' | 'brass' | 'stone' | 'brick' | 'dough' | 'cloth';
const STUFF: Record<Stuff, { base: string; dark: string; lines: number; vignette: number }> = {
  wood: { base: RAMP.wood[2]!, dark: RAMP.wood[0]!, lines: 26, vignette: 0.6 },
  felt: { base: RAMP.moss[2]!, dark: RAMP.moss[0]!, lines: 0, vignette: 0.55 },
  paper: { base: RAMP.plaster[3]!, dark: RAMP.plaster[1]!, lines: 0, vignette: 0.3 },
  iron: { base: RAMP.slate[1]!, dark: RAMP.ink[0]!, lines: 0, vignette: 0.4 },
  brass: { base: RAMP.brass[1]!, dark: RAMP.brass[0]!, lines: 0, vignette: 0.35 },
  stone: { base: RAMP.stone[3]!, dark: RAMP.stone[1]!, lines: 0, vignette: 0.5 },
  brick: { base: RAMP.brick[2]!, dark: RAMP.brick[0]!, lines: 12, vignette: 0.55 },
  dough: { base: RAMP.bone[3]!, dark: RAMP.plaster[1]!, lines: 0, vignette: 0.25 },
  cloth: { base: RAMP.bone[1]!, dark: RAMP.bone[0]!, lines: 60, vignette: 0.35 },
};

/** A surface painted once: its colour, a grain (wood runs along x) and a lamp's fall-off toward the edges. */
export function surface(stuff: Stuff, seed = 1, tint?: string): MeshBasicMaterial {
  const s = STUFF[stuff];
  if (!DOM) return ink(tint ?? s.base);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = grain(seed);
  g.fillStyle = tint ?? s.base;
  g.fillRect(0, 0, 256, 256);
  g.globalAlpha = 0.18;
  g.strokeStyle = s.dark;
  for (let i = 0; i < s.lines; i++) {
    const y = r() * 256;
    g.lineWidth = 0.5 + r() * 2;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(85, y + (r() - 0.5) * 12, 170, y + (r() - 0.5) * 12, 256, y + (r() - 0.5) * 8);
    g.stroke();
  }
  for (let i = 0; i < 900; i++) {
    g.fillStyle = r() < 0.75 ? s.dark : RAMP.bone[3]!;
    g.globalAlpha = 0.05 + r() * 0.07;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2);
  }
  g.globalAlpha = 1;
  const v = g.createRadialGradient(128, 128, 40, 128, 128, 182);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, `rgba(14,8,4,${s.vignette})`);
  g.fillStyle = v;
  g.fillRect(0, 0, 256, 256);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return new MeshBasicMaterial({ map: tex, toneMapped: false });
}

/** A brass or ink label on a transparent canvas, as the widgets letter their boards. */
export function label(text: string, colour: string = PAL.bone, px = 64): MeshBasicMaterial {
  if (!DOM) return ink(colour);
  const c = document.createElement('canvas');
  c.width = Math.max(64, Math.ceil(text.length * px * 0.62));
  c.height = px + 8;
  const g = c.getContext('2d')!;
  g.font = `bold ${px}px Georgia, 'Times New Roman', serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = px / 8;
  g.strokeStyle = PAL.ink;
  g.strokeText(text, c.width / 2, c.height / 2);
  g.fillStyle = colour;
  g.fillText(text, c.width / 2, c.height / 2);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return new MeshBasicMaterial({ map: tex, toneMapped: false, transparent: true });
}

/** Hides the world's copy of the prop near the station (a mesh whose name holds one of `words`, within `radius`
 * metres across the floor), and returns the undo. The view's group is already placed and in the scene. */
export function hideWorldProp(group: Group, words: readonly string[], radius = 1.5): () => void {
  const scene = group.parent;
  if (!scene || words.length === 0) return () => undefined;
  const at = group.getWorldPosition(new Vector3());
  const hidden: Object3D[] = [];
  const p = new Vector3();
  scene.traverse((o) => {
    if (o === group || !o.visible || !(o as Mesh).isMesh) return;
    const name = o.name.toLowerCase();
    if (!words.some((w) => name.includes(w))) return;
    for (let a: Object3D | null = o; a; a = a.parent) if (a === group) return;
    o.getWorldPosition(p);
    if (Math.hypot(p.x - at.x, p.z - at.z) <= radius) {
      o.visible = false;
      hidden.push(o);
    }
  });
  return () => hidden.forEach((o) => (o.visible = true));
}

/** Frees every mesh's geometry, material and texture in a view's group. */
export function disposeGroup(g: Group): void {
  g.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of ([] as Material[]).concat(m.material)) {
      (mat as Material & { map?: Texture | null }).map?.dispose();
      mat.dispose();
    }
  });
}
