import { items, type Interaction, type Mode, type Resource } from '@wdi/content';
import type { GatherKind, GatherRow } from '@wdi/shared/rules/gather';

/**
 * R13.3 (A629, GDD 3.36): which gathering game a hold deals, and from what row. The mapping is the walk's practice
 * mapping (`apps/walk/src/practice/games.ts`), read from what the server actually runs: the mode it picked for the
 * tools the seat holds, the tier of the tool that does the work, and the hold the seat would have waited. A row this
 * gives no game (a node of logs, a mode of no gather verb) keeps the timed hold.
 */

/** A gathering board's kind and the row it is dealt from. */
export interface GatherDeal extends GatherRow {
  kind: GatherKind;
}

/** The hand saw stands on the saw horse; every other saw is the mill's head saw. */
const HAND_SAW_TARGETS: ReadonlySet<string> = new Set(['sawHorse']);
/** The hand nodes that are foraged (the others are chopped, broken or dug by their tool). */
const FORAGED: ReadonlySet<string> = new Set(['herb', 'berries', 'mushroom', 'resin']);

/** The gathering game of a mode of the logic table, or null. */
export function kindOfMode(it: Interaction, mode: Mode): GatherKind | null {
  if (it.status !== 'live' || !['stock', 'craft', 'sharpen'].includes(it.handler)) return null;
  if (it.verb === 'saw') return 'saw';
  if (it.verb === 'sharpen') return 'sharpen';
  const tag = mode.tool?.tag;
  if (tag === 'cut') return 'chop';
  if (tag === 'break' || (!mode.tool && it.verb === 'break')) return 'break';
  if (tag === 'pry') return 'pry';
  return null;
}

/** The tier `tool` carries for the mode's tag (the plainest tool held does the work), else the mode's own tier. */
const tierOf = (mode: Mode, tool: string | null): number =>
  (mode.tool && tool !== null ? items.items[tool]?.tool?.[mode.tool.tag] : undefined) ?? mode.tool?.tier ?? 1;

/** The board of an interaction's chosen mode, run with `tool` (null for bare hands), or null for a timed hold. */
export function rowOfMode(it: Interaction, mode: Mode, tool: string | null): GatherDeal | null {
  const kind = kindOfMode(it, mode);
  if (!kind) return null;
  const variant =
    kind === 'saw'
      ? HAND_SAW_TARGETS.has(it.target)
        ? 'hand'
        : 'head'
      : kind === 'break'
        ? mode.tool
          ? 'pickaxe'
          : 'hands'
        : (mode.tool?.tag ?? 'none');
  return { kind, holdS: mode.holdS ?? 0, variant, tier: tierOf(mode, tool), yield: 1 };
}

/**
 * The board of a resource node, or null for a timed hold. `holdS` is the hold the seat would wait (the `fastTool`
 * hold when it holds that tool) and `tier` that tool's tier, 1 for bare hands.
 */
export function rowOfResource(r: Resource, holdS: number, tier: number): GatherDeal | null {
  const tag = r.tool ? 'spade' : r.fastTool?.tag;
  const kind: GatherKind | null =
    tag === 'spade'
      ? 'dig'
      : tag === 'cut'
        ? 'chop'
        : tag === 'break'
          ? 'break'
          : FORAGED.has(r.id)
            ? 'forage'
            : null;
  if (!kind) return null;
  return { kind, holdS, variant: kind === 'break' ? 'pickaxe' : (tag ?? 'hands'), tier, yield: r.yield };
}
