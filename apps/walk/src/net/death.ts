// R13.4l (docs/round13/walk-match.md): what the walk shows when your seat dies (GDD 3.7, 3.8; UI.md 14.8, 14.47), from
// your own private `killed`. A death with the roles makes you a ghost, who sees every seat's role; a death on the line
// (no roles, no shade) waits for the morning train; the martyr's shade is dead but names no role. The words are the
// 2.5D client's (`apps/client/src/ui/copy/world.ts`, `OnTheLine.ts`), carried over before R13.7 removes it.
import type { DeathCause, S2CPayloads } from '@wdi/shared/protocol';
import { roleName } from './match';

export type Killed = S2CPayloads['killed'];

export const DEATH_COPY = {
  'ghost.label': 'You are a ghost',
  'ghost.walk': 'Walk anywhere. Only ghosts can see you.',
  'ghost.roles': 'Every role, as the ghosts see them',
  'line.title': 'On the line',
  'line.cause.wolf': 'A wolf took you in {place}.',
  'line.cause.creature': 'Something in the dark took you in {place}.',
  'line.cause.shot': 'A shot took you in {place}.',
  'line.cause.other': 'You fell by day.',
  'line.kept':
    'Your card, your Notebook and your quests come back with you, and what you wear. Your coins lie where you fell; your pack is lost.',
  'line.back': 'You are back.',
} as const;
const C = DEATH_COPY;

const CAUSE: Partial<Record<DeathCause, keyof typeof C>> = {
  wolf: 'line.cause.wolf',
  creature: 'line.cause.creature',
  shot: 'line.cause.shot',
};

/** How and where a seat on the line fell; the plain line when the cause names no place. */
export function lineCause(cause: DeathCause | undefined, place: string | undefined): string {
  const key = cause && CAUSE[cause];
  return key && place ? C[key].replace('{place}', place) : C['line.cause.other'];
}

/** Which kind of death a `killed` is (worldColyseus.ts): on the line, a shade, or a ghost who sees the roles. */
export function deathKind(m: Killed): 'line' | 'shade' | 'ghost' {
  if (m.shade === true) return 'shade';
  return Object.keys(m.roles ?? {}).length === 0 ? 'line' : 'ghost';
}

export interface DeathView {
  kind: 'line' | 'shade' | 'ghost';
  title: string;
  lines: string[];
  /** For a ghost: each seat by name with its role's name, sorted by name. */
  roles: Array<[string, string]>;
}

/** The panel for a `killed`, with seat names from the roster and the scene's name for "where". */
export function deathView(
  m: Killed,
  names: ReadonlyMap<string, string>,
  place: string | undefined,
): DeathView {
  const kind = deathKind(m);
  if (kind === 'line')
    return { kind, title: C['line.title'], lines: [lineCause(m.cause, place), C['line.kept']], roles: [] };
  const roles: Array<[string, string]> =
    kind === 'ghost'
      ? Object.entries(m.roles)
          .map(([id, role]): [string, string] => [names.get(id) ?? id, roleName(role)])
          .sort((a, b) => a[0].localeCompare(b[0]))
      : [];
  return { kind, title: C['ghost.label'], lines: [C['ghost.walk']], roles };
}
