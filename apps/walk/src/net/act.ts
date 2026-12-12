// R13.4h (docs/round13/walk-match.md): what your keys do in a match, in the game's own frame (pixels), so the server's
// reach checks and these agree. The rules are the 2.5D client's (`apps/client/src/scenes/World.ts` `updateTarget`,
// `useAbility`, `strikeKey`; GDD 3.4, 3.7, 3.17, 3.22), read from the same data: E acts on the nearest thing in
// reach, Q, R and F fire the card's active abilities, X strikes.
import { TILE_PX } from '@wdi/shared';
import abilitiesJson from '@wdi/content/data/abilities.json';
import balance from '@wdi/content/data/balance.json';

interface AbilityDef {
  kind: string;
  name: string;
  target?: string;
  rangeTiles?: number;
}
const ABILITIES = (abilitiesJson as unknown as { abilities: Record<string, AbilityDef> }).abilities;

/** The figure bits a target skips (`apps/client/src/view/animIds.ts` `StatusBit`): in transit, a ghost. */
export const STATUS_TRANSIT = 1;
export const STATUS_GHOST = 4;

export const DOOR_REACH_PX = balance.doors.reachTiles * TILE_PX;
export const REPORT_REACH_PX = (ABILITIES.report?.rangeTiles ?? 1.5) * TILE_PX;
export const BELL_REACH_PX = (ABILITIES.bell?.rangeTiles ?? 1.5) * TILE_PX;
export const COLLECT_REACH_PX = DOOR_REACH_PX;
/** A body in reach keeps E unless you stand on a clue (A579). */
export const ON_CLUE_PX = TILE_PX / 3;
/** The fists' reach (GDD 3.22, `abilities.json` `strike`), and the slack a player-aimed ability allows (World.ts). */
const TARGET_SLACK_TILES = 1;
export const STRIKE_REACH_PX = ((ABILITIES.strike?.rangeTiles ?? 1) + TARGET_SLACK_TILES) * TILE_PX;
/** A dead creature's wire state (`apps/client/src/view/m5bFrames.ts` `MobWireState`): no target. */
export const MOB_DEAD = 4;

export interface Point {
  x: number;
  y: number;
}
export type Target =
  | { kind: 'body'; id: string; x: number; y: number }
  | { kind: 'clue'; id: string; x: number; y: number }
  | { kind: 'bell'; x: number; y: number }
  | { kind: 'door'; id: string; x: number; y: number; boarded: boolean }
  /** R13.4k: a figure to inspect, by its avatar handle, when nothing else is in reach (World.ts `updateTarget`). */
  | { kind: 'seat'; id: string; x: number; y: number };

export interface TargetWorld {
  bodies: Array<{ id: string; x: number; y: number; hidden: boolean }>;
  clues: Array<{ id: string; x: number; y: number; claimed: boolean }>;
  bell: Point | null;
  portals: Array<{ id: string; x: number; y: number }>;
  /** Door ids whose state is closed (boarded). */
  boarded: ReadonlySet<string>;
}

/**
 * The nearest thing E acts on, or null. A ghost gets doors only. A body in reach wins over everything but a clue you
 * stand on; a tie keeps the earlier kind: body, clue, bell, door.
 */
export function pickTarget(me: Point, ghost: boolean, w: TargetWorld): Target | null {
  let best = Infinity;
  let out: Target | null = null;
  const consider = (t: Target, reach: number) => {
    const d = Math.hypot(me.x - t.x, me.y - t.y);
    if (d <= reach && d < best - 1) {
      best = d;
      out = t;
    }
  };
  let bodyInReach = false;
  if (!ghost) {
    for (const b of w.bodies)
      if (!b.hidden) consider({ kind: 'body', id: b.id, x: b.x, y: b.y }, REPORT_REACH_PX);
    bodyInReach = best !== Infinity;
    if (bodyInReach) best = ON_CLUE_PX + 1;
    const clueReach = bodyInReach ? ON_CLUE_PX : COLLECT_REACH_PX;
    for (const c of w.clues) if (!c.claimed) consider({ kind: 'clue', id: c.id, x: c.x, y: c.y }, clueReach);
    if (w.bell && !bodyInReach) consider({ kind: 'bell', x: w.bell.x, y: w.bell.y }, BELL_REACH_PX);
  }
  if (!bodyInReach)
    for (const p of w.portals)
      consider({ kind: 'door', id: p.id, x: p.x, y: p.y, boarded: w.boarded.has(p.id) }, DOOR_REACH_PX);
  return out;
}

export function promptWords(t: Target | null): string | null {
  if (t === null) return null;
  switch (t.kind) {
    case 'body':
      return 'E · Report the body';
    case 'clue':
      return 'Hold E · Collect the clue';
    case 'bell':
      return 'E · Ring the bell';
    case 'door':
      return t.boarded ? 'E · The door is boarded' : 'E · Go through';
    case 'seat':
      return 'E · Inspect';
  }
}

export interface Avatar {
  handle: string;
  x: number;
  y: number;
  statusBits: number;
}

/** The handle of the avatar nearest `me` within `reachPx`, never your own, one in transit or a ghost. */
export function nearestHandle(
  avatars: readonly Avatar[],
  self: string,
  me: Point,
  reachPx: number,
): string | null {
  let best: string | null = null;
  let bestD = reachPx;
  for (const a of avatars) {
    if (a.handle === self || (a.statusBits & (STATUS_TRANSIT | STATUS_GHOST)) !== 0) continue;
    const d = Math.hypot(a.x - me.x, a.y - me.y);
    if (d <= bestD) {
      bestD = d;
      best = a.handle;
    }
  }
  return best;
}

/** What X strikes: the nearest other avatar in reach (a handle), else the nearest living creature (its id). */
export function strikeTarget(
  avatars: readonly Avatar[],
  self: string,
  mobs: readonly { id: string; x: number; y: number; state: number }[],
  me: Point,
): string | null {
  const near = nearestHandle(avatars, self, me, STRIKE_REACH_PX);
  if (near !== null) return near;
  let best: string | null = null;
  let bestD = STRIKE_REACH_PX;
  for (const m of mobs) {
    if (m.state === MOB_DEAD) continue;
    const d = Math.hypot(m.x - me.x, m.y - me.y);
    if (d <= bestD) {
      bestD = d;
      best = m.id;
    }
  }
  return best;
}

export const SLOT_KEYS = ['KeyQ', 'KeyR', 'KeyF'] as const;

/** The card's slots (rolecards.md 3.2): its abilities that are not passive, in card order, on Q, R and F. */
export function cardSlots(
  abilities: readonly { id: string }[],
): Array<{ key: string; id: string; name: string }> {
  const out: Array<{ key: string; id: string; name: string }> = [];
  for (const a of abilities) {
    const def = ABILITIES[a.id];
    if (!def || def.kind === 'passive') continue;
    if (out.length >= SLOT_KEYS.length) break;
    out.push({ key: SLOT_KEYS[out.length]!, id: a.id, name: def.name });
  }
  return out;
}

/** How an ability is aimed: at the nearest player (with its reach in px), at a seat picked from a list, or not at all. */
export type Aim = { kind: 'player'; reachPx: number } | { kind: 'seat' } | { kind: 'none' } | null;

/** Only an active ability goes out from a slot; a hold goes through E (World.ts `useAbility`). */
export function aimOf(id: string): Aim {
  const def = ABILITIES[id];
  if (!def || def.kind !== 'active') return null;
  if (def.target === 'seat') return { kind: 'seat' };
  if (def.target === 'player')
    return {
      kind: 'player',
      reachPx: ((def.rangeTiles ?? balance.doors.reachTiles) + TARGET_SLACK_TILES) * TILE_PX,
    };
  return { kind: 'none' };
}

/** The centre of a scene-file tile, in pixels: where a portal or a prop stands (`sceneMap.ts`). */
export const tileCentre = (x: number, y: number): Point => ({
  x: (x + 0.5) * TILE_PX,
  y: (y + 0.5) * TILE_PX,
});
