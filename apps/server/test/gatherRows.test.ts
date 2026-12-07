import { balance, interactions, items, resources } from '@wdi/content';
import { mulberry32 } from '@wdi/shared';
import { GATHER_RULES } from '@wdi/shared/rules/gather';
import { describe, expect, it } from 'vitest';
import { gatherSpanS } from '../src/sim/interact/boards';
import { kindOfMode, rowOfMode, rowOfResource } from '../src/sim/interact/gatherRows';
import { emptyRecord, winRecord } from './boardHelpers';

/**
 * R13.3 (A629, GDD 3.36): the board a hold deals is read from what the server runs, the mode chosen by the tools the
 * seat holds and the tier of the tool that does the work; and every board it can deal is won by a hand that plays it
 * well and lost by one that plays nothing.
 */

const it_ = (id: string) => interactions.interactions[id]!;
const toolOf = (tag: string, tier: number) =>
  Object.values(items.items).find((x) => (x.tool?.[tag as never] ?? 0) === tier)!.id;

describe('the gathering row a hold deals', () => {
  it('a timber set split with a crowbar deals the pry board, with an axe the chop board', () => {
    const set = it_('cutTimberSet');
    expect(rowOfMode(set, set.modes[0]!, toolOf('cut', 1))).toMatchObject({ kind: 'chop', holdS: 5 });
    expect(rowOfMode(set, set.modes[1]!, toolOf('pry', 1))).toMatchObject({ kind: 'pry', holdS: 6 });
  });

  it('the tier is the held tool’s, not the least the mode asks for', () => {
    const lumber = it_('chopLumber');
    expect(rowOfMode(lumber, lumber.modes[0]!, toolOf('cut', 1))!.tier).toBe(1);
    expect(rowOfMode(lumber, lumber.modes[0]!, toolOf('cut', 2))!.tier).toBe(2);
  });

  it('rubble broken by hand deals the bare-handed break; the saw horse the hand saw', () => {
    const rock = it_('breakRock');
    expect(rowOfMode(rock, rock.modes[1]!, null)).toMatchObject({
      kind: 'break',
      variant: 'hands',
      holdS: 12,
    });
    expect(rowOfMode(it_('sawLogsByHand'), it_('sawLogsByHand').modes[0]!, null)?.variant).toBe('hand');
    expect(rowOfMode(it_('sawLogs'), it_('sawLogs').modes[0]!, null)?.variant).toBe('head');
  });

  it('a mode of no gathering verb has no board', () => {
    for (const [, it] of Object.entries(interactions.interactions))
      if (it.status !== 'live') for (const m of it.modes) expect(kindOfMode(it, m)).toBeNull();
  });

  it('nodes deal by their tool; a node of logs keeps the timed hold', () => {
    const r = resources.resources;
    expect(rowOfResource(r.tinOre!, 4, 1)?.kind).toBe('dig');
    expect(rowOfResource(r.timber!, 1.5, 2)).toMatchObject({ kind: 'chop', tier: 2 });
    expect(rowOfResource(r.herb!, 2, 1)).toMatchObject({ kind: 'forage', yield: r.herb!.yield });
    expect(rowOfResource(r.logs!, 4, 1)).toBeNull();
  });
});

describe('every board a hold can deal', () => {
  const rows = [
    ...Object.values(interactions.interactions).flatMap((it) =>
      it.modes.map((m) => rowOfMode(it, m, null)).filter((x) => x !== null),
    ),
    ...Object.values(resources.resources).map((r) => rowOfResource(r, r.gatherS, 1)),
  ].filter((x) => x !== null);

  // The grindstone's edge can drift through its band untouched, so an empty record may finish it; it still takes the
  // board's whole span (`gatherSpanS`), which the anti-cheat holds it to.
  it('is won by a hand that plays it well and lost by one that plays nothing', () => {
    expect(rows.length).toBeGreaterThan(10);
    rows.forEach((row, i) => {
      const board = GATHER_RULES[row.kind].generate(1, mulberry32(i + 1), balance.minigames.gather, row);
      expect(GATHER_RULES[row.kind].check(board.solution as never, winRecord(row.kind, board.solution))).toBe(
        true,
      );
      if (row.kind !== 'sharpen')
        expect(GATHER_RULES[row.kind].check(board.solution as never, emptyRecord())).toBe(false);
      else
        expect(gatherSpanS(row.kind, board.solution, emptyRecord())).toBeGreaterThanOrEqual(row.holdS - 1e-6);
    });
  });
});
