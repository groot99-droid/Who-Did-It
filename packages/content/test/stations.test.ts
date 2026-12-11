import { describe, expect, it } from 'vitest';
import { classesOfProp, content, validateContent, type Content } from '../src/index.js';

// GDD 3.35 (A620): the station games of `minigames.json` `stations`, held to the logic table, the scenes, the items
// and `balance.json`.

function broken(edit: (c: Content) => void): string[] {
  const copy = structuredClone(content);
  edit(copy);
  return validateContent(copy);
}

const KINDS = [
  'dice',
  'cards',
  'darts',
  'well',
  'knead',
  'rake',
  'peel',
  'fishing',
  'measure',
  'bell',
  'safe',
  'cipher',
] as const;
const stations = content.minigames.stations;
const t = content.interactions;
const props = Object.values(content.scenes).flatMap((s) => s.props);
const classOf = (id: string) =>
  classesOfProp(
    t,
    props.find((p) => p.id === id)!,
  )[0];

describe('station games', () => {
  it('has a row and a balance block for every station kind', () => {
    for (const kind of KINDS) {
      expect(
        Object.values(stations).some((g) => g.kind === kind),
        kind,
      ).toBe(true);
      expect(content.balance.minigames[kind], kind).toBeDefined();
    }
    expect(Object.keys(stations)).toHaveLength(18);
  });

  it('opens each row from one live interaction on a placed class', () => {
    for (const id of Object.keys(stations)) {
      const openers = Object.values(t.interactions).filter((i) => i.modes.some((m) => m.minigame === id));
      expect(openers, id).toHaveLength(1);
      expect(openers[0]!.status, id).toBe('live');
      expect(
        props.some((p) => classesOfProp(t, p)[0] === openers[0]!.target),
        id,
      ).toBe(true);
    }
  });

  it('places the new props, each with the class that plays its game', () => {
    // By id: one prop of a stem is the station, its fellows stay what they were.
    expect(classOf('ov.water_bucket')).toBe('wellBucket');
    expect(classOf('ba.water_bucket')).toBeUndefined();
    expect(classOf('ov.hay_bale')).toBe('marketBale');
    expect(classOf('ov.hay_bale_1')).toBe('containerOpen');
    expect(classOf('fc.rope')).toBe('fishingLine');
    expect(classOf('se.rope')).toBe('fishingLine');
    expect(classOf('ch.rope')).toBe('bellRope');
    expect(classOf('mu.writing_desk')).toBe('telegraph');
    expect(classOf('bo.telephone')).toBe('telegraph');
    expect(classOf('wp.writing_desk')).toBeUndefined();
    expect(classOf('tk.shaping_table')).toBe('butcherBlock');
    expect(classOf('bk.shaping_table')).toBeUndefined();
    expect(classOf('al.mortar_table')).toBe('apothBench');
    expect(classOf('as.mortar_table')).toBe('apothBench');
    expect(classOf('tk.card_table')).toBe('cardTable');
    expect(classOf('tb.tavern_table_0')).toBe('tavernTable');
    expect(classOf('tb.tavern_table_b_0')).toBe('armTable');
    for (const id of ['cl.wine_door', 'wb.closet_door', 'mh.pantry_door', 'mu.study_door'])
      expect(classOf(id), id).toBe('lockedDoor');
    // The chapel's bell rope is not a bell: ringing the hours calls no meeting.
    expect(props.find((p) => p.id === 'ch.rope')!.kind).toBe('decor');
  });

  it('keeps a safe out of the pick: it is cracked, and every other locked chest is picked', () => {
    expect(classOf('mh.safe')).toBe('containerLocked');
    expect(t.interactions.crackSafe!.modes[0]!.only).toEqual(['safe']);
    expect(t.interactions.pickContainer!.modes[0]!.only).not.toContain('safe');
    expect(t.interactions.pickContainer!.status).toBe('live');
  });

  it("holds the well to the owner's table", () => {
    const well = content.balance.minigames.well;
    expect(well.bands).toEqual({ luck: 0.1, coinBack: 0.2, rareItem: 0.2, nothing: 0.25, loitering: 0.25 });
    expect([well.priceDay1, well.priceGrowth, well.playsPerDay, well.loiterSuspicion]).toEqual([1, 10, 1, 2]);
    for (const role of Object.keys(content.roles.roles)) expect(well.cardFinds[role], role).toBeDefined();
    for (const id of well.finds) expect(content.items.items[id]?.roleBound, id).toBeFalsy();
  });

  it('never lets a wager pay more than its cap, and never lets a stake be free', () => {
    for (const kind of ['dice', 'cards'] as const) {
      const b = content.balance.minigames[kind];
      for (const p of [b.payoutWin, b.payoutBig, b.payoutPush])
        expect(p).toBeLessThanOrEqual(b.maxPayoutMult);
      expect(Math.min(...b.stakes)).toBeGreaterThanOrEqual(1);
    }
  });

  it('rejects a row nothing opens, an unknown loot table or item, and a wager with a reward', () => {
    expect(
      broken((c) => {
        c.minigames.stations.ghost = { ...c.minigames.stations.kneadDough!, id: 'ghost' };
      }),
    ).toContainEqual(expect.stringContaining('station ghost: 0 interactions open it'));
    expect(
      broken((c) => {
        c.minigames.stations.crackSafe!.reward = { loot: 'noSuchTable' };
      }),
    ).toContainEqual(expect.stringContaining('unknown loot table noSuchTable'));
    expect(
      broken((c) => {
        c.minigames.stations.butcher!.reward = { drops: [{ item: 'noSuchItem', qty: [1, 1] }] };
      }),
    ).toContainEqual(expect.stringContaining('unknown item noSuchItem'));
    expect(
      broken((c) => {
        c.minigames.stations.tavernDice!.reward = { scrip: 5 };
      }),
    ).toContainEqual(expect.stringContaining('takes its numbers from balance.json'));
    expect(
      broken((c) => {
        c.balance.minigames.well.finds.push('knife');
      }),
    ).toContainEqual(expect.stringContaining('knife is role-bound'));
    expect(
      broken((c) => {
        c.interactions.classes.bellRope!.match.ids = ['ch.no_such_rope'];
      }),
    ).toContainEqual(expect.stringContaining('prop ch.no_such_rope is placed nowhere'));
  });
});
