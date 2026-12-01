import items from '@wdi/content/data/items.json';
import { fill } from '../../ui/copy';
import { STATION_COPY as C, type StationCopyId } from '../../ui/copy/stations';
import type { MiniGameEnd } from './registry';

// GDD 3.35 (A620; UI.md 14.64): what a finished station board tells its seat, in one line. SHARED FILE.

const itemName = (id: string): string =>
  (items.items as Record<string, { name?: string } | undefined>)[id]?.name ?? id;

/** The line for the server's word on a board: its own line, then what was paid and pocketed. Empty for a step. */
export function endLine(end: MiniGameEnd): string {
  const parts: string[] = [];
  if (end.line !== undefined && end.line in C) parts.push(C[end.line as StationCopyId]);
  if (end.scrip) parts.push(fill(C['station.paid'], { n: end.scrip }));
  if (end.items?.length)
    parts.push(
      fill(C['station.got'], {
        what: end.items
          .map((i) => (i.qty > 1 ? `${i.qty} ${itemName(i.item)}` : itemName(i.item)))
          .join(', '),
      }),
    );
  return parts.join(' ');
}
