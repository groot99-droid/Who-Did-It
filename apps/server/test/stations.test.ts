import type { ColyseusTestServer } from '@colyseus/testing';
import { balance, classesOfProp, interactions, minigames, scenes, type SceneId } from '@wdi/content';
import {
  RATE_LIMITS,
  C2S,
  Phase,
  S2C,
  TICK_RATE,
  solveStation,
  stationOutcome,
  tapMarkerAt,
  wellPrice,
  type CratesPublic,
  type LockpickPublic,
  type PourPublic,
  type RefusalFrame,
  type S2CPayloads,
  type StationKind,
  type TapPublic,
  type WellSolution,
} from '@wdi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runInvariants } from '../src/sim/auto/invariants';
import { bodyOf, hasEffect } from '../src/sim/body';
import { balanceOf, movePurse, TOWN } from '../src/sim/economy/purse';
import { addStack, count } from '../src/sim/Inventory';
import { wear, wornOf } from '../src/sim/interact/resolve';
import { npcMemory } from '../src/sim/npc/memory';
import { simOf } from '../src/sim/RoomSim';
import { haggled, openStation, stationPlays } from '../src/sim/stations/Stations';
import {
  type Human,
  type Party,
  advance,
  bootNpcServer,
  flush,
  holdPhase,
  pauseClock,
  placeSeat,
  queued,
  standardParty,
} from './npcHelpers';
import { playTicks } from './playHelpers';

/**
 * The station games (GDD 3.35, A620): every row of `minigames.json` `stations` opens its board at its prop and is
 * answered through `minigame.result`; a wager takes no more than its stake; the well is the owner's table; a reward
 * goes to the seat alone. The boards are answered from what the server keeps (`openStation`), as a client that
 * played them right would answer.
 */

const S = (s: number): number => Math.round(s * TICK_RATE);

let colyseus: ColyseusTestServer;
let release: () => Promise<void>;
beforeAll(async () => ({ colyseus, release } = await bootNpcServer()));
afterAll(async () => release());
beforeEach(async () => colyseus.cleanup());

type End = S2CPayloads['minigameEnd'];
type Start = S2CPayloads['minigameStart'];

/** The first prop of a HollowMere scene that plays station `gameId`, and a floor tile beside it. */
function propOf(party: Party, gameId: string): { sceneId: SceneId; id: string; x: number; y: number } {
  const it = Object.values(interactions.interactions).find((i) =>
    i.modes.some((m) => m.minigame === gameId),
  )!;
  const stem = it.modes.find((m) => m.minigame === gameId)?.only;
  for (const [sceneId] of party.room.state.scenes) {
    const scene = scenes[sceneId as SceneId];
    for (const prop of scene.props) {
      if (classesOfProp(interactions, prop)[0] !== it.target) continue;
      if (stem && !stem.some((s) => prop.id.split('.')[1]!.startsWith(s))) continue;
      const floor = (x: number, y: number) => ['.', 'S'].includes(scene.grid[y]?.[x] ?? '#');
      const stand = [
        [prop.x, prop.y],
        [prop.x, prop.y + 1],
        [prop.x + 1, prop.y],
        [prop.x - 1, prop.y],
        [prop.x, prop.y - 1],
      ].find(([x, y]) => floor(x!, y!));
      if (stand) return { sceneId: sceneId as SceneId, id: prop.id, x: stand[0]!, y: stand[1]! };
    }
  }
  throw new Error(`no HollowMere prop plays ${gameId}`);
}

const of = <T>(h: Human, type: string): T[] =>
  h.log.filter((m) => m.type === type).map((m) => m.payload as T);
const ends = (h: Human) => of<End>(h, S2C.minigameEnd);
const reasons = (h: Human) => of<RefusalFrame>(h, 'error').map((f) => String(f.reason));

async function world(humans = 1): Promise<{ party: Party; me: Human }> {
  const party = await standardParty(colyseus, 'S1', false, humans);
  pauseClock(party.room);
  holdPhase(party, Phase.day, 36000);
  const me = party.humans[0]!;
  movePurse(party.room, TOWN, me.id, 500, 'stake');
  advance(party, 1);
  return { party, me };
}

/** Stands at the game's prop and holds the interact; returns the board the client was sent, if one was. */
async function open(party: Party, h: Human, gameId: string): Promise<Start | null> {
  const at = propOf(party, gameId);
  placeSeat(party, h.id, at.sceneId, at.x, at.y);
  advance(party, 1);
  const before = of<Start>(h, S2C.minigameStart).length;
  await queued(party, h, C2S.hold, { action: 'interact', targetId: at.id, on: true });
  advance(party, 1);
  await flush(party);
  const sent = of<Start>(h, S2C.minigameStart);
  return sent.length > before ? sent.at(-1)! : null;
}

async function answer(party: Party, h: Human, taskId: string, a: unknown, waitS = 0): Promise<void> {
  // A hand answers no faster than the message's rate (A630): `RATE_LIMITS` holds a flood to it.
  advance(party, S(1 / RATE_LIMITS[C2S.minigameResult]!));
  if (waitS > 0) advance(party, S(waitS));
  else {
    // A hand takes as long as its record says (A630): wait that long, less what the board has been open.
    const start = of<Start>(h, S2C.minigameStart).at(-1);
    const board = openStation(party.room, h.id);
    if (start) {
      const need = playTicks(start.kind, start.public, a, board?.puzzle.solution ?? start.public);
      const openFor = board ? party.room.state.tick - board.startTick : 0;
      if (need > openFor) advance(party, need - openFor);
    }
  }
  await queued(party, h, C2S.minigameResult, { taskId, answer: a });
  advance(party, 1);
  await flush(party);
}

/** A right answer to a board of one of the six older kinds, read off what the client is sent. */
function solveOld(kind: string, pub: unknown): { answer: unknown; waitS: number } {
  if (kind === 'crates') {
    const p = pub as CratesPublic;
    return { answer: { placed: p.steps, stop: p.bandStart + p.bandFrac / 2 }, waitS: 0 };
  }
  if (kind === 'pour') {
    const p = pub as PourPublic;
    return { answer: { holdsS: p.bands.map((b) => (b + p.bandFrac / 2) / p.ratePerS) }, waitS: 0 };
  }
  if (kind === 'tap') {
    const p = pub as TapPublic;
    const taps: number[] = [];
    let t = 0;
    for (const band of p.bands) {
      for (t += 0.05; ; t += 0.01) {
        const m = tapMarkerAt(t, p.periodS);
        if (m >= band + 0.02 && m <= band + p.bandFrac - 0.02) break;
      }
      taps.push(Math.round(t * 1000) / 1000);
    }
    return { answer: { taps }, waitS: 0 };
  }
  throw new Error(`no solver for ${kind}`);
}

const right = (party: Party, h: Human, start: Start): unknown => {
  const board = openStation(party.room, h.id)!;
  return ['crates', 'pour', 'tap'].includes(start.kind)
    ? solveOld(start.kind, start.public).answer
    : solveStation(start.kind as StationKind, board.puzzle.solution);
};

const failing = (party: Party, name: string) => runInvariants(party.room).filter((f) => f.name === name);

describe('station games: every row opens and is answered', () => {
  const here = Object.values(minigames.stations).filter((g) => !['temper', 'fireKiln'].includes(g.id));

  it('names a row for every station kind, each opened by one live interaction', () => {
    const kinds = new Set(Object.values(minigames.stations).map((g) => g.kind));
    for (const k of ['dice', 'cards', 'darts', 'well', 'knead', 'rake', 'peel', 'fishing', 'measure', 'bell'])
      expect(kinds, k).toContain(k);
    expect(kinds).toContain('safe');
    expect(kinds).toContain('cipher');
  });

  it.each(here.map((g) => g.id))(
    '%s: the hold opens its board and a right record ends it',
    async (gameId) => {
      const { party, me } = await world(2);
      const game = minigames.stations[gameId]!;
      const player = party.room.state.players.get(me.id)!;
      if (gameId === 'butcher') addStack(player, 'game', 1);
      const start = await open(party, me, gameId);
      expect(start?.kind).toBe(game.kind);
      expect(JSON.stringify(start!.public)).not.toMatch(/role|faction|cabal/i);
      await answer(party, me, start!.taskId, right(party, me, start!));
      const end = ends(me).at(-1);
      expect(end?.done).toBe(true);
      expect(end?.taskId).toBe(start!.taskId);
      expect(openStation(party.room, me.id)).toBeUndefined();
      // Private: the other human in the room is sent neither the board nor its end.
      const other = party.humans[1]!;
      expect(of(other, S2C.minigameStart)).toEqual([]);
      expect(ends(other)).toEqual([]);
      expect(failing(party, 'scripConserved')).toEqual([]);
      expect(failing(party, 'privLeak')).toEqual([]);
    },
  );

  it('refuses a bare done and an empty record, keeps the board open for another try, and loses it at the cap', async () => {
    const { party, me } = await world();
    const start = (await open(party, me, 'kneadDough'))!;
    const junk = [null, {}, { done: true }, { marks: [] }, { assist: true }];
    const cap = balance.minigames.anticheat.maxRetries; // A630
    expect(junk.length).toBeGreaterThanOrEqual(cap);
    for (const j of junk.slice(0, cap - 1)) {
      await answer(party, me, start.taskId, j);
      expect(reasons(me).at(-1)).toBe('BAD_REQUEST');
    }
    expect(openStation(party.room, me.id)).toBeDefined();
    expect(ends(me)).toEqual([]);
    await answer(party, me, start.taskId, junk[cap - 1]);
    expect(openStation(party.room, me.id)).toBeUndefined();
    expect(ends(me).at(-1)).toMatchObject({ done: true, won: false, line: 'station.lost' });
  });
});

describe('station games: rewards, the Done control and the day', () => {
  it('pays the reward for a right answer, the base for the Done control, and stops at the day limit', async () => {
    const { party, me } = await world();
    const game = minigames.stations.kneadDough!;
    const before = balanceOf(party.room, me.id);
    let start = (await open(party, me, 'kneadDough'))!;
    await answer(party, me, start.taskId, right(party, me, start));
    expect(ends(me).at(-1)).toMatchObject({ won: true, scrip: game.reward!.scrip });
    start = (await open(party, me, 'kneadDough'))!;
    // The Done control is refused before `assistS` and gives the base after it.
    await answer(party, me, start.taskId, { assist: true });
    expect(reasons(me).at(-1)).toBe('BAD_REQUEST');
    await answer(party, me, start.taskId, { assist: true }, game.assistS);
    expect(ends(me).at(-1)).toMatchObject({ won: false, scrip: game.base!.scrip, line: 'station.base' });
    expect(balanceOf(party.room, me.id)).toBe(before + game.reward!.scrip! + game.base!.scrip!);
    expect(stationPlays(party.room, me.id, 'kneadDough').today).toBe(game.perDay);
    expect(await open(party, me, 'kneadDough')).toBeNull();
    expect(reasons(me).at(-1)).toBe('NOTHING_THERE');
    // A new day gives the plays back.
    party.room.state.round += 1;
    expect(await open(party, me, 'kneadDough')).not.toBeNull();
  });

  it('takes the game and gives the cuts: two for clean work, one for the Done control', async () => {
    const { party, me } = await world();
    const player = party.room.state.players.get(me.id)!;
    expect(await open(party, me, 'butcher')).toBeNull();
    expect(reasons(me).at(-1)).toBe('NEED_ITEM');
    addStack(player, 'game', 2);
    let start = (await open(party, me, 'butcher'))!;
    await answer(party, me, start.taskId, right(party, me, start));
    expect(count(player, 'game')).toBe(1);
    expect(count(player, 'gameFilling')).toBe(2);
    start = (await open(party, me, 'butcher'))!;
    await answer(party, me, start.taskId, { assist: true }, minigames.stations.butcher!.assistS);
    expect(count(player, 'game')).toBe(0);
    expect(count(player, 'gameFilling')).toBe(3);
  });

  it('adds Faith at the votive rack, never past the cap', async () => {
    const { party, me } = await world();
    const priv = party.room.state.players.get(me.id)!.priv;
    const start = (await open(party, me, 'altarOffering'))!;
    await answer(party, me, start.taskId, right(party, me, start));
    expect(priv.faith).toBe(minigames.stations.altarOffering!.reward!.faith);
  });

  it('moves the price a haggler is asked, down for a win and up for a loss, for that day only', async () => {
    const { party, me } = await world();
    const s = balance.minigames.stations;
    let start = (await open(party, me, 'haggle'))!;
    await answer(party, me, start.taskId, right(party, me, start));
    expect(haggled(party.room, me.id, 10)).toBe(Math.round(10 * s.haggleWinMult));
    party.room.state.round += 1;
    expect(haggled(party.room, me.id, 10)).toBe(10);
    start = (await open(party, me, 'haggle'))!;
    await answer(party, me, start.taskId, { taps: [0.01, 0.02] });
    expect(ends(me).at(-1)).toMatchObject({ done: true, won: false });
    expect(haggled(party.room, me.id, 10)).toBe(Math.round(10 * s.haggleLoseMult));
    expect(haggled(party.room, party.humans[0]!.id + 'x', 10)).toBe(10);
    // A round cannot be dodged by walking off and answering from out of reach: that is a loss too.
    party.room.state.round += 1;
    start = (await open(party, me, 'haggle'))!;
    placeSeat(party, me.id, 'overworld', 40, 30);
    advance(party, 1);
    await answer(party, me, start.taskId, right(party, me, start) ?? {});
    expect(reasons(me).at(-1)).toBe('TOO_FAR');
    expect(haggled(party.room, me.id, 10)).toBe(Math.round(10 * s.haggleLoseMult));
  });

  it('makes worn tools whole (the resolver seam the temper uses)', async () => {
    const { party, me } = await world();
    const player = party.room.state.players.get(me.id)!;
    addStack(player, 'axe', 1);
    wear(party.room, me.id, player, 'axe', 1);
    expect(wornOf(party.room, me.id, 'axe')).toBe(1);
    const { restoreTools } = await import('../src/sim/interact/resolve');
    restoreTools(party.room, me.id, player, 0);
    expect(wornOf(party.room, me.id, 'axe')).toBe(0);
    restoreTools(party.room, me.id, player, balance.minigames.stations.temperBonusUses);
    expect(wornOf(party.room, me.id, 'axe')).toBe(-balance.minigames.stations.temperBonusUses);
  });
});

describe('station games: wagers', () => {
  it('takes the stake with the first move, shows nothing before it, and never takes more', async () => {
    const { party, me } = await world();
    const b = balance.minigames.dice;
    for (let play = 0; play < b.playsPerDay; play++) {
      const before = balanceOf(party.room, me.id);
      const start = (await open(party, me, 'tavernDice'))!;
      expect(balanceOf(party.room, me.id)).toBe(before); // looking costs nothing
      const idx = play % b.stakes.length;
      const stake = b.stakes[idx]!;
      await answer(party, me, start.taskId, { moves: [idx] });
      expect(balanceOf(party.room, me.id)).toBe(before - stake);
      expect(ends(me).at(-1)).toMatchObject({ done: false, won: false });
      // A record only grows: another stake, or the same record again, is refused.
      await answer(party, me, start.taskId, { moves: [(idx + 1) % b.stakes.length, 0] });
      expect(reasons(me).at(-1)).toBe('BAD_REQUEST');
      await answer(party, me, start.taskId, { moves: [idx] });
      expect(reasons(me).at(-1)).toBe('BAD_REQUEST');
      const board = openStation(party.room, me.id)!;
      const { moves } = solveStation('dice', board.puzzle.solution) as { moves: number[] };
      const full = [idx, ...moves.slice(1)];
      const told = stationOutcome('dice', board.puzzle.solution, full)!;
      await answer(party, me, start.taskId, { moves: full });
      const end = ends(me).at(-1)!;
      expect(end.done).toBe(true);
      const paid = Math.floor(stake * Math.min(told.payoutMult, b.maxPayoutMult));
      expect(end.scrip ?? 0).toBe(paid);
      expect(balanceOf(party.room, me.id)).toBe(before - stake + paid);
      expect(balanceOf(party.room, me.id)).toBeGreaterThanOrEqual(before - stake);
    }
    expect(await open(party, me, 'tavernDice')).toBeNull();
    expect(reasons(me).at(-1)).toBe('NOTHING_THERE');
    expect(failing(party, 'scripConserved')).toEqual([]);
  });

  it('deals no board to an empty purse, and takes no stake the purse cannot cover', async () => {
    const { party, me } = await world();
    movePurse(party.room, me.id, TOWN, balanceOf(party.room, me.id), 'buy');
    expect(await open(party, me, 'tavernCards')).toBeNull();
    expect(reasons(me).at(-1)).toBe('NEED_SCRIP');
    movePurse(party.room, TOWN, me.id, 1, 'stake');
    const start = (await open(party, me, 'tavernCards'))!;
    await answer(party, me, start.taskId, { moves: [balance.minigames.cards.stakes.length - 1] });
    expect(reasons(me).at(-1)).toBe('NEED_SCRIP');
    expect(balanceOf(party.room, me.id)).toBe(1);
    expect(stationPlays(party.room, me.id, 'tavernCards').today).toBe(0);
  });

  it('a staked skill game pays twice the stake for a win and keeps the stake for a miss or a slow hand', async () => {
    const { party, me } = await world();
    const game = minigames.stations.tavernDarts!;
    const before = balanceOf(party.room, me.id);
    let start = (await open(party, me, 'tavernDarts'))!;
    expect(balanceOf(party.room, me.id)).toBe(before - game.stake!);
    await answer(party, me, start.taskId, right(party, me, start));
    expect(ends(me).at(-1)).toMatchObject({ won: true, scrip: game.stake! * game.payoutMult! });
    expect(balanceOf(party.room, me.id)).toBe(before + game.stake!);
    start = (await open(party, me, 'tavernDarts'))!;
    await answer(party, me, start.taskId, { marks: [99] });
    expect(ends(me).at(-1)).toMatchObject({ done: true, won: false, line: 'station.lost' });
    expect(balanceOf(party.room, me.id)).toBe(before);
    // A board left open past its time is swept as lost; nothing comes back.
    expect(await open(party, me, 'tavernDarts')).not.toBeNull();
    advance(party, S(game.boardS! + 2));
    await flush(party);
    expect(openStation(party.room, me.id)).toBeUndefined();
    expect(ends(me).at(-1)).toMatchObject({ done: true, won: false, line: 'station.late' });
    expect(balanceOf(party.room, me.id)).toBe(before - game.stake!);
    expect(failing(party, 'scripConserved')).toEqual([]);
  });
});

describe("station games: the well (the owner's table, A200)", () => {
  const b = balance.minigames.well;

  async function drop(party: Party, me: Human, band?: WellSolution['band']): Promise<End | null> {
    const start = await open(party, me, 'wellLuck');
    if (!start) return null;
    if (band) (openStation(party.room, me.id)!.puzzle.solution as WellSolution).band = band;
    await answer(party, me, start.taskId, { moves: [0] });
    return ends(me).at(-1)!;
  }

  it('costs 1 Scrip, then ten times the last, once a day and per seat', async () => {
    const { party, me } = await world(2);
    const before = balanceOf(party.room, me.id);
    expect((await drop(party, me, 'nothing'))?.line).toBe('well.nothing');
    expect(balanceOf(party.room, me.id)).toBe(before - wellPrice(b, 0));
    expect(await drop(party, me)).toBeNull();
    expect(reasons(me).at(-1)).toBe('NOTHING_THERE');
    party.room.state.round += 1;
    await drop(party, me, 'nothing');
    expect(balanceOf(party.room, me.id)).toBe(before - 1 - 10);
    party.room.state.round += 1;
    const start = (await open(party, me, 'wellLuck'))!;
    expect((start.public as { price: number }).price).toBe(100);
    // Another seat's first coin is still 1 Scrip.
    const other = party.humans[1]!;
    movePurse(party.room, TOWN, other.id, 5, 'stake');
    const theirs = (await open(party, other, 'wellLuck'))!;
    expect((theirs.public as { price: number }).price).toBe(1);
    expect(failing(party, 'scripConserved')).toEqual([]);
  });

  it('never shows the band before the coin drops', async () => {
    const { party, me } = await world();
    const start = (await open(party, me, 'wellLuck'))!;
    const solution = openStation(party.room, me.id)!.puzzle.solution as WellSolution;
    expect(JSON.stringify(start.public)).not.toContain(`"band":"${solution.band}","findDraw"`);
    expect(Object.keys(start.public as object).sort()).toEqual(['bands', 'price', 'spinS']);
  });

  it('luck is a silent charm; coin back returns what was paid; nothing is nothing', async () => {
    const { party, me } = await world();
    const before = balanceOf(party.room, me.id);
    const body = bodyOf(party.room, me.id)!;
    expect(hasEffect(body, 'charm')).toBe(false);
    expect(await drop(party, me, 'luck')).toMatchObject({ done: true, won: true, line: 'well.luck' });
    expect(hasEffect(body, 'charm')).toBe(true);
    party.room.state.round += 1;
    const mid = balanceOf(party.room, me.id);
    const end = await drop(party, me, 'coinBack');
    expect(end).toMatchObject({ won: true, scrip: 10, line: 'well.coinBack' });
    expect(balanceOf(party.room, me.id)).toBe(mid);
    expect(mid).toBe(before - 1);
  });

  it("the rare band gives one find, from the neutral list or the seat's own card's", async () => {
    const { party, me } = await world();
    const player = party.room.state.players.get(me.id)!;
    player.priv.inventory.slots.clear();
    const end = (await drop(party, me, 'rareItem'))!;
    expect(end.line).toBe('well.rareItem');
    expect(end.items).toHaveLength(1);
    const own = b.cardFinds[player.priv.role.roleId];
    expect([...b.finds, own]).toContain(end.items![0]!.item);
    expect(count(player, end.items![0]!.item)).toBe(1);
  });

  it('loitering adds suspicion with the NPC seats that see the figure, and with no one else', async () => {
    const { party, me } = await world();
    const at = propOf(party, 'wellLuck');
    const mem = npcMemory(party.room);
    const [near, far] = [...mem.ids] as [string, string];
    placeSeat(party, near, at.sceneId, at.x + 1, at.y);
    placeSeat(party, far, 'chapel', 5, 6);
    for (const id of mem.ids) if (id !== near && id !== far) placeSeat(party, id, 'chapel', 6, 6);
    const was = mem.brain(near).suspicion.get(me.id) ?? 0;
    const end = (await drop(party, me, 'loitering'))!;
    expect(end).toMatchObject({ done: true, won: false, line: 'well.loitering' });
    expect(simOf(party.room).players.get(near)!.sceneIdx).toBe(
      simOf(party.room).players.get(me.id)!.sceneIdx,
    );
    expect((mem.brain(near).suspicion.get(me.id) ?? 0) - was).toBe(b.loiterSuspicion);
    expect(mem.brain(far).suspicion.get(me.id) ?? 0).toBe(0);
  });
});

describe('station games: locks (R2)', () => {
  const honest = (pub: LockpickPublic) =>
    pub.setPoints.map((s, pin) => ({ t: 1 + pin, pin, lift: s, tension: 0.3 }));

  it('a picked chest stands open and gives up its draw to the picker alone', async () => {
    const { party, me } = await world(2);
    const player = party.room.state.players.get(me.id)!;
    player.priv.inventory.slots.clear();
    addStack(player, 'lockpicks', 1);
    const chest = scenes.widow_bedroom.props.find((q) => q.id === 'wb.blanket_chest')!;
    placeSeat(party, me.id, 'widow_bedroom', chest.x, chest.y + 1);
    advance(party, 1);
    await queued(party, me, C2S.hold, { action: 'interact', targetId: chest.id, on: true });
    advance(party, 1);
    await flush(party);
    const start = of<Start>(me, S2C.minigameStart).at(-1)!;
    expect(start.kind).toBe('lockpick');
    await answer(party, me, chest.id, { trace: honest(start.public as LockpickPublic) }, 6);
    expect(party.room.state.scenes.get('widow_bedroom')!.propStates.get(chest.id)?.state).toBe('open');
    expect(ends(me).at(-1)).toMatchObject({ taskId: chest.id, kind: 'lockpick', done: true, won: true });
    expect(ends(party.humans[1]!)).toEqual([]);
  });

  it('the three new locked doors of HollowMere pick like the study door', async () => {
    for (const id of ['cl.wine_door', 'wb.closet_door', 'mh.pantry_door'])
      expect(
        Object.values(scenes)
          .flatMap((s) => s.props)
          .find((q) => q.id === id)?.kind,
      ).toBe('lockedDoor');
  });

  it('a safe is cracked, never picked: the pick in the pocket changes nothing', async () => {
    const { party, me } = await world();
    const player = party.room.state.players.get(me.id)!;
    addStack(player, 'lockpicks', 1);
    const start = (await open(party, me, 'crackSafe'))!;
    expect(start.kind).toBe('safe');
    await answer(party, me, start.taskId, right(party, me, start));
    expect(ends(me).at(-1)).toMatchObject({ done: true, won: true });
    const scene = propOf(party, 'crackSafe').sceneId;
    expect(party.room.state.scenes.get(scene)!.propStates.get(start.taskId)?.state).toBe('open');
    expect(await open(party, me, 'crackSafe')).toBeNull();
    expect(reasons(me).at(-1)).toBe('NOTHING_THERE');
  });
});
