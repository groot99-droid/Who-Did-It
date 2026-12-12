// A station game's phases in the walk (DECISIONS A623), pure: idle, play, result. Nothing here is paid or sent: the
// walk has no server, and the result card only says what the 2.5D game would give.
import { STATION_MODE, checkStation, stationOutcome, type StationKind } from '@wdi/shared/rules';
import balanceJson from '@wdi/content/data/balance.json';

/** A `minigames.json` `stations` row, the fields the walk reads. */
export interface StationRow {
  id: string;
  kind: string;
  name: string;
  difficulty: number;
  stake?: number;
  payoutMult?: number;
  oneRound?: boolean;
  /** A one-round board's time (GDD 3.35): unanswered past it, the board is lost. */
  boardS?: number;
  reward?: Record<string, unknown>;
  /** What a miss does instead of the base (the haggle's dearer stalls). */
  miss?: Record<string, unknown>;
}

export type Phase = 'idle' | 'play' | 'result';

/** What a flow plays (`games.ts` `Game`), the fields the flow reads. */
export interface Playable {
  id: string;
  sameOnLoss: boolean;
}

export interface Flow {
  phase: Phase;
  game: Playable | null;
  level: number;
  seed: number;
  /** Null until a board is judged. */
  won: boolean | null;
}

export const IDLE: Flow = { phase: 'idle', game: null, level: 1, seed: 0, won: null };

export const begin = (game: Playable, level: number, seed: number): Flow => ({
  phase: 'play',
  game,
  level: Math.max(1, Math.min(5, Math.round(level))),
  seed: seed >>> 0,
  won: null,
});

export const end = (f: Flow, won: boolean): Flow => (f.phase === 'play' ? { ...f, phase: 'result', won } : f);

/**
 * Play again: a lost board the game deals again as it was (a skill station that is not one round, GDD 3.35; a chore's
 * board) keeps its seed; anything else is new.
 */
export function again(f: Flow): Flow {
  if (f.phase !== 'result' || !f.game) return f;
  const same = f.won === false && f.game.sameOnLoss;
  return {
    ...f,
    phase: 'play',
    won: null,
    seed: same ? f.seed : Math.imul(f.seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0,
  };
}

export const leave = (): Flow => IDLE;

/** Judges a finished record through the shared rules only: `checkStation`, or a served kind's `stationOutcome`. */
export function judge(kind: StationKind, solution: unknown, record: unknown): boolean {
  if (STATION_MODE[kind] === 'skill') return checkStation(kind, solution, record);
  const moves = (record as { moves?: unknown } | null)?.moves;
  const step = Array.isArray(moves) ? stationOutcome(kind, solution, moves as number[]) : null;
  return step !== null && step.done && step.payoutMult > 1;
}

/** `wakeLoaf` -> `wake loaf`. */
const words = (id: string): string => id.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

const ST = (
  balanceJson as unknown as {
    minigames: { stations: { haggleWinMult: number; haggleLoseMult: number; temperBonusUses: number } };
  }
).minigames.stations;
/** What a row's effect does in the 2.5D game (GDD 3.35), after "a win" or "a miss". */
const EFFECT_WORDS: Record<string, string> = {
  haggleDown: `makes every stall ask you ${ST.haggleWinMult} of its price until the day ends`,
  haggleUp: `makes it ${ST.haggleLoseMult} of its price`,
  temperTools: `makes your worn tools whole, each with ${ST.temperBonusUses} spare uses`,
};

/** What a win would give in the 2.5D game, in plain words, from the row (and a wager's bases). */
export function payWords(row: StationRow, wager?: { payoutWin: number }): string {
  if (row.stake && row.payoutMult)
    return `In the 2.5D game a ${row.stake} Scrip stake pays ${row.stake * row.payoutMult} Scrip.`;
  const r = row.reward ?? {};
  const effect = typeof r.effect === 'string' ? EFFECT_WORDS[r.effect] : undefined;
  if (effect) {
    const miss = typeof row.miss?.effect === 'string' ? EFFECT_WORDS[row.miss.effect] : undefined;
    return `In the 2.5D game a win ${effect}${miss ? `; a miss ${miss}` : ''}.`;
  }
  const parts: string[] = [];
  if (typeof r.scrip === 'number') parts.push(`${r.scrip} Scrip`);
  if (typeof r.faith === 'number') parts.push(`${r.faith} Faith`);
  for (const d of (r.drops as { item: string; qty?: number[] }[] | undefined) ?? []) {
    const w = words(d.item);
    const q = d.qty?.[0] ?? 1;
    const many = w.endsWith('s') ? w : `${w}s`;
    parts.push(q > 1 ? `${q} ${many}` : w.endsWith('s') ? w : `a ${w}`);
  }
  if (typeof r.loot === 'string') parts.push(`a draw from the ${words(r.loot)} loot`);
  if (parts.length > 0) return `In the 2.5D game a win gives ${parts.join(' and ')}.`;
  if (wager) return `In the 2.5D game a win pays ${wager.payoutWin} times the stake.`;
  return 'In the 2.5D game this is played for Scrip.';
}
