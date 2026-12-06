import { balance } from '@wdi/content';
import { TICK_RATE, isServedKind, recordSpanS, type MinigamePuzzle } from '@wdi/shared';
import type { PartyRoom } from '../rooms/PartyRoom';

/**
 * R13.1 (A630, GDD 3.35 "Anti-cheat"): no hand is faster than the clock. A record may claim at most the seconds its
 * board has been open plus `graceS` (the network's lag); a board whose record carries no time is not answered before
 * its `minS`. A served board (dice, cards, the well) turns up its secret move by move and is not held here. The
 * caller treats a record that fails this as a wrong answer.
 */
export function tooFast(
  room: PartyRoom,
  open: { puzzle: MinigamePuzzle; startTick: number },
  answer: unknown,
): boolean {
  const kind = open.puzzle.kind;
  if (isServedKind(kind)) return false;
  const b = balance.minigames.anticheat;
  const openS = (room.state.tick - open.startTick) / TICK_RATE;
  const span = recordSpanS(open.puzzle, answer);
  if (span !== null) return span > openS + b.graceS;
  const least = (b.minS as Record<string, number>)[kind];
  return least !== undefined && openS < least;
}

/**
 * Counts a wrong answer to an open board (A630). True at the `maxRetries`-th: the caller then closes the board as a
 * failure, and a fresh hold deals a new one, so a board cannot be answered at random until something sticks.
 */
export function spentByWrong(open: { wrong?: number }): boolean {
  open.wrong = (open.wrong ?? 0) + 1;
  return open.wrong >= balance.minigames.anticheat.maxRetries;
}
