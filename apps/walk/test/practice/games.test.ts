import { describe, expect, it } from 'vitest';
import { gatherGame, gatherOfProp, gatherSpec, nodeProps } from '../../src/practice/games';
import { thingOfProp } from '../../src/stations/place';
import { VIEWS } from '../../src/stations/registry';
import { GATHER_KINDS } from '../../src/practice/rules';

describe('gathering games', () => {
  it('every gather verb and hand node has a game with a view', () => {
    const ids = [
      ['chopLumber', 'chop'],
      ['fellThickLog', 'chop'],
      ['grubStump', 'chop'],
      ['cutTimberSet', 'chop'],
      ['breakBoulder', 'break'],
      ['breakRock', 'break'],
      ['breakOre', 'break'],
      ['herb', 'forage'],
      ['berries', 'forage'],
      ['mushroom', 'forage'],
      ['resin', 'forage'],
      ['timber', 'chop'],
      ['stone', 'break'],
    ] as const;
    for (const [id, kind] of ids) expect(gatherSpec(id)?.kind, id).toBe(kind);
    for (const k of GATHER_KINDS) expect(VIEWS[k], k).toBeDefined();
    expect(gatherSpec('searchContainer')).toBeNull();
    // Pry, saw, sharpen and dig come with the next change.
    for (const id of ['pryCrate', 'sawLogs', 'sharpenTools', 'tinOre']) expect(gatherSpec(id), id).toBeNull();
    expect(gatherSpec('logs')).toBeNull();
  });

  it('the card says what the 2.5D hold gives, and that no tool is asked here', () => {
    expect(gatherGame(gatherSpec('breakBoulder')!).pay(true, null, null)).toBe(
      'In the 2.5D game this is a 6 s hold that gives 2 to 3 Stone and a 25% chance of 1 Tin Ore. Here no tool is asked.',
    );
    expect(gatherGame(gatherSpec('timber')!).pay(true, null, null)).toContain(
      'a 3 s hold (1.5 s with the right tool)',
    );
    expect(gatherGame(gatherSpec('herb')!).pay(true, null, null)).toContain('a 2 s hold that gives 2 Herbs');
  });

  it('props by their class and resource nodes find their game; a station keeps its prop', () => {
    expect(gatherOfProp({ id: 'fo.boulder_2', kind: 'dressing' })?.game?.id).toBe('breakBoulder');
    expect(gatherOfProp({ id: 'cg.rubble', kind: 'dressing' })?.game?.id).toBe('breakRock');
    expect(gatherOfProp({ id: 'bw.stump_1', kind: 'dressing' })?.label).toBe('Grub');
    expect(thingOfProp({ id: 'x.plate', kind: 'plate' })).toBeNull();
    const nodes = nodeProps({ nodes: [{ id: 'ce.nd_mush_0', resource: 'mushroom', x: 1, y: 2 }] });
    expect(nodes).toEqual([{ id: 'ce.nd_mush_0', kind: 'node:mushroom', x: 1, y: 2 }]);
    expect(thingOfProp(nodes[0]!)?.label).toBe('Gather Mushrooms');
    expect(nodeProps(null)).toEqual([]);
  });
});
