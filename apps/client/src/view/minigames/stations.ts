import interactionsData from '@wdi/content/data/interactions.json';
import minigames from '@wdi/content/data/minigames.json';

// GDD 3.35 (A620): which station game a prop plays. A station board's `taskId` is its prop's id, so the dialog finds
// its title, its skin and its Done control here. SHARED FILE: a kind's builder does not edit it.
//
// The logic table matches a prop to a class by its id, its kind or, for `dressing` and `decor`, the stem of its id; the
// interaction on that class whose mode names a `minigames.json` `stations` row is the game. `StationLayer` knows the
// props of the scene (their kinds too) and records them here; a prop it has not seen is matched by its stem alone.

export interface StationRow {
  id: string;
  kind: string;
  name: string;
  assistS: number;
  /** One round: a lost board closes and the row's `miss` lands; otherwise a lost board is dealt again. */
  oneRound?: boolean;
  skin: { station: string; pieces: string[] };
}

interface Mode {
  minigame?: string;
  only?: string[];
}
interface Interaction {
  label: string;
  target: string;
  status: string;
  hint?: string;
  modes: Mode[];
}
interface ClassDef {
  match: { kinds?: string[]; stems?: string[]; ids?: string[]; census?: string };
}

const STATIONS = minigames.stations as Record<string, StationRow>;
const INTERACTIONS = interactionsData.interactions as unknown as Record<string, Interaction>;
const CLASSES = interactionsData.classes as unknown as Record<string, ClassDef>;
const STEM_KINDS = new Set(['dressing', 'decor']);

/** `ov.woodpile_2` -> `woodpile` (as `@wdi/content` `propStem`). */
export const stemOf = (id: string): string => (id.split('.')[1] ?? id).replace(/_?\d+$/, '');

/** What a hold on a prop opens: a station game, the lock-pick or a jail game, with the prompt's words. */
export interface StationSpot {
  propId: string;
  x: number;
  y: number;
  /** The interaction's label, "Throw dice". */
  label: string;
  hint: string | undefined;
  /** The `minigames.json` `stations` row, or undefined for the lock-pick and the jail's games. */
  station: StationRow | undefined;
}

/** The live interaction with a mini-game that a prop of `kind` and `id` answers to, or undefined. */
export function gameOfProp(prop: {
  id: string;
  kind: string;
}): { it: Interaction; station?: StationRow } | undefined {
  const stem = STEM_KINDS.has(prop.kind) ? stemOf(prop.id) : undefined;
  // A class that names the prop by id takes it alone (as `@wdi/content` `classesOfProp`).
  const byId = Object.entries(CLASSES).filter(([, c]) => c.match.ids?.includes(prop.id));
  const classes = (
    byId.length > 0
      ? byId
      : Object.entries(CLASSES).filter(([, c]) =>
          stem === undefined ? c.match.kinds?.includes(prop.kind) : c.match.stems?.includes(stem),
        )
  ).map(([id]) => id);
  for (const it of Object.values(INTERACTIONS)) {
    if (it.status !== 'live' || !classes.includes(it.target)) continue;
    const mode = it.modes.find(
      (m) =>
        m.minigame !== undefined && (m.only === undefined || (stem !== undefined && m.only.includes(stem))),
    );
    if (!mode) continue;
    const station = STATIONS[mode.minigame!];
    return station ? { it, station } : { it };
  }
  return undefined;
}

const seen = new Map<string, StationRow>();

/** The spots of a scene's props, and a note of which station each plays (`stationOfProp`). */
export function stationSpots(
  props: ReadonlyArray<{ id: string; kind: string; x: number; y: number }>,
  tilePx: number,
): StationSpot[] {
  const out: StationSpot[] = [];
  for (const prop of props) {
    const game = gameOfProp(prop);
    if (!game) continue;
    if (game.station) seen.set(prop.id, game.station);
    out.push({
      propId: prop.id,
      x: (prop.x + 0.5) * tilePx,
      y: (prop.y + 0.5) * tilePx,
      label: game.it.label,
      hint: game.it.hint,
      station: game.station,
    });
  }
  return out;
}

/** The station row the prop `propId` plays, or undefined (a task's id, a lock, a jail game). */
export function stationOfProp(propId: string): StationRow | undefined {
  return seen.get(propId) ?? gameOfProp({ id: propId, kind: 'dressing' })?.station;
}

/** The station rows, by id (the dev hook opens a kind's first row). */
export const stationRows = (): StationRow[] => Object.values(STATIONS);
