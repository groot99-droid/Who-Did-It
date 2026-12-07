import { describe, expect, it } from 'vitest';
import { Phase } from '@wdi/shared';
import { MoveSender, STRAY, isWorldPhase, reconcile, sceneSize } from './self';

const still = { x: 0, z: 0, run: false };
const north = { x: 0, z: -1, run: false };

describe('input.move pacing (R13.4)', () => {
  it('sends at once on a change, then at its pace while moving', () => {
    const s = new MoveSender(50, 400);
    const first = s.next(0, north);
    expect(first).toMatchObject({ seq: 1, dx: 0, dy: -1, sprint: false, sneak: false });
    expect(s.next(20, north)).toBeNull();
    expect(s.next(50, north)?.seq).toBe(2);
  });

  it('keeps under the server rate even when the wish keeps changing', () => {
    const s = new MoveSender();
    expect(s.next(0, north)).not.toBeNull();
    expect(s.next(10, still)).toBeNull();
    expect(s.next(40, still)).not.toBeNull();
  });

  it('beats under the stale cut while still, and counts seq up', () => {
    const s = new MoveSender(50, 400);
    expect(s.next(0, still)?.seq).toBe(1);
    expect(s.next(200, still)).toBeNull();
    const beat = s.next(400, still);
    expect(beat?.seq).toBe(2);
  });

  it('sends sprint when the walker runs', () => {
    const s = new MoveSender();
    expect(s.next(0, { ...north, run: true })?.sprint).toBe(true);
  });
});

describe('reconciling with the seat', () => {
  const tileM = 1.5;
  it('leaves a small stray alone', () => {
    expect(reconcile({ x: 0, z: 0 }, { x: STRAY.ease * tileM * 0.9, z: 0 }, tileM, 1 / 60).kind).toBe('none');
  });

  it('eases a middling stray part of the way back', () => {
    const r = reconcile({ x: 0, z: 0 }, { x: tileM, z: 0 }, tileM, 1 / 60);
    expect(r.kind).toBe('ease');
    if (r.kind === 'ease') {
      expect(r.dx).toBeGreaterThan(0);
      expect(r.dx).toBeLessThan(tileM);
      expect(r.dz).toBe(0);
    }
  });

  it('sets the walker down on a far stray', () => {
    expect(reconcile({ x: 0, z: 0 }, { x: 0, z: 3 * tileM }, tileM, 1 / 60)).toEqual({
      kind: 'snap',
      x: 0,
      z: 3 * tileM,
    });
  });
});

describe('the world phases', () => {
  it('moves seats in play and not in the lobby or a meeting', () => {
    expect(isWorldPhase(Phase.day)).toBe(true);
    expect(isWorldPhase(Phase.night)).toBe(true);
    expect(isWorldPhase(Phase.lobby)).toBe(false);
    expect(isWorldPhase(Phase.meetingVote)).toBe(false);
  });
});

describe('the scene frames', () => {
  it('reads each scene size from its file', () => {
    expect(sceneSize('overworld')).toEqual({ w: 64, h: 48 });
    expect(sceneSize('tavern_bar')?.w).toBeGreaterThan(0);
    expect(sceneSize('nowhere')).toBeNull();
  });
});
