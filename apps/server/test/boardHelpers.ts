import { C2S, RATE_LIMITS, TICK_RATE } from '@wdi/shared';
import type { PracticeRecord } from '@wdi/shared/rules/gather';
import { openBoardOf } from '../src/sim/interact/boards';
import { gatherSpanS } from '../src/sim/interact/gatherRows';
import { winRecord } from './gatherPlay';
import { type Human, type Party, advance, flush, queued } from './npcHelpers';

/**
 * Answers `h`'s open gathering board: with a winning record unless `record` is given, after waiting as long as the
 * record says (A630), less what the board has been open.
 */
export async function answerBoard(party: Party, h: Human, record?: PracticeRecord): Promise<void> {
  const open = openBoardOf(party.room, h.id);
  if (!open) throw new Error('no board open');
  advance(party, Math.ceil(TICK_RATE / RATE_LIMITS[C2S.minigameResult]!));
  const rec = record ?? winRecord(open.gather!.kind, open.gather!.solution);
  const spanS = gatherSpanS(open.gather!.kind, open.gather!.solution, rec);
  const need = Math.ceil(spanS * TICK_RATE) - (party.room.state.tick - open.startTick);
  if (need > 0) advance(party, need);
  await queued(party, h, C2S.minigameResult, { taskId: open.taskId, answer: rec });
  advance(party, 1);
  await flush(party);
}

/** Sends `record` to `h`'s open board at once, as fast as the message's rate allows (A630), without waiting it out. */
export async function answerNow(party: Party, h: Human, record: PracticeRecord): Promise<void> {
  const open = openBoardOf(party.room, h.id);
  if (!open) throw new Error('no board open');
  advance(party, Math.ceil(TICK_RATE / RATE_LIMITS[C2S.minigameResult]!));
  await queued(party, h, C2S.minigameResult, { taskId: open.taskId, answer: record });
  advance(party, 1);
  await flush(party);
}
