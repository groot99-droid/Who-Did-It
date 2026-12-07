import { describe, expect, it } from 'vitest';
import { parseIndex, type IndexArea, type WalkIndex } from '../../src/areas';
import { areaForSeat } from '../../src/net/follow';

const area = (id: string, scene: string, spawns: Array<[string, number, number]>): IndexArea => ({
  id,
  file: `walk-${id}.glb`,
  bytes: 1,
  sha256: '',
  kind: scene === 'overworld' ? 'village' : 'room',
  scene,
  name: id,
  portals: [],
  spawns: spawns.map(([sid, x, z]) => ({
    id: sid,
    label: sid,
    name: sid,
    group: '',
    picker: true,
    position: [x, 0, z] as [number, number, number],
  })),
});

const index = {
  areas: [
    area('village_square', 'overworld', [['overworld_well', -0.75, -1.05]]),
    area('village_west_woods', 'overworld', [['overworld_widow', -40, -5]]),
    area('room_bakery', 'bakery', [['bakery_door', -0.5, 3.65]]),
  ],
} as unknown as WalkIndex;

describe('R13.4d: the area that holds your seat', () => {
  it('is the one area of a scene that has one', () => {
    expect(areaForSeat(index, 'bakery', 99, 99)?.id).toBe('room_bakery');
  });

  it('is the village section with the nearest spawn', () => {
    expect(areaForSeat(index, 'overworld', 2, 0)?.id).toBe('village_square');
    expect(areaForSeat(index, 'overworld', -35, -4)?.id).toBe('village_west_woods');
  });

  it('is null for a scene with no file', () => {
    expect(areaForSeat(index, 'manor_hall', 0, 0)).toBeNull();
  });

  it('reads spawn positions from the index, and leaves them out when they are not three numbers', () => {
    const parsed = parseIndex({
      format: 1,
      start: 'a_x',
      areas: {
        a: {
          file: 'walk-a.glb',
          kind: 'room',
          scene: 'a',
          spawns: [
            { id: 'a_x', position: [1, 2, 3] },
            { id: 'a_y', position: [1, 'b', 3] },
          ],
        },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const [x, y] = parsed.index.areas[0]!.spawns;
    expect(x!.position).toEqual([1, 2, 3]);
    expect(y!.position).toBeUndefined();
  });
});
