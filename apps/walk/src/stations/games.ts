// Everything the walk lets a player practise at a place (DECISIONS A623, A624): a station game, a chore's board, and
// what a chore's source hands over. A `Game` is dealt and judged through `@wdi/shared` only; the walk pays nothing.
import economyJson from '@wdi/content/data/economy.json';
import interactionsJson from '@wdi/content/data/interactions.json';
import itemsJson from '@wdi/content/data/items.json';
import minigamesJson from '@wdi/content/data/minigames.json';
import tasksJson from '@wdi/content/data/tasks.json';
import {
  STATION_KINDS,
  STATION_MODE,
  checkMinigame,
  generateMinigame,
  lockpickOutcome,
  type LockpickPublic,
  type MinigameBases,
  type Rng,
  type StationKind,
} from '@wdi/shared/rules';
import balanceJson from '@wdi/content/data/balance.json';
import type { MinigameKind } from '@wdi/shared/protocol';
import { judge, payWords, type StationRow } from './flow';

export const BASES = (balanceJson as unknown as { minigames: MinigameBases }).minigames;

/** A `minigames.json` `minigames` row: a chore's board. */
export interface BoardRow {
  id: string;
  kind: string;
  task: string;
  difficulty: number;
}
/** A `tasks.json` row, the fields the walk reads. */
export interface TaskRow {
  id: string;
  name: string;
  kind: string;
  tool?: string;
  toolQty?: number;
  source?: { scene: string; prop: string };
  targets?: { scene: string; prop: string }[];
  effect?: string;
}

const MG = minigamesJson as unknown as {
  stations: Record<string, StationRow>;
  minigames: Record<string, BoardRow>;
};
export const STATION_ROWS = MG.stations;
export const BOARD_ROWS = MG.minigames;
export const TASKS = (tasksJson as unknown as { tasks: Record<string, TaskRow> }).tasks;
const ITEMS = (itemsJson as unknown as { items: Record<string, { name: string }> }).items;
export const itemName = (id: string): string => ITEMS[id]?.name ?? id;

/** One thing to play at a place. `view` names the 3D view module (a station kind or a board kind). */
export interface Game {
  id: string;
  view: string;
  /** What the prompt says ("Throw darts", "Light the lanterns"). */
  label: string;
  /** The view's `DRESS` row; the game's id when absent. */
  dress?: string;
  /** The level a place deals when nothing asks for another. */
  difficulty: number;
  deal(level: number, rng: Rng): { public: unknown; solution: unknown };
  judge(solution: unknown, record: unknown): boolean;
  /** Whether a lost board is dealt again as it was (GDD 3.35: a skill station that is not one round). */
  sameOnLoss: boolean;
  /** The result card's line on what the 2.5D game would give, from how the board ended. */
  pay(won: boolean, record: unknown, solution: unknown): string;
  /** The result card's heading; "Won" or "Lost" when absent. */
  title?(won: boolean, record: unknown, solution: unknown): string;
  /** The card's first words; "Practice: nothing is paid here." when absent. */
  practice?: string;
  /** A one-round board's time in seconds of play: unfinished past it, the board is lost (GDD 3.27, 3.35). */
  limitS?: number;
  /** A chore's tool: the target refuses without it in the pocket, and takes it when the board is won. */
  needs?: { item: string; fail: string };
}

const isStation = (k: string): k is StationKind => (STATION_KINDS as readonly string[]).includes(k);

/** A station row's game (`minigames.json` `stations`), whatever its kind. */
export function stationGame(row: StationRow, label = row.name): Game {
  if (isStation(row.kind)) {
    const kind = row.kind;
    const wager = BASES[kind] as { payoutWin?: number } | undefined;
    return {
      id: row.id,
      view: kind,
      label,
      difficulty: row.difficulty,
      deal: (level, rng) => generateMinigame(kind, level, rng, BASES),
      judge: (s, r) => judge(kind, s, r),
      sameOnLoss: STATION_MODE[kind] === 'skill' && !row.oneRound,
      pay: () => payWords(row, wager?.payoutWin ? { payoutWin: wager.payoutWin } : undefined),
    };
  }
  const kind = row.kind as MinigameKind;
  return {
    id: row.id,
    view: kind,
    label,
    difficulty: row.difficulty,
    deal: (level, rng) => generateMinigame(kind, level, rng, BASES),
    judge: (s, r) => checkMinigame({ kind, public: null, solution: s }, r),
    sameOnLoss: !row.oneRound,
    pay: () => payWords(row),
    ...(row.boardS ? { limitS: row.boardS } : {}),
  };
}

/** A chore's game at its target: the task's board, which wants the task's tool. */
export function choreGame(task: TaskRow, board: BoardRow): Game {
  const kind = board.kind as MinigameKind;
  const tool = task.tool;
  return {
    id: board.id,
    view: kind,
    label: task.name,
    difficulty: board.difficulty,
    deal: (level, rng) => generateMinigame(kind, level, rng, BASES),
    judge: (s, r) => checkMinigame({ kind, public: null, solution: s }, r),
    sameOnLoss: true,
    pay: () => 'In the 2.5D game this is a village task: done, it moves the task bar.',
    ...(tool
      ? { needs: { item: tool, fail: `You need ${itemName(tool)} for this. ${task.effect ?? ''}`.trim() } }
      : {}),
  };
}

/** The board of a task, if it has one. */
export const boardOfTask = (taskId: string): BoardRow | undefined =>
  Object.values(BOARD_ROWS).find((b) => b.task === taskId);

/** A chore's source: taking its tool into the pocket. */
export interface Take {
  item: string;
  label: string;
}
export const takeOf = (task: TaskRow): Take | null =>
  task.tool ? { item: task.tool, label: `Take ${itemName(task.tool)}` } : null;

type InterMode = { minigame?: string | null; holdS?: number; fineChance?: number };
const INTER = (
  interactionsJson as unknown as {
    interactions: Record<string, { label: string; handler: string; modes: InterMode[] }>;
  }
).interactions;
const JAIL = (
  balanceJson as unknown as {
    jail: {
      gym: { difficulty: number; damage: number };
      yard: { difficulty: number; boardS: number; purse: number; maxHpLoss: number; maxHpFloor: number };
      scrub: { difficulty: number; wage: number };
    };
  }
).jail;
const LOOT_TIER = (balanceJson as unknown as { minigames: { stations: { lootTier: number } } }).minigames
  .stations.lootTier;
const FINE = (economyJson as unknown as { trespassFine: number }).trespassFine;

/** The jail's three games (GDD 3.27): their `interactions.json` minigame id, board kind, level and words. */
const JAIL_GAMES: Record<string, { view: MinigameKind; difficulty: number; limitS?: number; pay: string }> = {
  jailGym: {
    view: 'tap',
    difficulty: JAIL.gym.difficulty,
    pay: `a workout adds ${JAIL.gym.damage} to your fist and slingshot damage for the rest of the match (a second adds nothing).`,
  },
  jailYard: {
    view: 'crates',
    difficulty: JAIL.yard.difficulty,
    limitS: JAIL.yard.boardS,
    pay:
      `a win inside ${JAIL.yard.boardS} s takes ${JAIL.yard.purse} Scrip from the town; a loss, or a slow answer, ` +
      `takes ${JAIL.yard.maxHpLoss} off your maximum health for the match, never under ${JAIL.yard.maxHpFloor}.`,
  },
  jailScrub: {
    view: 'pour',
    difficulty: JAIL.scrub.difficulty,
    pay: `scrubbing pays a wage of ${JAIL.scrub.wage} Scrip.`,
  },
};
/** The interaction that plays each jail game, for its label. */
const labelOf = (minigame: string): string =>
  Object.values(INTER).find((i) => i.modes.some((m) => m.minigame === minigame))?.label ?? minigame;

/** A jail game (GDD 3.27). In practice nobody is jailed: the card says what the cell's board would do. */
export function jailGame(id: string): Game | null {
  const j = JAIL_GAMES[id];
  if (!j) return null;
  const kind = j.view;
  return {
    id,
    view: kind,
    label: labelOf(id),
    difficulty: j.difficulty,
    deal: (level, rng) => generateMinigame(kind, level, rng, BASES),
    judge: (s, r) => checkMinigame({ kind, public: null, solution: s }, r),
    // A jail board is spent when it opens (GDD 3.27): another is a new one.
    sameOnLoss: false,
    pay: () => `In the 2.5D game this is played in the county jail, once a day: ${j.pay}`,
    ...(j.limitS ? { limitS: j.limitS } : {}),
  };
}

/** The pick's interactions (GDD 3.29, 3.35): a locked door, or a locked container. */
export const LOCK_GAMES = ['pickLock', 'pickContainer'] as const;
const outcomeOf = (solution: unknown, record: unknown) =>
  lockpickOutcome(solution as LockpickPublic, (record as { trace?: unknown } | null)?.trace);

/** The lock pick at a locked door (`pickLock`) or a locked container (`pickContainer`), a tier 1 lock by default. */
export function lockGame(id: (typeof LOCK_GAMES)[number]): Game {
  const fine = INTER[id]?.modes[0]?.fineChance;
  const opened =
    id === 'pickLock'
      ? `the lock would stand open for everyone, a Scratches clue at it${
          fine ? `, with a ${Math.round(fine * 100)}% chance of a ${FINE} Scrip fine for trespass` : ''
        }.`
      : `the chest would open and give you one draw from its loot table at tier ${LOOT_TIER} (theft), and leave a Scratches clue.`;
  return {
    id,
    view: 'lockpick',
    label: INTER[id]?.label ?? 'Pick the lock',
    difficulty: 1,
    deal: (level, rng) => generateMinigame('lockpick', level, rng, BASES),
    judge: (s, r) => checkMinigame({ kind: 'lockpick', public: null, solution: s }, r),
    // A lock's pins are dealt once a match and kept (GDD 3.29): the same lock again.
    sameOnLoss: true,
    title: (won, r, s) => (won ? 'Opened' : outcomeOf(s, r) === 'snap' ? 'Snapped' : 'Still locked'),
    pay(won, r, s) {
      if (won) return `In the 2.5D game a Lockpicks does this: ${opened}`;
      if (outcomeOf(s, r) === 'snap')
        return 'In the 2.5D game the pick would snap and one Lockpicks be spent; the lock stays shut.';
      return 'In the 2.5D game the lock stays shut until every pin is set.';
    },
  };
}

/** How long a search is held (`interactions.json` `searchContainer`, GDD 3.14). */
export const SEARCH_HOLD_S = INTER.searchContainer?.modes[0]?.holdS ?? 0;
/** Searching an open container: a hold with a ring. Nothing is taken in practice. */
export function searchGame(): Game {
  return {
    id: 'searchContainer',
    view: 'search',
    label: INTER.searchContainer?.label ?? 'Search',
    difficulty: 1,
    deal: () => ({ public: { holdS: SEARCH_HOLD_S }, solution: { holdS: SEARCH_HOLD_S } }),
    judge: (s, r) => Number((r as { heldS?: unknown } | null)?.heldS) >= (s as { holdS: number }).holdS,
    sameOnLoss: true,
    title: () => 'Searched',
    practice: 'Practice: taken, nothing.',
    pay: () =>
      'In the 2.5D game a search gives what the container holds, drawn from its loot table, to you alone; the scene sees only that it was searched.',
  };
}

/**
 * A row's game by id, for the dev hook: a station row, a chore's board played alone (no tool asked), a jail game, the
 * lock pick (`lockpick` is the door's) or a search.
 */
export function boardGame(id: string): Game | null {
  const row = STATION_ROWS[id];
  if (row) return stationGame(row);
  if (JAIL_GAMES[id]) return jailGame(id);
  if (id === 'lockpick' || id === 'pickLock') return lockGame('pickLock');
  if (id === 'pickContainer') return lockGame('pickContainer');
  if (id === 'searchContainer' || id === 'search') return searchGame();
  const b = BOARD_ROWS[id];
  const task = b && TASKS[b.task];
  if (!b || !task) return null;
  const { needs: _alone, ...game } = choreGame(task, b);
  return game;
}
