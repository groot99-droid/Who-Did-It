import { balance } from '@wdi/content';
import { TICK_RATE, recordSpanS, type MinigameKind, type MinigamePuzzle } from '@wdi/shared';

/**
 * R13.1 (A630): the ticks a test waits before it sends `answer`, so the record claims no more than the board has been
 * open, as a hand that played it would: the record's own span, or the kind's `minS` for a record with no time.
 * `solution` defaults to the board the client was sent, which holds every field the span reads.
 */
export function playTicks(kind: string, pub: unknown, answer: unknown, solution: unknown = pub): number {
  const puzzle = { kind: kind as MinigameKind, public: pub, solution } as MinigamePuzzle;
  const span =
    recordSpanS(puzzle, answer) ?? (balance.minigames.anticheat.minS as Record<string, number>)[kind] ?? 0;
  return Math.ceil(span * TICK_RATE);
}
