import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import { Figures, readFigures, tintOf } from '../../src/net/figures';

const map = <T>(entries: Record<string, T>) => ({
  forEach: (cb: (v: T, k: string) => void) => Object.entries(entries).forEach(([k, v]) => cb(v, k)),
});

const state = {
  players: map({
    s1: { id: 's1', look: 'vicar', priv: { avatar: 'h1' } },
    s2: { id: 's2', look: 'baker' },
  }),
  scenes: map({
    overworld: {
      avatars: map({
        h1: { lookOf: 's1', x: 0, y: 0, yaw: 0 },
        h2: { lookOf: 's2', x: 64, y: 128, yaw: Math.PI / 2 },
        h3: { lookOf: 'npc9', x: 32, y: 32, yaw: 0 },
      }),
      mobs: map({ w1: { id: 'w1', kind: 'wolf', x: 10, y: 10, yaw: 0 } }),
    },
  }),
};

describe('R13.4e: the others in your scene', () => {
  it('reads every avatar but your own, with its look, and every mob', () => {
    const f = readFigures(state);
    expect(f.map((x) => [x.key, x.kind, x.look])).toEqual([
      ['a:h2', 'avatar', 'baker'],
      ['a:h3', 'avatar', 'villager'],
      ['m:w1', 'mob', 'wolf'],
    ]);
  });

  it('gives one look one colour', () => {
    expect(tintOf('baker').getHex()).toBe(tintOf('baker').getHex());
    expect(tintOf('baker').getHex()).not.toBe(tintOf('vicar').getHex());
  });

  it('places figures through the frame, faces them, and drops the ones that left', () => {
    const parent = new Group();
    const figs = new Figures(parent);
    const frame = { w: 64, h: 48, tileM: 1.5 };
    const snaps = readFigures(state);
    figs.update(1000, snaps, frame, () => 0.25);
    expect(figs.count).toBe(3);
    const baker = parent.getObjectByName('Figure_a:h2')!;
    expect(baker.position.x).toBeCloseTo((1 - 32) * 1.5);
    expect(baker.position.z).toBeCloseTo((2 - 24) * 1.5);
    expect(baker.position.y).toBe(0.25);
    expect(baker.rotation.y).toBeCloseTo(-Math.PI / 2); // facing east
    figs.update(1100, snaps.slice(0, 1), frame, () => 0);
    expect(figs.count).toBe(1);
    figs.update(1200, snaps, null, () => 0);
    expect(figs.count).toBe(0);
  });
});
