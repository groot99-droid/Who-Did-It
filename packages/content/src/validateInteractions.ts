import type { BalanceFile } from './schemas/balance.js';
import type { ItemsFile } from './schemas/items.js';
import type { MinigamesFile, RecipesFile, ResourcesFile } from './schemas/m5b.js';
import type { RoutinesFile } from './schemas/routines.js';
import type { Scene, SceneId } from './schemas/scene.js';
import {
  CENSUS_DECISIONS,
  STEM_KINDS,
  censusMap,
  classesOfProp,
  decideProp,
  propStem,
  type InteractionsFile,
} from './schemas/interactions.js';

/**
 * Round 10 (A9; docs/round9/logic-table.md 3.2 and 5, GDD 3.14): the logic table against the scenes and the other
 * tables. Every placed prop has one census decision and at most one class, so a hold on it has one answer and a new
 * prop in a scene file is caught; every `live` kind is a class; every class, drop, loot table and mini-game an
 * interaction names exists; a tool wall has its `NEED_TOOL` line.
 */
/** Mini-game kinds an interaction plays with no `minigames.json` row, which are rows of a station task (round 10, D5). */
const STATIONLESS_MINIGAMES: readonly string[] = ['lockpick', 'jailGym', 'jailYard', 'jailScrub'];

export function checkInteractions(
  c: {
    interactions: InteractionsFile;
    scenes: Record<SceneId, Scene>;
    items: ItemsFile;
    resources: ResourcesFile;
    recipes: RecipesFile;
    minigames: MinigamesFile;
    routines: RoutinesFile;
    /** Optional so a caller that checks only the table (a test's fixture) may leave it out. */
    balance?: BalanceFile;
  },
  err: (msg: string) => void,
): void {
  const t = c.interactions;
  const file = 'interactions.json';

  for (const which of ['kinds', 'stems'] as const) {
    const seen = new Map<string, string>();
    for (const d of CENSUS_DECISIONS)
      for (const name of (t.census[which][d] ?? []).flatMap((e) => e.split(/\s+/))) {
        const before = seen.get(name);
        if (before !== undefined) err(`${file} census.${which}: ${name} is both ${before} and ${d}`);
        else seen.set(name, d);
      }
  }

  const placedKinds = new Set<string>();
  const placedStems = new Set<string>();
  for (const scene of Object.values(c.scenes))
    for (const prop of scene.props) {
      placedKinds.add(prop.kind);
      if (STEM_KINDS.has(prop.kind)) placedStems.add(propStem(prop.id));
      const name = STEM_KINDS.has(prop.kind) ? `${prop.kind} stem ${propStem(prop.id)}` : `kind ${prop.kind}`;
      if (decideProp(t, prop) === undefined)
        err(`scene ${scene.id}: prop ${prop.id} (${name}) has no census decision`);
      const classes = classesOfProp(t, prop);
      if (classes.length > 1) err(`scene ${scene.id}: prop ${prop.id} matches classes ${classes.join(', ')}`);
    }

  const routineKinds = new Set(Object.values(c.routines.activities).flatMap((a) => a.kinds));
  const classKinds = new Set<string>();
  for (const [id, cls] of Object.entries(t.classes)) {
    for (const kind of cls.match.kinds ?? []) {
      classKinds.add(kind);
      if (!placedKinds.has(kind) && !routineKinds.has(kind))
        err(`${file} class ${id}: kind ${kind} is placed nowhere`);
    }
    for (const stem of cls.match.stems ?? [])
      if (!placedStems.has(stem)) err(`${file} class ${id}: stem ${stem} is placed nowhere`);
    for (const propId of cls.match.ids ?? [])
      if (!Object.values(c.scenes).some((s) => s.props.some((p) => p.id === propId)))
        err(`${file} class ${id}: prop ${propId} is placed nowhere`);
    const res = cls.match.resource;
    if (res !== undefined && !Object.hasOwn(c.resources.resources, res))
      err(`${file} class ${id}: unknown resource ${res}`);
  }
  for (const kind of censusMap(t.census.kinds).entries())
    if (kind[1] === 'live' && !classKinds.has(kind[0])) err(`${file}: live kind ${kind[0]} has no class`);

  // Round 10 (A13; logic-table 8.6, 10.1): no recipe takes a role-bound item, and a shape shows exactly the inputs.
  for (const [id, r] of Object.entries(c.recipes.recipes)) {
    for (const i of r.in)
      if (c.items.items[i.item]?.roleBound) err(`recipes.json ${id}: takes the role-bound item ${i.item}`);
    if (r.shape) {
      const shown = r.shape.flat().filter((x): x is string => x !== null);
      const need = r.in.flatMap((i) => Array.from({ length: i.qty }, () => i.item));
      if (shown.slice().sort().join() !== need.slice().sort().join())
        err(`recipes.json ${id}: its shape does not show its inputs`);
    }
  }

  const made = new Set(Object.values(c.recipes.recipes).map((r) => r.out));
  const looted = new Set(Object.values(t.lootTables).flatMap((l) => l.entries.map((e) => e.item)));
  const obtainable = (id: string) => made.has(id) || looted.has(id);
  const isItem = (id: string) => Object.hasOwn(c.items.items, id);
  for (const [id, table] of Object.entries(t.lootTables))
    for (const e of table.entries)
      if (e.item !== null && !isItem(e.item)) err(`${file} loot ${id}: unknown item ${e.item}`);

  // Round 10 (S1; logic-table.md 6): the container rules name real classes, tables, scenes and stems, and every
  // scene with a dealable container has a table to draw from.
  const box = t.containers;
  for (const cls of [...box.classes, ...box.stocked, ...box.chestGrade])
    if (!Object.hasOwn(t.classes, cls)) err(`${file} containers: unknown class ${cls}`);
  const themed = new Map<string, string>();
  for (const [lists, kind] of [
    [box.themes, 'theme'],
    [box.stems, 'stem'],
  ] as const)
    for (const [table, names] of Object.entries(lists)) {
      if (!Object.hasOwn(t.lootTables, table)) err(`${file} containers ${kind}: unknown loot table ${table}`);
      for (const name of names.split(' ')) {
        if (kind === 'theme' && !Object.hasOwn(c.scenes, name))
          err(`${file} containers: unknown scene ${name}`);
        if (kind === 'stem' && !placedStems.has(name))
          err(`${file} containers: stem ${name} is placed nowhere`);
        if (themed.has(`${kind}:${name}`)) err(`${file} containers: ${name} has two tables`);
        themed.set(`${kind}:${name}`, table);
      }
    }
  for (const scene of Object.values(c.scenes))
    for (const prop of scene.props) {
      const cls = classesOfProp(t, prop)[0];
      if (cls === undefined || ![...box.classes, ...box.stocked].includes(cls)) continue;
      if (!themed.has(`theme:${scene.id}`) && !themed.has(`stem:${propStem(prop.id)}`))
        err(`${file} containers: scene ${scene.id} has container ${prop.id} and no loot table`);
    }

  for (const [id, it] of Object.entries(t.interactions)) {
    const where = `${file} ${id}`;
    const cls = t.classes[it.target];
    if (cls === undefined) err(`${where}: unknown class ${it.target}`);
    for (const m of it.modes) {
      if (m.tool !== null && m.tool.tier > t.tags[m.tool.tag].tiers)
        err(`${where}: ${m.tool.tag} has no tier ${m.tool.tier}`);
      for (const ref of [...(m.drops ?? []), ...(m.consumes ?? [])])
        if (!isItem(ref.item)) err(`${where}: unknown item ${ref.item}`);
      if (m.loot !== undefined && !Object.hasOwn(t.lootTables, m.loot))
        err(`${where}: unknown loot table ${m.loot}`);
      if (
        m.minigame !== undefined &&
        it.status === 'live' &&
        !Object.hasOwn(c.minigames.minigames, m.minigame) &&
        !Object.hasOwn(c.minigames.stations, m.minigame) &&
        !STATIONLESS_MINIGAMES.includes(m.minigame)
      )
        err(`${where}: unknown mini-game ${m.minigame}`);
      for (const stem of m.only ?? [])
        if (!(cls?.match.stems?.includes(stem) ?? false))
          err(`${where}: mode stem ${stem} is not its class's`);
    }
    for (const m of it.modes)
      if (m.tool !== null) {
        const carriers = Object.values(c.items.items).filter(
          (i) => (i.tool?.[m.tool!.tag] ?? 0) >= m.tool!.tier,
        );
        // Logic table 10.1: no verb needs a role's item, and a wall's tool is one a seat can come by.
        if (!carriers.some((i) => !i.roleBound))
          err(`${where}: no neutral item carries ${m.tool.tag} ${m.tool.tier}`);
        else if (!carriers.some((i) => !i.roleBound && obtainable(i.id)))
          err(`${where}: nobody can come by a ${m.tool.tag} ${m.tool.tier} tool`);
      }
    if (it.modes.every((m) => m.tool !== null) && it.fail.NEED_TOOL === undefined)
      err(`${where}: a tool wall needs a NEED_TOOL line`);
  }

  checkStations(c, isItem, err);
}

/**
 * GDD 3.35 (A620): the station games against the logic table. Every row is opened by exactly one live interaction,
 * whose class is placed in a scene; a reward names real items and a real loot table; a once-a-day or a staked game
 * has its refusal line; a wager and the well take their stake from `balance.json`, never from the row.
 */
function checkStations(
  c: Parameters<typeof checkInteractions>[0],
  isItem: (id: string) => boolean,
  err: (msg: string) => void,
): void {
  const t = c.interactions;
  const placed = new Set<string>();
  for (const scene of Object.values(c.scenes))
    for (const prop of scene.props) for (const cls of classesOfProp(t, prop)) placed.add(cls);
  for (const [id, g] of Object.entries(c.minigames.stations)) {
    const where = `minigames.json station ${id}`;
    if (g.id !== id) err(`${where}: its id is ${g.id}`);
    if (Object.hasOwn(c.minigames.minigames, id)) err(`${where}: a task mini-game has this id`);
    const openers = Object.entries(t.interactions).filter(([, it]) =>
      it.modes.some((m) => m.minigame === id),
    );
    if (openers.length !== 1) err(`${where}: ${openers.length} interactions open it, not one`);
    for (const [name, it] of openers) {
      if (it.status !== 'live') err(`${where}: its interaction ${name} is not live`);
      if (!placed.has(it.target)) err(`${where}: its class ${it.target} is placed in no scene`);
      if (it.modes.length !== 1) err(`${where}: its interaction ${name} has more than one mode`);
      if (g.perDay !== undefined && it.fail.NOTHING_THERE === undefined)
        err(`${where}: a once-a-day game needs a NOTHING_THERE line`);
      if (g.stake !== undefined && it.fail.NEED_SCRIP === undefined)
        err(`${where}: a staked game needs a NEED_SCRIP line`);
    }
    const served = g.kind === 'dice' || g.kind === 'cards' || g.kind === 'well';
    if (served && (g.stake !== undefined || g.assistS !== 0 || g.reward || g.base || g.miss))
      err(`${where}: a wager or the well takes its numbers from balance.json and has no Done control`);
    for (const [slot, r] of [
      ['reward', g.reward],
      ['base', g.base],
      ['miss', g.miss],
    ] as const) {
      for (const d of r?.drops ?? []) {
        if (!isItem(d.item)) err(`${where}: ${slot} drops unknown item ${d.item}`);
        else if (c.items.items[d.item]?.roleBound) err(`${where}: ${slot} drops the role-bound ${d.item}`);
        if (d.qty[0] > d.qty[1]) err(`${where}: ${slot} drop ${d.item} has its quantities reversed`);
      }
      if (r?.loot !== undefined && !Object.hasOwn(t.lootTables, r.loot))
        err(`${where}: ${slot} names unknown loot table ${r.loot}`);
    }
  }
  const well = c.balance?.minigames.well;
  for (const item of [...(well?.finds ?? []), ...Object.values(well?.cardFinds ?? {})])
    if (!isItem(item)) err(`balance.json minigames.well: unknown item ${item}`);
  for (const item of well?.finds ?? [])
    if (c.items.items[item]?.roleBound) err(`balance.json minigames.well: ${item} is role-bound`);
}
