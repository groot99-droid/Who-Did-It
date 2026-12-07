import { TICK_RATE } from '@wdi/shared';
import { describe, expect, it } from 'vitest';
import { IDLE_RESEND_MS, Interp, MovePacer } from '../../src/net/drive';

const TICK_MS = 1000 / TICK_RATE;

describe('R13.4c: the eye blends the server samples', () => {
  it('is null before the first sample and clamps at the ends', () => {
    const i = new Interp();
    expect(i.at(0)).toBeNull();
    i.push({ t: 100, x: 10, y: 20 });
    i.push({ t: 150, x: 20, y: 40 });
    expect(i.at(0)).toEqual({ x: 10, y: 20 });
    expect(i.at(125)).toEqual({ x: 15, y: 30 });
    expect(i.at(999)).toEqual({ x: 20, y: 40 });
  });

  it('forgets the path on a jump', () => {
    const i = new Interp();
    i.push({ t: 0, x: 0, y: 0 });
    i.reset();
    i.push({ t: 10, x: 500, y: 500 });
    expect(i.at(5)).toEqual({ x: 500, y: 500 });
  });

  it('holds a still position rather than stacking samples of it', () => {
    const i = new Interp();
    i.push({ t: 0, x: 0, y: 0 });
    i.push({ t: 50, x: 64, y: 0 });
    for (let t = 100; t <= 1000; t += 50) i.push({ t, x: 64, y: 0 });
    expect(i.at(25)!.x).toBeCloseTo(32);
    expect(i.at(900)).toEqual({ x: 64, y: 0 });
  });
});

describe('R13.4c: the move pacer', () => {
  const walk = { dx: 0, dy: -1, sprint: false, sneak: false };
  const still = { dx: 0, dy: 0, sprint: false, sneak: false };

  it('sends a move every tick and no faster', () => {
    const p = new MovePacer();
    expect(p.take(0, walk)).toEqual(walk);
    expect(p.take(TICK_MS / 2, walk)).toBeNull();
    expect(p.take(TICK_MS, walk)).toEqual(walk);
  });

  it('sends a stop once, then repeats it slowly', () => {
    const p = new MovePacer();
    p.take(0, walk);
    expect(p.take(TICK_MS, still)).toEqual(still);
    expect(p.take(TICK_MS * 2, still)).toBeNull();
    expect(p.take(TICK_MS + IDLE_RESEND_MS, still)).toEqual(still);
  });
});

describe('R13.4c: moving again after standing', () => {
  it('starts the blend from the still position one tick back', () => {
    const i = new Interp();
    i.push({ t: 0, x: 0, y: 0 });
    i.push({ t: 5000, x: 64, y: 0 });
    expect(i.at(5000 - TICK_MS)).toEqual({ x: 0, y: 0 });
    expect(i.at(5000 - TICK_MS / 2)!.x).toBeCloseTo(32);
  });
});
