// Gathering in the walk's practice (DECISIONS A624, GDD 3.36, approved A625): a skill game for every gather verb of
// `interactions.json` and every hand node of `resources.json`, in place of the 2.5D game's timed hold. Practice does
// not ask for the tool, the log on the carriage or a worn tool to mend: the row's tool only picks the variant (bare
// hands or a pickaxe, a hand saw or the head saw, an axe's tier), and its hold sets how many clean actions are asked.
import balanceJson from '@wdi/content/data/balance.json';
import interactionsJson from '@wdi/content/data/interactions.json';
import resourcesJson from '@wdi/content/data/resources.json';
import { itemName, type Game } from '../stations/games';
import type { Thing } from '../stations/place';
import { GATHER_RULES, type GatherKind, type GatherRow, type WalkPracticeBases } from './rules';

export const PRACTICE = (balanceJson as unknown as { minigames: { gather: WalkPracticeBases } }).minigames
  .gather;

type Match = { ids?: string[]; kinds?: string[]; stems?: string[] };
interface Drop {
  item: string;
  qty: [number, number];
  chance?: number;
}
interface Mode {
  tool: { tag: string; tier: number } | null;
  holdS: number;
  drops?: Drop[];
  consumes?: { item: string; qty: number }[];
  only?: string[];
}
interface Interaction {
  verb: string;
  label: string;
  target: string;
  handler: string;
  status: string;
  modes: Mode[];
}
interface Resource {
  id: string;
  name: string;
  gatherS: number;
  yield: number;
  tool?: string;
  fastTool?: { tag: string; gatherS: number };
}
const INTER = interactionsJson as unknown as {
  classes: Record<string, { match: Match }>;
  interactions: Record<string, Interaction>;
};
const RESOURCES = (resourcesJson as unknown as { resources: Record<string, Resource> }).resources;

/** A gathering place's game, as dealt: its rule, its row, and the words of its prompt and its card. */
export interface GatherSpec extends GatherRow {
  id: string;
  kind: GatherKind;
  label: string;
  pay: string;
}

/** The hand saw stands on the saw horse; every other saw is the mill's head saw. */
const HAND_SAW_TARGETS = new Set(['sawHorse']);
/** The hand nodes that are foraged (the others are chopped, broken or dug by their tool). */
const FORAGED = new Set(['herb', 'berries', 'mushroom', 'resin']);
const STEM_KINDS = new Set(['dressing', 'decor']);
const stemOf = (id: string): string => (id.split('.')[1] ?? id).replace(/_?\d+$/, '');
const s = (x: number): string => `${x} s`;

function kindOf(i: Interaction, m: Mode): GatherKind | null {
  if (i.status !== 'live' || !['stock', 'craft', 'sharpen'].includes(i.handler)) return null;
  if (i.verb === 'saw') return 'saw';
  if (i.verb === 'sharpen') return 'sharpen';
  const tag = m.tool?.tag;
  if (tag === 'cut') return 'chop';
  if (tag === 'break' || (!m.tool && i.verb === 'break')) return 'break';
  if (tag === 'pry') return 'pry';
  return null;
}

const qtyWords = (d: Drop): string =>
  `${d.qty[0] === d.qty[1] ? d.qty[0] : `${d.qty[0]} to ${d.qty[1]}`} ${itemName(d.item)}`;
function dropWords(m: Mode, verb: string): string {
  if (verb === 'sharpen') return 'mends every worn tool you carry';
  const drops = (m.drops ?? []).map((d) =>
    d.chance ? `a ${Math.round(d.chance * 100)}% chance of ${qtyWords(d)}` : qtyWords(d),
  );
  const gives = `gives ${drops.join(' and ')}`;
  const uses = (m.consumes ?? []).map((c) => `${c.qty} ${itemName(c.item)}`);
  return uses.length ? `takes ${uses.join(' and ')} and ${gives}` : gives;
}

/** The game of an interaction (its mode for a prop's stem, else its first plain mode), or null. */
function ofInteraction(id: string, stem?: string): GatherSpec | null {
  const i = INTER.interactions[id];
  if (!i) return null;
  const m = i.modes.find((x) => stem && x.only?.includes(stem)) ?? i.modes.find((x) => !x.only);
  const kind = m && kindOf(i, m);
  if (!m || !kind) return null;
  const variant =
    kind === 'saw'
      ? HAND_SAW_TARGETS.has(i.target)
        ? 'hand'
        : 'head'
      : kind === 'break'
        ? m.tool
          ? 'pickaxe'
          : 'hands'
        : (m.tool?.tag ?? 'none');
  return {
    id,
    kind,
    label: i.label,
    holdS: m.holdS,
    variant,
    tier: m.tool?.tier ?? 1,
    yield: 1,
    pay: `In the 2.5D game this is a ${s(m.holdS)} hold that ${dropWords(m, i.verb)}.`,
  };
}

/** The game of a resource node, or null. */
function ofResource(id: string): GatherSpec | null {
  const r = RESOURCES[id];
  if (!r) return null;
  const tag = r.tool ? 'spade' : r.fastTool?.tag;
  const kind: GatherKind | null =
    tag === 'spade'
      ? 'dig'
      : tag === 'cut'
        ? 'chop'
        : tag === 'break'
          ? 'break'
          : FORAGED.has(id)
            ? 'forage'
            : null;
  if (!kind) return null;
  const holdS = r.fastTool?.gatherS ?? r.gatherS;
  const hold = r.tool
    ? `a ${s(r.gatherS)} hold with ${itemName(r.tool)}`
    : r.fastTool
      ? `a ${s(r.gatherS)} hold (${s(r.fastTool.gatherS)} with the right tool)`
      : `a ${s(r.gatherS)} hold`;
  const verb = { dig: 'Dig', chop: 'Chop', break: 'Break', forage: 'Gather' }[kind as 'dig'];
  return {
    id,
    kind,
    label: `${verb} ${r.name}`,
    holdS,
    variant: kind === 'break' ? 'pickaxe' : (tag ?? 'hands'),
    tier: 1,
    yield: r.yield,
    pay: `In the 2.5D game this is ${hold} that gives ${r.yield} ${r.name}.`,
  };
}

/** The game of an interaction id or a resource id (the dev hook's `?gather=`); a stem picks a mode's `only`. */
export const gatherSpec = (id: string, stem?: string): GatherSpec | null =>
  ofInteraction(id, stem) ?? ofResource(id);

/** A gathering spec as a `Game` the runner plays: dealt and judged by its rule here, paid nothing. */
export function gatherGame(spec: GatherSpec): Game {
  const rule = GATHER_RULES[spec.kind];
  return {
    id: spec.id,
    view: spec.kind,
    label: spec.label,
    difficulty: 1,
    deal: (level, rng) => rule.generate(level, rng, PRACTICE, spec),
    judge: (sol, record) => rule.check(sol as never, record),
    sameOnLoss: true,
    pay: () => `${spec.pay} Here no tool is asked.`,
  };
}

const matches = (m: Match, prop: { id: string; kind: string }): boolean =>
  !!(
    m.ids?.includes(prop.id) ||
    m.kinds?.includes(prop.kind) ||
    (STEM_KINDS.has(prop.kind) && m.stems?.includes(stemOf(prop.id)))
  );

/** Resource nodes stand in a scene's `nodes`; the placer reads them as props of kind `node:<resource>`. */
export const NODE_KIND = 'node:';
export function nodeProps(scene: unknown): { id: string; kind: string; x: number; y: number }[] {
  const nodes =
    (scene as { nodes?: { id: string; resource: string; x: number; y: number }[] } | null)?.nodes ?? [];
  return nodes.map((n) => ({ id: n.id, kind: `${NODE_KIND}${n.resource}`, x: n.x, y: n.y }));
}

/** The gathering game at a prop (a target class of a gather verb) or a resource node, or null. */
export function gatherOfProp(prop: { id: string; kind: string }): Thing | null {
  let spec: GatherSpec | null = null;
  if (prop.kind.startsWith(NODE_KIND)) spec = ofResource(prop.kind.slice(NODE_KIND.length));
  else
    for (const [id, i] of Object.entries(INTER.interactions)) {
      const m = INTER.classes[i.target]?.match;
      if (m && matches(m, prop) && (spec = ofInteraction(id, stemOf(prop.id)))) break;
    }
  return spec ? { game: gatherGame(spec), take: null, label: spec.label } : null;
}
