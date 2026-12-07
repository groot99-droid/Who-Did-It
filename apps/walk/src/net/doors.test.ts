import { describe, expect, it } from 'vitest';
import type { RefusalFrame } from '@wdi/shared';
import type { Match } from './client';
import { ASK_MS, Doors, doorAction, doorRefusal } from './doors';
import { sceneAreas } from './sceneAreas';

const index = {
  areas: {
    village_west: {
      scene: 'overworld',
      kind: 'section',
      portals: [
        { id: 'ovshop', portal_id: 'ov.shop', to: 'shop' },
        { id: 'seam_a_1', portal_id: 'seam_a_1', to: 'overworld', seam: 'west_east' },
        { id: 'loose', to: 'nowhere' },
      ],
    },
  },
};

/** A match that records what it sends and lets a test raise the server's messages. */
function fakeMatch() {
  const sent: [string, unknown][] = [];
  const fns = new Map<string, ((p: unknown) => void)[]>();
  const m = {
    send: (type: string, payload: unknown) => sent.push([type, payload]),
    on: (type: string, fn: (p: unknown) => void) => {
      fns.set(type, [...(fns.get(type) ?? []), fn]);
      return () => {};
    },
  };
  const raise = (type: string, p: unknown) => fns.get(type)?.forEach((fn) => fn(p));
  return { match: m as unknown as Match, sent, raise };
}

describe('doors in a match (R13.4)', () => {
  const area = sceneAreas(index)[0];

  it('asks the server for a door, crosses a seam itself, and takes no door the game lacks', () => {
    expect(doorAction(area, 'ovshop')).toEqual({ kind: 'server', portalId: 'ov.shop' });
    expect(doorAction(area, 'seam_a_1')).toEqual({ kind: 'seam' });
    expect(doorAction(area, 'loose')).toEqual({ kind: 'none' });
    expect(doorAction(undefined, 'ovshop')).toEqual({ kind: 'none' });
  });

  it('sends act.enterPortal once for a door reached twice in a moment', () => {
    let t = 0;
    const { match, sent } = fakeMatch();
    const doors = new Doors(
      match,
      () => {},
      () => t,
    );
    expect(doors.ask('ov.shop')).toBe(true);
    t = ASK_MS.again / 2;
    expect(doors.ask('ov.shop')).toBe(false);
    t = ASK_MS.again;
    expect(doors.ask('ov.shop')).toBe(true);
    expect(sent).toEqual([
      ['act.enterPortal', { portalId: 'ov.shop' }],
      ['act.enterPortal', { portalId: 'ov.shop' }],
    ]);
  });

  it("says why a door would not open, only for the door's answer", () => {
    let t = 0;
    const said: string[] = [];
    const { match, raise } = fakeMatch();
    const doors = new Doors(
      match,
      (s) => said.push(s),
      () => t,
    );
    const locked: RefusalFrame = { code: 0 as RefusalFrame['code'], msg: 'LOCKED', reason: 'LOCKED' };
    raise('error', locked);
    expect(said).toEqual([]);
    doors.ask('ov.shop');
    raise('error', locked);
    raise('error', locked);
    expect(said).toEqual(['Locked.']);
    doors.ask('ov.tavern');
    t = ASK_MS.answer + 1;
    raise('error', locked);
    expect(said).toHaveLength(1);
  });

  it("falls back to the server's message", () => {
    expect(doorRefusal({ code: 0 as RefusalFrame['code'], msg: 'odd' })).toBe('odd');
  });
});
