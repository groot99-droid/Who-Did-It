// R13.4k (docs/round13/walk-match.md): what the walk shows of an inspect (GDD 3.22 "Inspect", UI.md 14.33), as the 2.5D
// client showed it (`apps/client/src/ui/inspect/InspectCard.ts`): the server sends ids and bands, the words live here.
import looksJson from '@wdi/content/data/looks.json';
import relations from '@wdi/content/data/relations.json';
import { TILE_PX } from '@wdi/shared';
import type { S2CPayloads } from '@wdi/shared/protocol';
import { INSPECT_COPY as C, healthLine, inspectLine, purseLine } from './inspectCopy';

export type InspectResult = S2CPayloads['inspect.result'];

/** The server's reach (`relations.json` `inspect.rangeTiles`); the server checks it again. */
export const INSPECT_REACH_PX = relations.inspect.rangeTiles * TILE_PX;

const LOOKS = (looksJson as unknown as { looks: Record<string, { name?: string } | undefined> }).looks;
/** A look's name ("the Baker"), or '' for a look this build cannot name. */
export const lookName = (lookId: string): string => LOOKS[lookId]?.name ?? '';

const fill = (line: string, values: Record<string, string>): string =>
  line.replace(/\{(\w+)\}/g, (m, key: string) => values[key] ?? m);
const capital = (line: string): string => line.charAt(0).toUpperCase() + line.slice(1);

/** The card's lines: the title, the signs (or "no sign"), then health, purse and a burning light. */
export function inspectLines(r: InspectResult): { title: string; signs: string[]; facts: string[] } {
  const signs = r.signs.map(inspectLine).filter((line): line is string => line !== null);
  const facts = [healthLine(r.health), purseLine(r.purse)];
  if (r.light) facts.push(C['inspect.light']);
  return {
    title: capital(fill(C['inspect.title'], { look: lookName(r.lookId) || r.lookId })),
    signs: signs.length > 0 ? signs : [C['inspect.signs.none']],
    facts,
  };
}

/** The toast when someone inspects you: their look, or "someone". */
export function noticedLine(lookId: string): string {
  const look = lookName(lookId);
  return look === '' ? C['inspect.noticed.someone'] : capital(fill(C['inspect.noticed'], { look }));
}

export { inspectLine };
