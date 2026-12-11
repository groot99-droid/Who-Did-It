// The station views' 3D props (DECISIONS A625): one GLB per prop, built image-to-3D and sized in metres, published as
// the release `walk-station-models` and copied by the Pages deploy into `stations/models/` beside the walk.
// - `wear(standIn, id)` puts the model inside a view's own stand-in part and makes the part's paint invisible, so the
//   model takes the part's place and every move the view gives the part (a pan tipping, a clapper swinging, a saw
//   stroking). That is the whole rig: the views already move their parts; the model only rides along.
// - Nothing changes until a model has loaded: with no file (tests, a deploy without the release, a slow link) the view
//   keeps today's look. Load failures are remembered, so a missing model is asked for once.
// - Models are lit once on load (a fixed lamp above and in front, into vertex colours) and drawn unlit with tone
//   mapping off, like the rooms and the rest of the views.
import {
  Box3,
  BufferAttribute,
  Color,
  Euler,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const DOM = typeof document !== 'undefined';
const BASE: string =
  (import.meta.env.VITE_STATION_MODELS as string | undefined) ??
  `${import.meta.env.BASE_URL}stations/models/`;
const LAMP = new Vector3(0.35, 0.8, 0.5).normalize();
/** The paint a stand-in wears once its model has come: nothing drawn, its children still are. */
const UNSEEN = new MeshBasicMaterial({ visible: false });

function unseen(paint: MeshBasicMaterial): MeshBasicMaterial {
  return new MeshBasicMaterial({ visible: false, color: paint.color });
}
const ratio = (now: number, was: number) => (was > 0.02 ? Math.min(2, now / was) : 1);

const cache = new Map<string, Promise<Object3D | null>>();

function lightUp(root: Object3D): void {
  const n = new Vector3();
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const nor = g.getAttribute('normal');
    const col = new Float32Array(nor.count * 3);
    for (let i = 0; i < nor.count; i++) {
      n.fromBufferAttribute(nor, i);
      const k = 0.5 + 0.5 * Math.max(0, n.dot(LAMP)) + 0.12 * Math.max(0, n.y);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    const was = ([] as Material[]).concat(m.material)[0] as Material & {
      map?: Texture | null;
      color?: Color;
    };
    m.material = new MeshBasicMaterial({
      map: was?.map ?? null,
      color: was?.map ? 0xffffff : (was?.color ?? new Color(0x9a8a70)),
      vertexColors: true,
      toneMapped: false,
    });
    was?.dispose();
  });
}

/** One prop's model, loaded once (null when there is none). */
export function model(id: string): Promise<Object3D | null> {
  if (!DOM) return Promise.resolve(null);
  let p = cache.get(id);
  if (!p) {
    p = new GLTFLoader()
      .loadAsync(`${BASE}${id}.glb`)
      .then((gltf) => (lightUp(gltf.scene), gltf.scene as Object3D))
      .catch(() => null);
    cache.set(id, p);
  }
  return p.then((o) => (o ? o.clone() : null));
}

export interface Wear {
  /** Turns the model before it is fitted (radians), when it was built lying another way than the part. */
  turn?: [number, number, number];
  /** Which size of the part the model matches: its longest side (default), or its height. */
  fit?: 'longest' | 'height';
  /** Scale on top of the fit, for a model that should stand a little proud of its part. */
  scale?: number;
  /** Where in the part's box the model sits: 'centre' (default) or on its floor ('base'). */
  sit?: 'centre' | 'base';
  /** Other parts the model stands for (a rake's head beside its handle): hidden with the stand-in, not measured. */
  also?: Object3D[];
}

/** Fits the model `id` into `standIn` (a mesh or a group of the view's own parts) and hides their paint once it has
 * loaded. Resolves to the model, or null when there is none and the view keeps its look. */
export async function wear(standIn: Object3D, id: string, how: Wear = {}): Promise<Object3D | null> {
  const m = await model(id);
  if (!m || !standIn.parent) return null;
  const inner = new Box3();
  standIn.updateMatrixWorld(true);
  const toLocal = standIn.matrixWorld.clone().invert();
  standIn.traverse((o) => {
    const g = (o as Mesh).geometry;
    if (!(o as Mesh).isMesh || !g) return;
    g.computeBoundingBox();
    inner.union(g.boundingBox!.clone().applyMatrix4(toLocal.clone().multiply(o.matrixWorld)));
  });
  if (how.turn) m.setRotationFromEuler(new Euler(...how.turn));
  m.updateMatrixWorld(true);
  const own = new Box3().setFromObject(m);
  const want = inner.getSize(new Vector3());
  const have = own.getSize(new Vector3());
  const k =
    (how.fit === 'height'
      ? want.y / Math.max(have.y, 1e-6)
      : Math.max(want.x, want.y, want.z) / Math.max(have.x, have.y, have.z, 1e-6)) * (how.scale ?? 1);
  m.scale.multiplyScalar(k);
  const c = own.getCenter(new Vector3()).multiplyScalar(k);
  const at = inner.getCenter(new Vector3());
  m.position.set(at.x - c.x, how.sit === 'base' ? inner.min.y - own.min.y * k : at.y - c.y, at.z - c.z);
  // The stand-in keeps a paint of its own, unseen: a view that tints the part for feedback (a flash, a glow) tints
  // the model by the same ratio.
  const paint = ([] as Material[]).concat((standIn as Mesh).material ?? [])[0] as
    MeshBasicMaterial | undefined;
  const base = paint?.color?.clone();
  for (const part of [standIn, ...(how.also ?? [])])
    part.traverse((o) => {
      if ((o as Mesh).isMesh) (o as Mesh).material = o === standIn && paint ? unseen(paint) : UNSEEN;
    });
  if (base && (standIn as Mesh).isMesh) {
    const now = ((standIn as Mesh).material as MeshBasicMaterial).color;
    m.traverse((o) => {
      if (!(o as Mesh).isMesh) return;
      const mat = (o as Mesh).material as MeshBasicMaterial;
      (o as Mesh).onBeforeRender = () => {
        mat.color.setRGB(ratio(now.r, base.r), ratio(now.g, base.g), ratio(now.b, base.b));
      };
    });
  }
  standIn.add(m);
  return m;
}

/** Sets the model `id` on `parent` as dressing: its base at `at`, its longest side `size` metres, turned `turn` about
 * the vertical. Nothing is added when there is no model. */
export async function place(
  parent: Object3D,
  id: string,
  at: [number, number, number],
  size: number,
  turn = 0,
): Promise<Object3D | null> {
  const m = await model(id);
  if (!m) return null;
  m.rotation.y = turn;
  m.updateMatrixWorld(true);
  const box = new Box3().setFromObject(m);
  const have = box.getSize(new Vector3());
  const k = size / Math.max(have.x, have.y, have.z, 1e-6);
  m.scale.multiplyScalar(k);
  const c = box.getCenter(new Vector3());
  m.position.set(at[0] - c.x * k, at[1] - box.min.y * k, at[2] - c.z * k);
  parent.add(m);
  return m;
}
