import {
  C2S,
  RATE_LIMITS,
  TICK_RATE,
  stokeSucceeds,
  tapMarkerAt,
  type CratesPublic,
  type PourPublic,
  type SlidePublic,
  type StokePublic,
  type TapPublic,
} from '@wdi/shared';
import type { PracticeRecord } from '@wdi/shared/rules/gather';
import { openBoardOf } from '../src/sim/interact/boards';
import { gatherSpanS } from '../src/sim/interact/gatherRows';
import { winRecord } from './gatherPlay';
import { type Human, type Party, advance, flush, queued } from './npcHelpers';
import { playTicks } from './playHelpers';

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

/** A right answer to a crafting board (the `CRAFT_BOARDS` kinds), read off its public half. */
export function solveCraft(kind: string, pub: unknown): unknown {
  if (kind === 'crates') {
    const p = pub as CratesPublic;
    return { placed: p.steps, stop: p.bandStart + p.bandFrac / 2 };
  }
  if (kind === 'pour') {
    const p = pub as PourPublic;
    return { holdsS: p.bands.map((b) => (b + p.bandFrac / 2) / p.ratePerS) };
  }
  if (kind === 'slide') return { slots: (pub as SlidePublic).order };
  if (kind === 'stoke') {
    // Tap whenever the heat has cooled below the band's middle, and stop at the first tap that holds it there.
    const s = pub as StokePublic;
    const taps: number[] = [];
    const mid = s.bandStart + s.bandFrac / 2;
    let heat = 0;
    for (let t = 0; t < 40 && !stokeSucceeds(s, taps); t += 0.05) {
      heat = Math.max(0, heat - s.ratePerS * 0.05);
      if (heat < mid - s.stokePerTap / 2) {
        taps.push(Math.round(t * 1000) / 1000);
        heat = Math.min(1, heat + s.stokePerTap);
      }
    }
    return { taps };
  }
  if (kind === 'tap') {
    const p = pub as TapPublic;
    const taps: number[] = [];
    let t = 0;
    for (const band of p.bands) {
      for (t += 0.05; ; t += 0.01) {
        const m = tapMarkerAt(t, p.periodS);
        if (m >= band + 0.02 && m <= band + p.bandFrac - 0.02) break;
      }
      taps.push(Math.round(t * 1000) / 1000);
    }
    return { taps };
  }
  throw new Error(`no solver for ${kind}`);
}

/** Answers `h`'s open crafting board, rightly unless `answer` is given, after waiting as long as the record says. */
export async function answerCraft(party: Party, h: Human, answer?: unknown): Promise<void> {
  const open = openBoardOf(party.room, h.id);
  if (!open?.puzzle) throw new Error('no crafting board open');
  const { kind, public: pub } = open.puzzle;
  const a = answer ?? solveCraft(kind, pub);
  advance(party, Math.ceil(TICK_RATE / RATE_LIMITS[C2S.minigameResult]!));
  const need = playTicks(kind, pub, a, open.puzzle.solution) - (party.room.state.tick - open.startTick);
  if (need > 0) advance(party, need);
  await queued(party, h, C2S.minigameResult, { taskId: open.taskId, answer: a });
  advance(party, 1);
  await flush(party);
}
