// Everything the walk lets a player practise at a place (DECISIONS A623, A624): a station game, a chore's board, and
// what a chore's source hands over. A `Game` is dealt and judged through `@wdi/shared` only; the walk pays nothing.
import itemsJson from '@wdi/content/data/items.json';
import minigamesJson from '@wdi/content/data/minigames.json';
import tasksJson from '@wdi/content/data/tasks.json';
import {
  STATION_KINDS,
  STATION_MODE,
  checkMinigame,
  generateMinigame,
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
  /** The result card's line on what the 2.5D game would give. */
  pay(): string;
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

/** A row's game by id, for the dev hook: a station row, or a chore's board played alone (no tool asked). */
export function boardGame(id: string): Game | null {
  const row = STATION_ROWS[id];
  if (row) return stationGame(row);
  const b = BOARD_ROWS[id];
  const task = b && TASKS[b.task];
  if (!b || !task) return null;
  const { needs: _alone, ...game } = choreGame(task, b);
  return game;
}
