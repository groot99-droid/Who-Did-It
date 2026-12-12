// Where a station stands in an area file (DECISIONS A623; `docs/walk-areas.md` 4a). A `Station_<propId>` empty when
// the file has one; else the prop's tile in the scene file through the builder's tile frame, snapped to the floor;
// else the first free side round it; else one metre ahead of the spawn. A station's frame has the game at its origin and the player `stand` metres
// toward its +Z.
import interactionsJson from '@wdi/content/data/interactions.json';
import { Line3, Vector3, type Object3D } from 'three';
import type { Collider } from '../physics/collider';
import { craftsOfProp } from '../practice/craft';
import { gatherOfProp, nodeProps } from '../practice/games';
import {
  STATION_ROWS,
  TASKS,
  boardOfTask,
  choreGame,
  jailGame,
  lockGame,
  searchGame,
  stationGame,
  takeOf,
  type Game,
  type Take,
} from './games';

export interface SceneProp {
  id: string;
  kind: string;
  x: number;
  y: number;
}
export interface SceneFile {
  id: string;
  size: { w: number; h: number };
  grid: string[];
  props: SceneProp[];
}
/** What stands at a place: a game to play, or a chore's source that hands its tool over. */
export interface Thing {
  game: Game | null;
  take: Take | null;
  /** The prompt's words ("Throw darts", "Take Oil"). */
  label: string;
  /** A chore at the same prop (the letter at the dartboard): it is played when its tool is in the pocket. */
  alt?: Thing;
  /** The recipes made here (`practice/craft.ts`), offered after the station and the chore. */
  crafts?: Game[];
}
export interface Placed extends Thing {
  propId: string;
  /** The game's foot on the floor, and the yaw that turns the frame's -Z from the player toward it. */
  at: Vector3;
  yaw: number;
  source: 'empty' | 'tile' | 'spawn';
}

/** The builder's tiles: 1.5 m unless the file says otherwise (`wdi_tile_m`). */
export const TILE_M = 1.5;
/** A room's tiles: the room builder's (`tools/blender/meshy_room_build.py`), which writes no `wdi_tile_m`. */
export const ROOM_TILE_M = 1;
export const STATION_PREFIX = 'Station_';

type Match = { ids?: string[]; kinds?: string[]; stems?: string[]; census?: string };
type Lists = Partial<Record<(typeof DECISIONS)[number], string[]>>;
interface Mode {
  minigame?: string | null;
  only?: string[];
  holdS?: number;
}
const INTER = interactionsJson as unknown as {
  classes: Record<string, { match: Match }>;
  interactions: Record<string, { target: string; label: string; handler: string; modes: Mode[] }>;
  census: { kinds: Lists; stems: Lists };
};
export const ROWS = STATION_ROWS;
/** How far from a chore's source the player stands. */
export const TAKE_STAND = 0.9;
const STEM_KINDS = new Set(['dressing', 'decor']);
const DECISIONS = ['live', 'interact', 'container', 'keep'] as const;
const stem = (id: string): string => (id.split('.')[1] ?? id).replace(/_?\d+$/, '');

/** A prop's census decision (`interactions.json` `census`), as `@wdi/content` `decideProp`. */
function censusOf(prop: { id: string; kind: string }): string | undefined {
  const [lists, name] = STEM_KINDS.has(prop.kind)
    ? [INTER.census.stems, stem(prop.id)]
    : [INTER.census.kinds, prop.kind];
  return DECISIONS.find((d) => (lists[d] ?? []).some((e) => e.split(/\s+/).includes(name)));
}

/**
 * The classes that take a prop, as `@wdi/content` `classesOfProp` (not imported: the package's root brings its
 * validators): a class naming the prop by id takes it alone; else by kind or stem; else, for a stem prop, by its census.
 */
export function classesOfProp(prop: { id: string; kind: string }): string[] {
  const all = Object.entries(INTER.classes);
  const byId = all.filter(([, c]) => c.match.ids?.includes(prop.id)).map(([id]) => id);
  if (byId.length > 0) return byId;
  const st = STEM_KINDS.has(prop.kind) ? stem(prop.id) : undefined;
  const named = all
    .filter(
      ([, c]) => c.match.kinds?.includes(prop.kind) || (st !== undefined && c.match.stems?.includes(st)),
    )
    .map(([id]) => id);
  if (named.length > 0 || st === undefined) return named;
  const decision = censusOf(prop);
  return all.filter(([, c]) => c.match.census !== undefined && c.match.census === decision).map(([id]) => id);
}

/** The game an interaction's mode plays: a station row, a jail game, the pick, or a search's hold. */
function gameOfMode(id: string, handler: string, m: Mode, label: string): Game | null {
  const mg = m.minigame;
  if (mg && ROWS[mg]) return stationGame(ROWS[mg]!, label);
  if (mg === 'lockpick') return lockGame(id === 'pickContainer' ? 'pickContainer' : 'pickLock');
  if (mg) return jailGame(mg);
  return handler === 'search' && m.holdS ? searchGame() : null;
}

/** The station a prop opens (its class's first interaction with a game, `only` honoured), or null. */
function stationOfProp(prop: { id: string; kind: string }): Thing | null {
  const classes = classesOfProp(prop);
  if (classes.length === 0) return null;
  const name = STEM_KINDS.has(prop.kind) ? stem(prop.id) : prop.kind;
  for (const [id, i] of Object.entries(INTER.interactions)) {
    if (!classes.includes(i.target)) continue;
    for (const m of i.modes) {
      if (m.only && !m.only.includes(name)) continue;
      const game = gameOfMode(id, i.handler, m, i.label);
      if (game) return { game, take: null, label: game.id === 'searchContainer' ? game.label : i.label };
    }
  }
  return null;
}

/**
 * A chore at a prop: the board at one of its targets, or the tool at its source (`tasks.json`). A prop can be both, or
 * the source of two tools (the pump, the woodpile): the first take leads and the other rides along as its `alt`.
 */
export function choreOfProp(propId: string): Thing | null {
  const found: Thing[] = [];
  for (const t of Object.values(TASKS)) {
    const board = boardOfTask(t.id);
    const take = t.source?.prop === propId ? takeOf(t) : null;
    if (board && t.targets?.some((x) => x.prop === propId))
      found.push({ game: choreGame(t, board), take: null, label: t.name });
    else if (take && !found.some((f) => f.take?.item === take.item))
      found.push({ game: null, take, label: take.label });
  }
  found.sort((a, b) => Number(!a.take) - Number(!b.take));
  const [lead, alt] = found;
  return lead ? { ...lead, ...(alt ? { alt } : {}) } : null;
}

/**
 * What E does at a thing with the pocket as it is: a game whose tool is carried, else a tool not yet carried (so a
 * second E at a source of two tools swaps them), else the thing itself.
 */
export function pick(t: Thing, pocket: string | null): Thing {
  const all = t.alt ? [t, t.alt] : [t];
  return (
    all.find((x) => pocket && x.game?.needs?.item === pocket) ??
    all.find((x) => x.take && x.take.item !== pocket) ??
    t
  );
}

/** A recipe's game as a thing to play. */
const craftThing = (g: Game): Thing => ({ game: g, take: null, label: g.label });

/** What a prop holds: a station first, then a chore, then a gathering game (A624), then its recipes. */
export function thingOfProp(prop: { id: string; kind: string }): Thing | null {
  const station = stationOfProp(prop);
  const chore = choreOfProp(prop.id);
  // A chore's source in a barrel is the chore's: the search gives way to it.
  const lead =
    chore && station?.game?.id === 'searchContainer'
      ? chore
      : station && chore
        ? { ...station, alt: chore }
        : (station ?? chore ?? gatherOfProp(prop));
  const crafts = craftsOfProp(prop);
  if (crafts.length === 0) return lead;
  return { ...(lead ?? craftThing(crafts[0]!)), crafts };
}

/**
 * What E offers at a thing, in order: what `pick` chooses (the station's game, the pick or the search, or the chore),
 * then each recipe made there; only what `can` play (a view loaded). More than one opens the chooser.
 */
export function choices(t: Thing, pocket: string | null, can: (g: Game) => boolean = () => true): Thing[] {
  const first = pick(t, pocket);
  const out: Thing[] = first.take || (first.game && can(first.game)) ? [first] : [];
  for (const g of t.crafts ?? [])
    if (can(g) && !out.some((o) => o.game?.id === g.id)) out.push(craftThing(g));
  return out;
}

/** The first station row of a kind, and its label (the dev hook's). */
export function stationOfKind(kind: string): Thing | null {
  const row = Object.values(ROWS).find((r) => r.kind === kind);
  const label =
    row && Object.values(INTER.interactions).find((i) => i.modes.some((m) => m.minigame === row.id))?.label;
  return row ? { game: stationGame(row, label ?? row.name), take: null, label: label ?? row.name } : null;
}

/** A tile's centre in glTF x and z (the builders' frame: x east, z south, the map's centre on the origin). */
export const tileToWorld = (
  tx: number,
  ty: number,
  w: number,
  h: number,
  s = TILE_M,
): { x: number; z: number } => ({
  x: (tx + 0.5 - w / 2) * s,
  z: (ty + 0.5 - h / 2) * s,
});

/** The unit direction (world x, z) away from the wall tiles round a tile; south when no wall is near. */
export function awayFromWalls(grid: readonly string[], tx: number, ty: number): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const c = grid[ty + dy]?.[tx + dx];
      if (c !== undefined && c !== '#') continue;
      const n = Math.hypot(dx, dy);
      x -= dx / n;
      z -= dy / n;
    }
  const n = Math.hypot(x, z);
  return n < 1e-6 ? { x: 0, z: 1 } : { x: x / n, z: z / n };
}

/** The frame's yaw whose +Z points along (x, z): the player's side. */
export const yawFacing = (x: number, z: number): number => Math.atan2(x, z);

/** The stand-in: the player one metre ahead of a spawn, facing as it faces. */
export function standIn(
  spawn: { position: Vector3; yaw: number },
  stand: number,
): { at: Vector3; yaw: number } {
  const fx = -Math.sin(spawn.yaw);
  const fz = -Math.cos(spawn.yaw);
  return { at: spawn.position.clone().add(new Vector3(fx, 0, fz).multiplyScalar(1 + stand)), yaw: spawn.yaw };
}

/** Every `Station_<name>` empty: where the player stands, its -Z (or `wdi_face`) and its row, if named. */
export function findStationEmpties(
  root: Object3D,
): { name: string; rowId: string | null; foot: Vector3; yaw: number }[] {
  root.updateWorldMatrix(true, true);
  const out: { name: string; rowId: string | null; foot: Vector3; yaw: number }[] = [];
  const f = new Vector3();
  root.traverse((o) => {
    if (!o.name.startsWith(STATION_PREFIX)) return;
    const x = o.userData as Record<string, unknown>;
    f.set(0, 0, -1).transformDirection(o.matrixWorld);
    out.push({
      name: o.name.slice(STATION_PREFIX.length),
      rowId: typeof x.wdi_station === 'string' ? x.wdi_station : null,
      foot: new Vector3().setFromMatrixPosition(o.matrixWorld),
      yaw: typeof x.wdi_face === 'number' ? (x.wdi_face * Math.PI) / 180 : Math.atan2(-f.x, -f.z),
    });
  });
  return out;
}

/** Whether a body (a 0.3 m capsule from `y + 0.35` to `y + 1.6`) at (x, y, z) is inside collision. */
export function blocked(c: Collider, x: number, y: number, z: number, r = 0.3): boolean {
  const seg = new Line3(new Vector3(x, y + 0.35, z), new Vector3(x, y + 1.6, z));
  return c.pushOut(seg, r).length() > 0.05;
}

/** The scene files, fetched on demand (the path is the workspace's: a glob cannot name a package). */
const SCENES = import.meta.glob<SceneFile>(
  ['../../../../packages/content/data/scenes/*.json', '!**/*.nav.json'],
  { import: 'default' },
);
export async function loadScene(id: string): Promise<SceneFile | null> {
  const key = Object.keys(SCENES).find((k) => k.endsWith(`/${id}.json`));
  return key ? SCENES[key]!() : null;
}

/** A prop by its id in any scene file (the dev hook's `?prop=`), with its scene's id; null when none has it. */
export async function findProp(propId: string): Promise<{ scene: string; prop: SceneProp } | null> {
  for (const load of Object.values(SCENES)) {
    const scene = await load();
    const prop = scene?.props?.find((p) => p.id === propId);
    if (prop) return { scene: scene.id, prop };
  }
  return null;
}

export interface PlaceInput {
  root: Object3D;
  collider: Collider;
  scene: SceneFile | null;
  /** The file's frame: `village` (64 x 48 around the origin) or `room` (its own size); null computes nothing. */
  frame: 'village' | 'room' | null;
  spawn: { position: Vector3; yaw: number } | null;
  /** How far from the game the player stands, by view; a view not loaded has no place. */
  stand: (view: string) => number | null;
}

/**
 * How far from a thing the player stands, by `stand` (a view's stand, null when not loaded): its lead's, else its first
 * recipe's that can be played; null when nothing there can be played.
 */
export const thingStand = (t: Thing, stand: (view: string) => number | null): number | null =>
  (t.game ? stand(t.game.view) : t.take ? TAKE_STAND : null) ??
  t.crafts?.map((g) => stand(g.view)).find((s) => s != null) ??
  null;
const standOf = (p: PlaceInput, t: Thing): number | null => thingStand(t, p.stand);

/** A prop whose open side has no room to stand (a mixer against a bench, an oven in a corner): the game at the first
 * of sixteen headings round it, nearest that side first, with free floor for the player at about the prop's level
 * (stepping out up to 1.5 m past furniture in front of it).
 * Null when it is boxed in, and the game falls back to the spawn. */
export function aroundProp(
  c: Collider,
  at: { x: number; z: number },
  refY: number,
  stand: number,
  away: { x: number; z: number },
): { at: Vector3; yaw: number } | null {
  const a0 = Math.atan2(away.z, away.x);
  for (let i = 0; i < 16; i++) {
    const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
    const d = { x: Math.cos(a), z: Math.sin(a) };
    let k = 0;
    while (k < 1.5 && blocked(c, at.x + d.x * k, refY + 0.3, at.z + d.z * k, 0.1)) k += 0.25;
    if (k >= 1.5) continue;
    // Furniture before the prop (a desk under the telegraph): the game steps out to its front.
    for (let e = 0; e <= 1.5; e += 0.25) {
      const gx = at.x + d.x * (k + e);
      const gz = at.z + d.z * (k + e);
      const ground = c.groundBelow(gx + d.x * stand, refY + 2, gz + d.z * stand, 5);
      if (ground === null || Math.abs(ground - refY) > 1.2) continue;
      if (blocked(c, gx + d.x * stand, ground, gz + d.z * stand)) continue;
      return { at: new Vector3(gx, ground, gz), yaw: yawFacing(d.x, d.z) };
    }
  }
  return null;
}

/** Stations whose own area is not built yet, set meanwhile in a built file of the same kind of place, on its open
 * ground, with their station models standing there. In the stable yard by the feed trough, a farrier's forge with its
 * anvil and grindstone (the smithy, `bp_smithy`, is not built); in the forest clearing by the woodpile, the charcoal
 * kiln of `bp_woods` and the head saw of the mill (`bp_mill`). By scene id; tiles in that scene's grid. */
export const WALK_PROPS: Record<string, (SceneProp & { model: string; size: number })[]> = {
  overworld: [
    { id: 'ov.walk_forge', kind: 'forge', x: 57, y: 13, model: 'smith_forge', size: 1.2 },
    { id: 'ov.anvil', kind: 'anvil', x: 55, y: 13, model: 'anvil', size: 0.8 },
    { id: 'ov.grindstone', kind: 'dressing', x: 56, y: 14, model: 'grindstone', size: 0.8 },
  ],
  forest: [
    { id: 'fo.walk_kiln', kind: 'kiln', x: 27, y: 26, model: 'brick_kiln', size: 1.3 },
    { id: 'fo.head_saw', kind: 'decor', x: 24, y: 25, model: 'sawhorse_log', size: 1.2 },
  ],
};
export const walkProp = (id: string) =>
  Object.values(WALK_PROPS)
    .flat()
    .find((q) => q.id === id);

/** Views that look out over open ground ahead of the player (the fishing line's water): set facing away from their prop's
 * wall, the player at the prop. */
const OPEN_VIEWS = new Set(['fishing']);
const viewOf = (t: object): string =>
  (t as { game?: { view?: string } | null }).game?.view ?? (t as { kind?: string }).kind ?? '';

/** Stations whose own area is not built yet, set meanwhile in a built file of the same kind of place, on its open
 * ground, with their station models standing there. In the stable yard by the feed trough, a farrier's forge with its
 * anvil and grindstone (the smithy, `bp_smithy`, is not built); in the forest clearing by the woodpile, the charcoal
 * kiln of `bp_woods` and the head saw of the mill (`bp_mill`). By scene id; tiles in that scene's grid. */
export const WALK_PROPS: Record<string, (SceneProp & { model: string; size: number })[]> = {
  overworld: [
    { id: 'ov.walk_forge', kind: 'forge', x: 57, y: 13, model: 'smith_forge', size: 1.2 },
    { id: 'ov.anvil', kind: 'anvil', x: 55, y: 13, model: 'anvil', size: 0.8 },
    { id: 'ov.grindstone', kind: 'dressing', x: 56, y: 14, model: 'grindstone', size: 0.8 },
  ],
  forest: [
    { id: 'fo.walk_kiln', kind: 'kiln', x: 27, y: 26, model: 'brick_kiln', size: 1.3 },
    { id: 'fo.head_saw', kind: 'decor', x: 24, y: 25, model: 'sawhorse_log', size: 1.2 },
  ],
};
export const walkProp = (id: string) =>
  Object.values(WALK_PROPS)
    .flat()
    .find((q) => q.id === id);

/** Every station of an open file, by the rule at the top. */
export function placeStations(p: PlaceInput): Placed[] {
  const out: Placed[] = [];
  const s =
    Number((p.root.userData as Record<string, unknown>).wdi_tile_m) ||
    (p.frame === 'room' ? ROOM_TILE_M : TILE_M);
  const props = [...(p.scene?.props ?? []), ...nodeProps(p.scene), ...(WALK_PROPS[p.scene?.id ?? ''] ?? [])];
  const empties = findStationEmpties(p.root);
  for (const e of empties) {
    const prop = props.find((q) => q.id.replace('.', '') === e.name);
    const st =
      e.rowId && ROWS[e.rowId]
        ? { game: stationGame(ROWS[e.rowId]!), take: null, label: ROWS[e.rowId]!.name }
        : prop
          ? thingOfProp(prop)
          : null;
    const stand = st && standOf(p, st);
    if (!st || stand == null) continue;
    const at = e.foot.clone().add(new Vector3(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)).multiplyScalar(stand));
    out.push({
      ...st,
      propId: prop?.id ?? e.name,
      at,
      yaw: e.yaw,
      source: 'empty',
    });
  }
  if (empties.length > 0 || !p.scene || !p.frame) return out;
  const { w, h } = p.frame === 'village' ? { w: 64, h: 48 } : p.scene.size;
  const refY = p.spawn?.position.y ?? 0;
  for (const prop of props) {
    // A station this build has no view for still leaves the chore at its prop (the oven stoke at the brick oven).
    const own = thingOfProp(prop);
    const st = own && standOf(p, own) == null && own.alt ? own.alt : own;
    const stand = st && standOf(p, st);
    if (!st || stand == null) continue;
    const c = tileToWorld(prop.x, prop.y, w, h, s);
    const away = awayFromWalls(p.scene.grid, prop.x, prop.y);
    // A prop on a wall tile: the game comes out of the wall to its face.
    let k = 0;
    while (k < 1.5 && blocked(p.collider, c.x + away.x * k, refY + 0.3, c.z + away.z * k, 0.1)) k += 0.25;
    // A prop on a wall tile: the game comes at least to the wall's inner face, not behind it.
    if (p.scene.grid[prop.y]?.[prop.x] === '#') k = Math.max(k, 0.3 * s);
    // A view that looks out over open ground (the fishing line's water): the player at the prop, the game ahead.
    const f = OPEN_VIEWS.has(viewOf(st)) ? -1 : 1;
    const gx = c.x + away.x * (k + (f < 0 ? 0.3 + stand : 0));
    const gz = c.z + away.z * (k + (f < 0 ? 0.3 + stand : 0));
    const px = gx + f * away.x * stand;
    const pz = gz + f * away.z * stand;
    const ground = p.collider.groundBelow(px, refY + 2, pz, 5);
    if (ground === null) continue; // no floor here: another section's prop
    const yaw = yawFacing(f * away.x, f * away.z);
    const round = blocked(p.collider, px, ground, pz) ? aroundProp(p.collider, c, refY, stand, away) : null;
    if (!blocked(p.collider, px, ground, pz)) {
      out.push({ ...st, propId: prop.id, at: new Vector3(gx, ground, gz), yaw, source: 'tile' });
    } else if (round) {
      out.push({ ...st, propId: prop.id, ...round, source: 'tile' });
    } else if (p.spawn && !out.some((o) => o.source === 'spawn')) {
      const si = standIn(p.spawn, stand);
      out.push({ ...st, propId: prop.id, ...si, source: 'spawn' });
    }
  }
  return out;
}
