import type { RefusalFrame } from '@wdi/shared';
import type { Match } from './client';
import type { SceneArea } from './sceneAreas';

/**
 * R13.4 (A629): doors in a match. The server moves a seat between scenes (`act.enterPortal`, then a private
 * `sceneEnter` that `NetSelf` follows), so a door the walker reaches asks the server instead of travelling. A seam
 * (two sections of the village, or of the Undermere, that draw one server scene) is the walk's own crossing and is
 * still taken at once: the seat does not change scenes on the server.
 */

export type DoorAction = { kind: 'seam' } | { kind: 'server'; portalId: string } | { kind: 'none' };

/** What reaching a portal of an area does in a match. */
export function doorAction(area: SceneArea | undefined, viewerId: string): DoorAction {
  if (!area) return { kind: 'none' };
  if (area.seams.has(viewerId)) return { kind: 'seam' };
  const portalId = area.portalIds.get(viewerId);
  return portalId ? { kind: 'server', portalId } : { kind: 'none' };
}

/** The walk's words for the server's refusals of a door (`apps/server/src/sim/Portals.ts`). */
const DOOR_WORDS: Record<string, string> = {
  PHASE_CLOSED: 'Not now.',
  BUSY: 'Your hands are full right now.',
  NOTHING_THERE: 'There is nothing there.',
  TOO_FAR: 'Too far from the door. Step closer.',
  BOARDED: 'Boarded up. Not open yet.',
  LOCKED: 'Locked.',
  CURFEW: 'Locked for the night. Curfew keeps you out.',
  NO_WAY: 'There is no way through there.',
};

/** The line for a door's refusal: its own words, or the server's message. */
export const doorRefusal = (f: RefusalFrame): string => (f.reason && DOOR_WORDS[f.reason]) || f.msg;

/** How long after asking a refusal is read as the door's, and how soon a door may be asked again. */
export const ASK_MS = { answer: 2000, again: 800 } as const;

/** Asks the server for doors and says why one would not open. */
export class Doors {
  private askedAt = -Infinity;
  private asked = '';

  constructor(
    private readonly match: Match,
    say: (text: string) => void,
    private readonly now: () => number = () => performance.now(),
  ) {
    match.on('error', (f) => {
      if (this.asked && this.now() - this.askedAt <= ASK_MS.answer) {
        this.asked = '';
        say(doorRefusal(f));
      }
    });
    match.on('sceneEnter', () => (this.asked = ''));
  }

  /** Asks to go through `portalId`; false while the same door was asked a moment ago. */
  ask(portalId: string): boolean {
    const t = this.now();
    if (portalId === this.asked && t - this.askedAt < ASK_MS.again) return false;
    this.asked = portalId;
    this.askedAt = t;
    this.match.send('act.enterPortal', { portalId });
    return true;
  }
}
