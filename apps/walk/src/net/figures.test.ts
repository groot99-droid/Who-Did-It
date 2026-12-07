import { describe, expect, it } from 'vitest';
import paletteJson from '@wdi/content/data/palette.json';
import { BIT, DELAY_MS, Figures, SNAP_PX, Track, avatarsOf, heightScale, lookColours } from './figures';

const VILLAGE = { w: 64, h: 48, tileM: 1.5 };

/** A stand-in for the room's state: Maps for the schema's collections. */
function state(
  avatars: Record<string, { lookOf: string; x: number; y: number; statusBits?: number }>,
  own = '',
) {
  const rows = new Map(
    Object.entries(avatars).map(([h, a]) => [h, { height: 1, yaw: 0, statusBits: 0, ...a }] as const),
  );
  return {
    scenes: new Map([['overworld', { avatars: rows }]]),
    players: new Map([
      ['me', { look: 'detective', priv: { avatar: own } }],
      ['s2', { look: 'doctor' }],
      ['s3', { look: '' }],
    ]),
  };
}

describe('a figure played back behind the server (R13.4)', () => {
  it('slides between two samples', () => {
    const t = new Track();
    t.push({ t: 0, x: 0, y: 0, yaw: 0 });
    t.push({ t: 100, x: 64, y: 0, yaw: 0 });
    expect(t.at(50)).toMatchObject({ x: 32, y: 0 });
    expect(t.at(-10)).toMatchObject({ x: 0 });
    expect(t.at(500)).toMatchObject({ x: 64 });
  });

  it('turns the short way round', () => {
    const t = new Track();
    t.push({ t: 0, x: 0, y: 0, yaw: 3 });
    t.push({ t: 100, x: 0, y: 1, yaw: -3 });
    const yaw = t.at(50)!.yaw;
    expect(Math.abs(yaw)).toBeGreaterThan(3);
  });

  it('sets a figure down after a jump instead of sliding it', () => {
    const t = new Track();
    t.push({ t: 0, x: 0, y: 0, yaw: 0 });
    t.push({ t: 100, x: SNAP_PX * 2, y: 0, yaw: 0 });
    expect(t.at(50)).toMatchObject({ x: SNAP_PX * 2 });
  });
});

describe('the figures of a scene', () => {
  it('reads every avatar but the own', () => {
    const rows = avatarsOf(
      state({ a: { lookOf: 's2', x: 0, y: 0 }, mine: { lookOf: 'me', x: 0, y: 0 } }, 'mine'),
      'me',
    );
    expect([...rows.keys()]).toEqual(['a']);
  });

  it('wears the look of lookOf, bone and fog without one, and scales by height', () => {
    const c = paletteJson.colors as Record<string, string>;
    expect(lookColours('detective')).toEqual({ body: c.fog, head: c.ink });
    expect(lookColours('')).toEqual({ body: c.bone, head: c.fog });
    expect(heightScale(0)).toBeLessThan(heightScale(2));
  });

  it('adds, moves, marks ghosts and drops figures with the view', () => {
    const f = new Figures();
    const flat = () => 0;
    f.update(
      state({ a: { lookOf: 's2', x: 32, y: 32 }, b: { lookOf: 's3', x: 96, y: 32, statusBits: BIT.ghost } }),
      'me',
      VILLAGE,
      0,
      flat,
    );
    expect(f.count).toBe(2);
    const a = f.debug().find((d) => d.handle === 'a')!;
    expect(a.look).toBe('doctor');
    expect(a.at[0]).toBeCloseTo((0.5 - 32) * 1.5);
    expect(f.debug().find((d) => d.handle === 'b')!.ghost).toBe(true);
    f.update(state({ a: { lookOf: 's2', x: 96, y: 32 } }), 'me', VILLAGE, 100, flat);
    f.update(state({ a: { lookOf: 's2', x: 96, y: 32 } }), 'me', VILLAGE, 100 + DELAY_MS, flat);
    expect(f.count).toBe(1);
    expect(f.debug()[0]!.at[0]).toBeCloseTo((1.5 - 32) * 1.5);
    f.update(state({}), 'me', VILLAGE, 400, flat);
    expect(f.count).toBe(0);
  });

  it('draws nothing while the walker is not in the seat scene', () => {
    const f = new Figures();
    f.update(state({ a: { lookOf: 's2', x: 0, y: 0 } }), 'me', null, 0, () => 0);
    expect(f.count).toBe(0);
  });
});
