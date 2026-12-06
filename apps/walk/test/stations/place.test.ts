import { describe, expect, it } from 'vitest';
import { Box3, Object3D, Vector3, type Line3 } from 'three';
import type { Collider } from '../../src/physics/collider';
import { TASKS, boardOfTask } from '../../src/stations/games';
import {
  awayFromWalls,
  findStationEmpties,
  pick,
  placeStations,
  thingOfProp,
  standIn,
  tileToWorld,
  yawFacing,
  type SceneFile,
} from '../../src/stations/place';

/** A floor at y = 0 inside |x|, |z| < `half`, with a solid block where `solid` says. */
function collider(half: number, solid: (x: number, z: number) => boolean = () => false): Collider {
  return {
    bounds: new Box3(),
    groundBelow: (x, _y, z) => (Math.abs(x) < half && Math.abs(z) < half ? 0 : null),
    pushOut: (seg: Line3) => (solid(seg.start.x, seg.start.z) ? new Vector3(1, 0, 0) : new Vector3()),
  };
}

const room: SceneFile = {
  id: 'tavern_bar',
  size: { w: 6, h: 4 },
  grid: ['######', '#....#', '#....#', '######'],
  props: [{ id: 'tb.dartboard', kind: 'dartboard', x: 2, y: 0 }],
};

describe('station placement', () => {
  it('uses the builders tile frame', () => {
    expect(tileToWorld(32, 24, 64, 48)).toEqual({ x: 0.75, z: 0.75 });
    expect(tileToWorld(0, 0, 64, 48)).toEqual({ x: -47.25, z: -35.25 });
    expect(tileToWorld(2, 0, 6, 4, 1)).toEqual({ x: -0.5, z: -1.5 });
  });

  it('turns away from the walls', () => {
    const top = awayFromWalls(room.grid, 2, 0);
    expect(top.x).toBeCloseTo(0);
    expect(top.z).toBeCloseTo(1);
    const corner = awayFromWalls(room.grid, 1, 1);
    expect(corner.x).toBeCloseTo(Math.SQRT1_2);
    expect(corner.z).toBeCloseTo(Math.SQRT1_2);
    expect(awayFromWalls(['...', '...', '...'], 1, 1)).toEqual({ x: 0, z: 1 });
    expect(yawFacing(0, 1)).toBe(0);
    expect(yawFacing(1, 0)).toBeCloseTo(Math.PI / 2);
  });

  it('finds the row a prop opens', () => {
    const board = thingOfProp({ id: 'tb.dartboard', kind: 'dartboard' });
    expect(board).toMatchObject({ label: 'Throw darts', game: { view: 'darts' } });
    // The letter is delivered at the dartboard too (GDD 3.35): the chore rides along as the alternative.
    expect(board?.alt).toMatchObject({ label: 'Deliver a letter', game: { id: 'letterTap', view: 'tap' } });
    expect(thingOfProp({ id: 'xx.chair', kind: 'chair' })).toBeNull();
  });

  it('finds a chore at its target and its tool at its source', () => {
    expect(thingOfProp({ id: 'ov.lantern_2', kind: 'lantern' })).toMatchObject({
      label: 'Light the lanterns',
      take: null,
      game: { id: 'lanternPour', view: 'pour', needs: { item: 'oil' } },
    });
    expect(thingOfProp({ id: 'tk.oil_barrel', kind: 'barrel' })).toMatchObject({
      label: 'Take Oil',
      game: null,
      take: { item: 'oil' },
    });
  });

  it('every chore with a board and a tool: its board at each target, its tool at its source', () => {
    for (const [id, t] of Object.entries(TASKS)) {
      const board = boardOfTask(id);
      if (!board || !t.tool) continue;
      for (const x of t.targets ?? []) {
        const there = thingOfProp({ id: x.prop, kind: '' })!;
        expect(pick(there, t.tool).game, `${id} at ${x.prop}`).toMatchObject({
          id: board.id,
          needs: { item: t.tool },
        });
      }
      const src = thingOfProp({ id: t.source!.prop, kind: 'taskSource' })!;
      const took = [pick(src, null), pick(src, pick(src, null).take!.item)];
      expect(
        took.map((s) => s.take?.item),
        id,
      ).toContain(t.tool);
    }
    // Shutter the windows (a co-op task) is not offered (A624).
    expect(boardOfTask('shutterWindows')).toBeUndefined();
    expect(thingOfProp({ id: 'tb.shutters', kind: 'window' })).toBeNull();
  });

  it('a prop of two chores: the pump fixes with the wrench, else gives the bucket; the woodpile swaps its tools', () => {
    const pump = thingOfProp({ id: 'ov.pump', kind: 'pump' })!;
    expect(pick(pump, null).take?.item).toBe('bucket');
    expect(pick(pump, 'wrench').game?.id).toBe('pumpSlide');
    const wood = thingOfProp({ id: 'fo.planks', kind: 'taskSource' })!;
    expect(pick(wood, null).take?.item).toBe('planks');
    expect(pick(wood, 'planks').take?.item).toBe('timber');
    expect(pick(wood, 'timber').take?.item).toBe('planks');
  });

  it('puts the stand-in one metre ahead of a spawn', () => {
    const s = standIn({ position: new Vector3(0, 0, -4), yaw: 0 }, 2);
    expect(s.at.toArray()).toEqual([0, 0, -7]);
    expect(s.yaw).toBe(0);
  });

  const base = { root: new Object3D(), scene: room, frame: 'room' as const, spawn: null, stand: () => 2 };

  it('places a wall prop out of the wall, the player on the floor', () => {
    // A file that names 1.5 m tiles: the wall row is z < -1.5, the dartboard's tile centre is z = -2.25.
    const root = Object.assign(new Object3D(), { userData: { wdi_tile_m: 1.5 } });
    const [p] = placeStations({ ...base, root, collider: collider(10, (_x, z) => z < -1.5) });
    expect(p).toMatchObject({ source: 'tile', propId: 'tb.dartboard', game: { view: 'darts' }, yaw: 0 });
    expect(p!.at.x).toBeCloseTo(-0.75);
    expect(p!.at.z).toBeCloseTo(-1.5);
  });

  it('reads a room that names no tile at the room builder tiles, a metre each', () => {
    // The dartboard's tile centre is (-0.5, -1.5); the wall ends at z = -1.
    const [p] = placeStations({ ...base, collider: collider(10, (_x, z) => z < -1) });
    expect(p).toMatchObject({ source: 'tile', propId: 'tb.dartboard' });
    expect(p!.at.x).toBeCloseTo(-0.5);
    expect(p!.at.z).toBeCloseTo(-1);
  });

  it('looks round a prop whose open side has no room to stand, before the spawn', () => {
    // Straight out from the wall the player would stand at z = 1, inside a bench (z > 0.6).
    const spawn = { position: new Vector3(5, 0, 5), yaw: 0 };
    const [p] = placeStations({ ...base, spawn, collider: collider(10, (_x, z) => z < -1 || z > 0.6) });
    expect(p).toMatchObject({ source: 'tile', propId: 'tb.dartboard' });
    expect(p!.yaw).not.toBe(0);
    expect(p!.at.z).toBeGreaterThan(-1.5);
  });

  it('sets a station whose area is not built in a built file of its kind (the kiln in the forest)', () => {
    const forest: SceneFile = {
      id: 'forest',
      size: { w: 40, h: 30 },
      grid: Array(30).fill('.'.repeat(40)),
      props: [],
    };
    const root = Object.assign(new Object3D(), { userData: { wdi_tile_m: 1.5 } });
    const placed = placeStations({ ...base, root, scene: forest, collider: collider(100) });
    expect(placed.map((q) => q.propId)).toContain('fo.walk_kiln');
  });

  it('drops a prop with no floor, and stands in at the spawn when the place is blocked', () => {
    expect(placeStations({ ...base, collider: collider(0.1) })).toEqual([]);
    const spawn = { position: new Vector3(5, 0, 5), yaw: 0 };
    const [p] = placeStations({ ...base, spawn, collider: collider(10, () => true) });
    expect(p).toMatchObject({ source: 'spawn' });
    expect(p!.at.toArray()).toEqual([5, 0, 2]);
  });

  it('prefers Station_ empties', () => {
    const root = new Object3D();
    const e = new Object3D();
    e.name = 'Station_tbdartboard';
    e.position.set(1, 0, 2);
    e.userData = { wdi_face: 90 };
    root.add(e);
    expect(findStationEmpties(root)[0]).toMatchObject({ name: 'tbdartboard', rowId: null });
    const [p] = placeStations({ ...base, root, collider: collider(10) });
    expect(p).toMatchObject({ source: 'empty', propId: 'tb.dartboard', game: { view: 'darts' } });
    expect(p!.yaw).toBeCloseTo(Math.PI / 2);
    // The game lies `stand` metres along the empty's facing (90 degrees: -X).
    expect(p!.at.x).toBeCloseTo(-1);
    expect(p!.at.z).toBeCloseTo(2);
  });
});
