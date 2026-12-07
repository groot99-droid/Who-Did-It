// Crafting as a skill game (DECISIONS A624, GDD 3.36), moved from the walk in R13.2 (A629). A recipe made at its
// station plays one of the chore boards: the station's class picks the board and its dress, and the recipe's hold sets
// the level. The table below is the one place the mapping lives; the GDD names the rule, not these rows. A hand recipe
// (made in the crafting grid, at no place) has no board.
import type { MinigameKind } from '../protocol/index';

/** A `recipes.json` row, the fields a crafting board reads. `craftS` is the hold at the station, in seconds. */
export interface CraftRecipe {
  id: string;
  out: string;
  qty: number;
  in: { item: string; qty: number }[];
  station: string | null;
  craftS: number;
}

/** Each station class's board and dress (the dress ids are the board views' `DRESS` rows). Approved A626. */
export const CRAFT_BOARDS: Readonly<Record<string, { view: MinigameKind; dress: string }>> = {
  basin: { view: 'pour', dress: 'craftBasin' },
  doughMixer: { view: 'pour', dress: 'craftDoughMixer' },
  oven: { view: 'stoke', dress: 'craftOven' },
  brickOven: { view: 'stoke', dress: 'craftBrickOven' },
  kiln: { view: 'stoke', dress: 'craftKiln' },
  forge: { view: 'stoke', dress: 'craftForge' },
  proofingCabinet: { view: 'slide', dress: 'craftProofingCabinet' },
  coldShelves: { view: 'crates', dress: 'craftColdShelves' },
  anvil: { view: 'tap', dress: 'craftAnvil' },
};

/** The level a recipe deals: one for every two seconds of its hold, rounded up, from 1 to 3. */
export const craftLevel = (craftS: number): number => Math.max(1, Math.min(3, Math.ceil(craftS / 2)));

/** A station recipe's board, or null for a hand recipe or a station with no board. */
export const craftBoardOf = (r: CraftRecipe): { view: MinigameKind; dress: string } | null =>
  (r.station && CRAFT_BOARDS[r.station]) || null;
