import minigames from '@wdi/content/data/minigames.json';
import type { MinigameKind } from '@wdi/shared/protocol';
import { stationOfProp } from './stations';

/** The station a widget draws (`minigames.json` `skin`, A151 (3)): its object and the pieces, one per step. */
export interface MiniSkin {
  station: string;
  pieces: readonly string[];
}

/** Each kind's own station, for a board no `minigames.json` row names (a test's, or a task before its row). */
export const DEFAULT_SKINS: Record<MinigameKind, MiniSkin> = {
  crates: { station: 'cart', pieces: ['crate'] },
  pour: { station: 'bowl', pieces: ['flour', 'water'] },
  slide: { station: 'cabinet', pieces: ['banneton'] },
  stoke: { station: 'oven', pieces: ['oak'] },
  tap: { station: 'door', pieces: ['knock'] },
  lockpick: { station: 'lock', pieces: ['pick'] },
  // GDD 3.35 (A620): the station kinds.
  dice: { station: 'table', pieces: ['die'] },
  cards: { station: 'baize', pieces: ['hand'] },
  darts: { station: 'board', pieces: ['dart'] },
  well: { station: 'well', pieces: ['coin'] },
  knead: { station: 'trough', pieces: ['dough'] },
  rake: { station: 'hearth', pieces: ['coal', 'timber'] },
  peel: { station: 'mouth', pieces: ['loaf'] },
  fishing: { station: 'water', pieces: ['float'] },
  measure: { station: 'scales', pieces: ['dram'] },
  bell: { station: 'belfry', pieces: ['rope'] },
  safe: { station: 'dial', pieces: ['wheel'] },
  cipher: { station: 'key', pieces: ['letter'] },
};

/** The skin of the row that plays `taskId`, or the kind's own. */
export function skinOf(taskId: string, kind: MinigameKind): MiniSkin {
  const row = Object.values(minigames.minigames).find((m) => m.task === taskId && m.kind === kind);
  // GDD 3.35: a station board's `taskId` is its prop; the row is the one that prop plays (`stations.ts`).
  const station = stationOfProp(taskId);
  return row?.skin ?? (station?.kind === kind ? station.skin : undefined) ?? DEFAULT_SKINS[kind];
}

/** The piece of step `i`: the skin's list, the last one repeating. */
export const pieceAt = (skin: MiniSkin, i: number): string =>
  skin.pieces[Math.min(i, skin.pieces.length - 1)]!;
