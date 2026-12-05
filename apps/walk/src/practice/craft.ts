// Crafting in the walk, as practice (DECISIONS A624, GDD 3.36). A recipe made at its station plays one of the chore
// boards, with its inputs given: the station's class picks the board and its dress, and the recipe's hold sets the
// level. The table below is the one place the mapping lives; the GDD names the rule, not these rows. A hand recipe
// (made in the crafting grid, at no place) is left out.
import interactionsJson from '@wdi/content/data/interactions.json';
import recipesJson from '@wdi/content/data/recipes.json';
import { checkMinigame, generateMinigame } from '@wdi/shared/rules';
import type { MinigameKind } from '@wdi/shared/protocol';
import { BASES, itemName, type Game } from '../stations/games';

/** A `recipes.json` row, the fields the walk reads. `craftS` is the hold at the station, in seconds. */
export interface RecipeRow {
  id: string;
  out: string;
  qty: number;
  in: { item: string; qty: number }[];
  station: string | null;
  craftS: number;
}
export const RECIPES = (recipesJson as unknown as { recipes: Record<string, RecipeRow> }).recipes;

type Match = { ids?: string[]; kinds?: string[]; stems?: string[] };
const CLASSES = (interactionsJson as unknown as { classes: Record<string, { name: string; match: Match }> })
  .classes;

/** Each station class's board and dress (the dress ids are the board views' `DRESS` rows). _Proposed_ (A624 (a)). */
export const CRAFT_BOARDS: Record<string, { view: MinigameKind; dress: string }> = {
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
export const craftLevel = (r: RecipeRow): number => Math.max(1, Math.min(3, Math.ceil(r.craftS / 2)));

/** The station's name in words ("brick oven"). */
const stationWords = (cls: string): string => (CLASSES[cls]?.name ?? cls).toLowerCase();

const inputWords = (r: RecipeRow): string => r.in.map((x) => `${x.qty} ${itemName(x.item)}`).join(' and ');

/** A station recipe's game, or null for a hand recipe or a station with no board. */
export function craftGame(r: RecipeRow): Game | null {
  const b = r.station ? CRAFT_BOARDS[r.station] : undefined;
  if (!b || !r.station) return null;
  const at = stationWords(r.station);
  const out = itemName(r.out);
  return {
    id: r.id,
    view: b.view,
    dress: b.dress,
    label: `Make ${out}`,
    difficulty: craftLevel(r),
    deal: (level, rng) => generateMinigame(b.view, level, rng, BASES),
    judge: (s, rec) => checkMinigame({ kind: b.view, public: null, solution: s }, rec),
    sameOnLoss: true,
    pay: () =>
      `In the 2.5D game this is a ${r.craftS} s hold at the ${at} that makes ${out}, from ${inputWords(r)} (given here).`,
  };
}

/** Whether a prop is of a station class (as `interactions.json` classes match props). */
function propIs(cls: string, prop: { id: string; kind: string }): boolean {
  const m = CLASSES[cls]?.match;
  return !!m && (!!m.ids?.includes(prop.id) || !!m.kinds?.includes(prop.kind));
}

/** Every recipe made at a prop, in `recipes.json` order. */
export function craftsOfProp(prop: { id: string; kind: string }): Game[] {
  const out: Game[] = [];
  for (const r of Object.values(RECIPES))
    if (r.station && propIs(r.station, prop)) {
      const g = craftGame(r);
      if (g) out.push(g);
    }
  return out;
}

/** A recipe's game by id, for the dev hook `?craft=`. */
export const craftById = (id: string): Game | null => (RECIPES[id] ? craftGame(RECIPES[id]!) : null);
