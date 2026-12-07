import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { areaOfScene, sceneAreas } from './sceneAreas';
import { selfSeatId } from './selfSeat';
import { serverUrl } from './client';

const raw = JSON.parse(
  readFileSync(new URL('../../test/fixtures/areas/walk-index.json', import.meta.url), 'utf8'),
) as unknown;

describe('the areas of a server scene (R13.4)', () => {
  const areas = sceneAreas(raw);

  it("reads each area's scene, region and the portals' game ids", () => {
    const shop = areas.find((a) => a.id === 'room_shop')!;
    expect(shop.scene).toBe('shop');
    expect(shop.portalIds.get('shopdoor')).toBe('shop.door');
    // Plan-view y north is glTF -z.
    expect(areas.find((a) => a.id === 'village_east')!.region).toEqual([0, -20, 60, 20]);
  });

  it('picks the section a seat stands in, and nothing for a scene not built', () => {
    expect(areaOfScene(areas, 'overworld', 30, 0)?.id).toBe('village_east');
    expect(areaOfScene(areas, 'overworld', -30, 5)?.id).toBe('village_west');
    expect(areaOfScene(areas, 'overworld', -90, 0)?.id).toBe('village_west'); // nearest when outside every region
    expect(areaOfScene(areas, 'shop', 0, 0)?.id).toBe('room_shop');
    expect(areaOfScene(areas, 'widow_parlour', 0, 0)).toBeNull();
    expect(sceneAreas('nope')).toEqual([]);
  });
});

describe('the own seat and the server address', () => {
  it('reads the seat id from the private view, and the session id before it', () => {
    const players = (rows: Array<{ priv?: { seatId?: string } }>) => ({
      forEach: (cb: (p: { priv?: { seatId?: string } }) => void) => rows.forEach(cb),
    });
    expect(selfSeatId({ sessionId: 's1', state: { players: players([{}, {}]) } })).toBe('s1');
    expect(
      selfSeatId({ sessionId: 's1', state: { players: players([{}, { priv: { seatId: 'p3' } }]) } }),
    ).toBe('p3');
  });

  it('takes ?server= over the build address, without a trailing slash', () => {
    expect(serverUrl('?play&server=http://x:9/', 'http://y')).toBe('http://x:9');
    expect(serverUrl('', 'http://y/')).toBe('http://y');
    expect(serverUrl('', undefined)).toBe('http://localhost:2567');
  });
});
