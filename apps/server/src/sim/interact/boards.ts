import { balance } from '@wdi/content';
import {
  S2C,
  TICK_RATE,
  checkMinigame,
  generateMinigame,
  type BoardKind,
  type MinigameKind,
  type MinigamePuzzle,
} from '@wdi/shared';
import {
  GATHER_RULES,
  breakRule,
  chop,
  dig,
  forage,
  pry,
  replay,
  saw,
  sharpen,
  type GatherKind,
  type Machine,
} from '@wdi/shared/rules/gather';
import type { PartyRoom } from '../../rooms/PartyRoom';
import { spentByWrong, tooFast } from '../anticheat';
import { isNpcSeat } from '../Npc';
import { type PlayerSim, simOf } from '../RoomSim';
import { clientOf } from '../seatIds';
import { reject } from '../World';
import type { GatherDeal } from './gatherRows';

/**
 * R13.3 (A629, GDD 3.36): the server deals and judges the gathering and crafting boards in place of the timed holds.
 * A human seat that starts a gather, an interact or a craft hold is dealt a board on a stream of its own keyed by seat
 * (`gather`, `craft`) and sent its public half; the hold stays as the mark that the seat is at work, so every cancel
 * of a hold (moving, letting go, a knockout, a crossing, a lost tool, the place taken by another seat) also closes the
 * board. The work is done only when a `minigame.result` solves the board: the hold's owner `settle`s it, checking
 * again that the work can be done and paying what it pays. A board lost (`minigames.anticheat.maxRetries` wrong
 * answers, a record faster than the clock, a cancel, or `minigames.gather.maxS` gone by) pays nothing, takes nothing
 * and wears nothing. NPC seats keep the timed hold (A629(2)).
 */

/** What a settled board put into the pockets, or null when the work could not be done (its owner said why). */
export type Paid = Array<{ item: string; qty: number }> | null;

/** The hold a board rides. */
export type BoardAction = 'gather' | 'interact' | 'craft';

interface OpenBoard {
  action: BoardAction;
  taskId: string;
  kind: BoardKind;
  /** A gathering board's solution and its step in seconds, or a crafting board's puzzle. */
  gather?: { kind: GatherKind; solution: unknown };
  puzzle?: MinigamePuzzle;
  startTick: number;
  wrong?: number;
  settle: () => Paid;
}

/** Open boards by seat, keyed by the match's `MatchSeeds` (a new object at every Start). */
const OPENS = new WeakMap<object, Map<string, OpenBoard>>();

function opensOf(room: PartyRoom): Map<string, OpenBoard> {
  let m = OPENS.get(room.seeds);
  if (!m) OPENS.set(room.seeds, (m = new Map()));
  return m;
}

/** Whether `seat` plays a board for its holds (a human seat), or keeps the timed hold (an NPC seat). */
export const dealsBoard = (room: PartyRoom, seat: string): boolean => !isNpcSeat(room, seat);

/** Whether `seat` has a board open on the hold `action` at `taskId`: its hold waits for the answer, not the clock. */
export function boardOpen(room: PartyRoom, seat: string, action: BoardAction, taskId: string): boolean {
  const open = opensOf(room).get(seat);
  return open !== undefined && open.action === action && open.taskId === taskId;
}

/** The board `seat` has open, for tests that answer it. */
export const openBoardOf = (room: PartyRoom, seat: string) => opensOf(room).get(seat);

function open(room: PartyRoom, seat: string, board: OpenBoard, pub: unknown): void {
  opensOf(room).set(seat, board);
  clientOf(room, seat)?.send(S2C.minigameStart, { taskId: board.taskId, kind: board.kind, public: pub });
}

/** Deals a gathering board on the hold `action` at `taskId`; `settle` does the work once it is solved. */
export function openGatherBoard(
  room: PartyRoom,
  seat: string,
  action: BoardAction,
  taskId: string,
  deal: GatherDeal,
  settle: () => Paid,
): void {
  const g = balance.minigames.gather;
  const board = GATHER_RULES[deal.kind].generate(1, room.seeds.get('gather', seat), g, deal);
  open(
    room,
    seat,
    {
      action,
      taskId,
      kind: deal.kind,
      gather: { kind: deal.kind, solution: board.solution },
      startTick: room.state.tick,
      settle,
    },
    board.public,
  );
}

/** Deals a crafting board (a chore board of `CRAFT_BOARDS`) at `level` on the craft hold of recipe `taskId`. */
export function openCraftBoard(
  room: PartyRoom,
  seat: string,
  taskId: string,
  kind: MinigameKind,
  level: number,
  settle: () => Paid,
): void {
  const puzzle = generateMinigame(kind, level, room.seeds.get('craft', seat), balance.minigames);
  open(
    room,
    seat,
    { action: 'craft', taskId, kind, puzzle, startTick: room.state.tick, settle },
    puzzle.public,
  );
}

const holdsIt = (p: PlayerSim | undefined, open: OpenBoard): boolean =>
  p?.hold?.action === open.action && p.hold.targetId === open.taskId;

function end(room: PartyRoom, seat: string, open: OpenBoard, won: boolean, line: string, paid?: Paid): void {
  clientOf(room, seat)?.send(S2C.minigameEnd, {
    taskId: open.taskId,
    kind: open.kind,
    done: true,
    won,
    ...(paid && paid.length > 0 && { items: paid }),
    line,
  });
}

/** Closes a board unpaid; its hold ends with it, so a fresh hold deals a fresh board. */
function lose(room: PartyRoom, seat: string, open: OpenBoard, line: string): void {
  opensOf(room).delete(seat);
  const p = simOf(room).players.get(seat);
  if (p && holdsIt(p, open)) p.hold = null;
  end(room, seat, open, false, line);
}

/** Each gathering game's machine, to replay a record and read the tick it finished on. */
const MACHINES: Record<GatherKind, (s: never) => Machine> = {
  chop: (s) => new chop.ChopMachine(s),
  break: (s) => new breakRule.BreakMachine(s),
  pry: (s) => new pry.PryMachine(s),
  saw: (s) => new saw.SawMachine(s),
  sharpen: (s) => new sharpen.SharpenMachine(s),
  forage: (s) => new forage.ForageMachine(s),
  dig: (s) => new dig.DigMachine(s),
};

/**
 * The seconds a gathering record takes to play: the tick its machine finished on, not its last press, since a board
 * such as the grindstone's runs on between presses.
 */
export function gatherSpanS(kind: GatherKind, solution: unknown, record: unknown): number {
  const s = solution as { dt: number; maxS: number };
  const m = MACHINES[kind](solution as never);
  replay(m, record, Math.round(s.maxS / s.dt));
  return m.tick * s.dt;
}

/** A record may claim no more than the board has been open plus `minigames.anticheat.graceS` (A630). */
function gatherTooFast(room: PartyRoom, open: OpenBoard, answer: unknown): boolean {
  const g = open.gather!;
  const openS = (room.state.tick - open.startTick) / TICK_RATE;
  return !(gatherSpanS(g.kind, g.solution, answer) <= openS + balance.minigames.anticheat.graceS);
}

/**
 * `minigame.result {taskId, answer}` for a gathering or crafting board (called by `handleMinigameResult` after the
 * station boards). Returns false when the seat has no such board open under that id, so other answers go on their way.
 */
export function handleBoardResult(room: PartyRoom, seat: string, payload: Record<string, unknown>): boolean {
  const open = opensOf(room).get(seat);
  if (!open || payload.taskId !== open.taskId) return false;
  const p = simOf(room).players.get(seat);
  if (!holdsIt(p, open)) {
    lose(room, seat, open, 'board.cancel');
    reject(room, seat, 'NOTHING_THERE');
    return true;
  }
  const { answer } = payload;
  const right = open.gather
    ? !gatherTooFast(room, open, answer) &&
      GATHER_RULES[open.gather.kind].check(open.gather.solution as never, answer)
    : !!open.puzzle &&
      !tooFast(room, { puzzle: open.puzzle, startTick: open.startTick }, answer) &&
      checkMinigame(open.puzzle, answer);
  if (!right) {
    if (spentByWrong(open)) lose(room, seat, open, 'board.lost');
    else reject(room, seat, 'BAD_REQUEST');
    return true;
  }
  opensOf(room).delete(seat);
  const paid = open.settle();
  if (p && holdsIt(p, open)) p.hold = null;
  end(room, seat, open, paid !== null, paid !== null ? 'board.clean' : 'board.lost', paid);
  return true;
}

/**
 * Step stage (from `runInteract`): a board whose hold was cancelled closes unpaid, and one still open
 * `minigames.gather.maxS` (plus a second of grace) after it was dealt is lost, its hold with it.
 */
export function runBoards(room: PartyRoom): void {
  const opens = opensOf(room);
  if (opens.size === 0) return;
  const limit = Math.round((balance.minigames.gather.maxS + 1) * TICK_RATE);
  for (const [seat, open] of [...opens]) {
    const p = simOf(room).players.get(seat);
    if (!p || p.dead || !room.state.players.has(seat) || !holdsIt(p, open))
      lose(room, seat, open, 'board.cancel');
    else if (room.state.tick - open.startTick > limit) lose(room, seat, open, 'board.late');
  }
}
