import { describe, expect, it } from 'vitest';
import {
  BELL_REACH_PX,
  DOOR_REACH_PX,
  MOB_DEAD,
  ON_CLUE_PX,
  REPORT_REACH_PX,
  STATUS_GHOST,
  STATUS_TRANSIT,
  STRIKE_REACH_PX,
  aimOf,
  cardSlots,
  nearestHandle,
  pickTarget,
  promptWords,
  strikeTarget,
  tileCentre,
  type TargetWorld,
} from '../../src/net/act';

const me = { x: 1000, y: 1000 };
const world = (w: Partial<TargetWorld>): TargetWorld => ({
  bodies: [],
  clues: [],
  bell: null,
  portals: [],
  boarded: new Set(),
  ...w,
});

describe('pickTarget', () => {
  it('finds nothing out of reach', () => {
    const far = { x: me.x + Math.max(DOOR_REACH_PX, BELL_REACH_PX) + 5, y: me.y };
    expect(pickTarget(me, false, world({ portals: [{ id: 'p', ...far }], bell: far }))).toBeNull();
  });

  it('takes the nearest door, and says when it is boarded', () => {
    const w = world({
      portals: [
        { id: 'far', x: me.x + 80, y: me.y },
        { id: 'near', x: me.x + 20, y: me.y },
      ],
      boarded: new Set(['near']),
    });
    const t = pickTarget(me, false, w);
    expect(t).toMatchObject({ kind: 'door', id: 'near', boarded: true });
    expect(promptWords(t)).toBe('E · The door is boarded');
  });

  it('lets a body in reach win over a nearer bell and door', () => {
    const w = world({
      bodies: [{ id: 'b', x: me.x + REPORT_REACH_PX - 2, y: me.y, hidden: false }],
      bell: { x: me.x + 5, y: me.y },
      portals: [{ id: 'p', x: me.x + 3, y: me.y }],
    });
    expect(pickTarget(me, false, w)).toMatchObject({ kind: 'body', id: 'b' });
  });

  it('skips a hidden body and a claimed clue', () => {
    const w = world({
      bodies: [{ id: 'b', x: me.x, y: me.y, hidden: true }],
      clues: [{ id: 'c', x: me.x, y: me.y, claimed: true }],
    });
    expect(pickTarget(me, false, w)).toBeNull();
  });

  it('gives E to a clue you stand on over a body in reach', () => {
    const w = world({
      bodies: [{ id: 'b', x: me.x + 10, y: me.y, hidden: false }],
      clues: [{ id: 'c', x: me.x + ON_CLUE_PX - 2, y: me.y, claimed: false }],
    });
    expect(pickTarget(me, false, w)).toMatchObject({ kind: 'clue', id: 'c' });
  });

  it('keeps a body over a clue in reach that you do not stand on', () => {
    const w = world({
      bodies: [{ id: 'b', x: me.x + 40, y: me.y, hidden: false }],
      clues: [{ id: 'c', x: me.x + 30, y: me.y, claimed: false }],
    });
    expect(pickTarget(me, false, w)).toMatchObject({ kind: 'body' });
  });

  it('rings the bell in reach', () => {
    const t = pickTarget(me, false, world({ bell: { x: me.x, y: me.y + BELL_REACH_PX - 1 } }));
    expect(promptWords(t)).toBe('E · Ring the bell');
  });

  it('gives a ghost doors only', () => {
    const w = world({
      bodies: [{ id: 'b', x: me.x, y: me.y, hidden: false }],
      clues: [{ id: 'c', x: me.x, y: me.y, claimed: false }],
      bell: me,
      portals: [{ id: 'p', x: me.x + 30, y: me.y }],
    });
    expect(pickTarget(me, true, w)).toMatchObject({ kind: 'door', id: 'p' });
  });
});

describe('nearestHandle and strikeTarget', () => {
  const avatars = [
    { handle: 'self', x: me.x, y: me.y, statusBits: 0 },
    { handle: 'ghost', x: me.x + 5, y: me.y, statusBits: STATUS_GHOST },
    { handle: 'moving', x: me.x + 6, y: me.y, statusBits: STATUS_TRANSIT },
    { handle: 'near', x: me.x + 50, y: me.y, statusBits: 0 },
    { handle: 'far', x: me.x + 500, y: me.y, statusBits: 0 },
  ];

  it('skips yourself, ghosts and figures in transit', () => {
    expect(nearestHandle(avatars, 'self', me, 100)).toBe('near');
    expect(nearestHandle(avatars, 'self', me, 40)).toBeNull();
  });

  it('strikes an avatar before a creature, and never a dead creature', () => {
    const mobs = [
      { id: 'dead', x: me.x + 1, y: me.y, state: MOB_DEAD },
      { id: 'boar', x: me.x + 20, y: me.y, state: 0 },
    ];
    expect(strikeTarget(avatars, 'self', mobs, me)).toBe('near');
    const alone = avatars.filter((a) => a.handle === 'self');
    expect(strikeTarget(alone, 'self', mobs, me)).toBe('boar');
    expect(strikeTarget(alone, 'self', [mobs[0]!], me)).toBeNull();
    expect(STRIKE_REACH_PX).toBeGreaterThan(0);
  });
});

describe('the card', () => {
  it('puts the active abilities on Q, R and F and skips the passives', () => {
    const slots = cardSlots([{ id: 'inherit' }, { id: 'kill' }, { id: 'bandage' }]);
    expect(slots.map((s) => [s.key, s.id])).toEqual([
      ['KeyQ', 'kill'],
      ['KeyR', 'bandage'],
    ]);
  });

  it('aims a player ability at the nearest player and sends no hold from a slot', () => {
    expect(aimOf('kill')).toMatchObject({ kind: 'player' });
    expect(aimOf('inherit')).toBeNull();
    expect(aimOf('autopsy')).toBeNull();
    expect(aimOf('nope')).toBeNull();
  });

  it('stands a portal on its tile centre', () => {
    expect(tileCentre(0, 2)).toEqual({ x: 32, y: 160 });
  });
});
