import type { ColyseusTestServer } from '@colyseus/testing';
import { balance } from '@wdi/content';
import {
  C2S,
  Phase,
  S2C,
  TICK_RATE,
  type CratesPublic,
  type PourPublic,
  type RefusalFrame,
  type TapPublic,
} from '@wdi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { avatarMemory } from '../src/sim/Avatars';
import { bodyOf } from '../src/sim/body/state';
import { handleStrike } from '../src/sim/body/fists';
import { healthBand } from '../src/sim/inspect/read';
import { balanceOf } from '../src/sim/economy/purse';
import { strengthOf } from '../src/sim/JailGames';
import { isJailed } from '../src/sim/law/Jail';
import { cuffSeat } from '../src/sim/law/Manhunt';
import { handlePetitionOpen, handlePetitionSign } from '../src/sim/law/Petition';
import { figuresOf } from '../src/sim/townsfolk/figures';
import {
  type Party,
  advance,
  allTownsfolk,
  bootNpcServer,
  holdPhase,
  lobbyOf,
  pauseClock,
  placeSeat,
  send,
  start,
  toWorld,
  flush,
  queued,
} from './npcHelpers';
import { fitting, tried } from './tribunalHelpers';
import { playTicks } from './playHelpers';

/**
 * The county jail's games (round 10, D8; GDD 3.27): the gym (Strength), the yard fight (maximum health or a little
 * purse) and scrubbing (a wage), each once a day. The boards are the stations' own, answered
 * here from what the client is sent.
 */

const S = (s: number): number => Math.round(s * TICK_RATE);

let colyseus: ColyseusTestServer;
let release: () => Promise<void>;
beforeAll(async () => ({ colyseus, release } = await bootNpcServer()));
afterAll(async () => release());
beforeEach(async () => colyseus.cleanup());

/** Four humans by day; seat 3 is cuffed and walked into the cell, beside the three props. */
async function cell(): Promise<{ party: Party; seat: string }> {
  const party = await lobbyOf(colyseus, 4);
  await send(party.humans[0]!, C2S.lobbyAddNpc);
  await start(party);
  await toWorld(party);
  pauseClock(party.room);
  allTownsfolk(party.room);
  holdPhase(party, Phase.day, 3600);
  party.humans.forEach((h, i) => placeSeat(party, h.id, 'overworld', 34 + i, 21));
  for (const f of figuresOf(party.room).values()) if (f.kind === 'constable') f.dead = true;
  advance(party, 1);
  const [a, b, c, d] = party.humans.map((h) => h.id) as [string, string, string, string];
  handlePetitionOpen(party.room, a, { accused: d, charge: 'robbery', entries: fitting(party, a, d) });
  for (const id of [b, c]) handlePetitionSign(party.room, id, { id: party.room.state.petition.id });
  advance(party, 1);
  cuffSeat(party.room, d);
  advance(party, S(balance.jail.walkS) + 1);
  tried(party, d); // B6a: the cell opened the Tribunal (6Z's grant)
  return { party, seat: d };
}

const PROPS = {
  gym: ['cj.barbell', 9, 4],
  yard: ['cj.sparring_post', 9, 6],
  scrub: ['cj.scrub_pail', 2, 6],
} as const;

const human = (party: Party, seat: string) => party.humans.find((h) => h.id === seat)!;
const starts = (party: Party, seat: string) =>
  human(party, seat).log.filter((m) => m.type === S2C.minigameStart);
const reasons = (party: Party, seat: string): string[] =>
  human(party, seat)
    .log.filter((m) => m.type === 'error')
    .map((m) => String((m.payload as RefusalFrame).reason));

/** Stands at the game's prop and holds the interact; returns the board the client was sent, if one was. */
async function open(
  party: Party,
  seat: string,
  game: keyof typeof PROPS,
): Promise<{ kind: string; public: unknown } | null> {
  const [id, x, y] = PROPS[game];
  placeSeat(party, seat, 'cj_cell', x, y);
  advance(party, 1);
  const before = starts(party, seat).length;
  await queued(party, human(party, seat), C2S.hold, { action: 'interact', targetId: id, on: true });
  advance(party, 1);
  await flush(party);
  const sent = starts(party, seat);
  return sent.length > before ? (sent.at(-1)!.payload as { kind: string; public: unknown }) : null;
}

/** The answer that wins a board, read off what the client is sent. */
function solve(kind: string, pub: unknown): unknown {
  const mid = (start: number, frac: number) => start + frac / 2;
  if (kind === 'tap') {
    const s = pub as TapPublic;
    return { taps: s.bands.map((band, i) => (i + mid(band, s.bandFrac) / 2) * s.periodS) };
  }
  if (kind === 'crates') {
    const s = pub as CratesPublic;
    return { placed: s.steps, stop: mid(s.bandStart, s.bandFrac) };
  }
  const s = pub as PourPublic;
  return { holdsS: s.bands.map((band) => mid(band, s.bandFrac) / s.ratePerS) };
}

async function answer(party: Party, seat: string, game: keyof typeof PROPS, payload: unknown): Promise<void> {
  await queued(party, human(party, seat), 'minigame.result', { taskId: PROPS[game][0], answer: payload });
  advance(party, 1);
  await flush(party);
}

async function play(party: Party, seat: string, game: keyof typeof PROPS, secondsIn = 2): Promise<void> {
  const board = await open(party, seat, game);
  expect(board).not.toBeNull();
  const right = solve(board!.kind, board!.public);
  // A hand takes as long as its record says (A630).
  advance(party, Math.max(S(secondsIn), playTicks(board!.kind, board!.public, right)));
  await answer(party, seat, game, right);
}

const nextDay = (party: Party): void => {
  party.room.state.round += 1;
};

describe('the jail games (GDD 3.27)', () => {
  it("opens each game on the stations' own board: the gym a tap, the yard crates, scrubbing a pour", async () => {
    const { party, seat } = await cell();
    expect((await open(party, seat, 'gym'))?.kind).toBe('tap');
    expect((await open(party, seat, 'yard'))?.kind).toBe('crates');
    expect((await open(party, seat, 'scrub'))?.kind).toBe('pour');
  });

  it('gives Strength for the match, once a day, and a harder fist', async () => {
    const { party, seat } = await cell();
    await play(party, seat, 'gym');
    expect(strengthOf(party.room, seat)).toBe(balance.jail.gym.damage);
    // The same day: refused, and no board is sent.
    expect(await open(party, seat, 'gym')).toBeNull();
    expect(reasons(party, seat).at(-1)).toBe('NOTHING_THERE');
    nextDay(party);
    await play(party, seat, 'gym');
    expect(strengthOf(party.room, seat)).toBe(balance.jail.gym.damage); // one Strength: it does not stack

    // Out on the square, the same fist lands two harder.
    const [a, , ,] = party.humans.map((h) => h.id);
    const victim = party.humans[0]!.id === seat ? a! : a!;
    placeSeat(party, seat, 'overworld', 34, 22);
    placeSeat(party, victim, 'overworld', 35, 22);
    advance(party, 2);
    const handle = avatarMemory(party.room).handleOf.get(victim)!;
    const hp = bodyOf(party.room, victim)!.hp;
    handleStrike(party.room, seat, { targetId: handle });
    expect(hp - bodyOf(party.room, victim)!.hp).toBeCloseTo(
      balance.body.damage.strike.dmg + balance.jail.gym.damage,
      5,
    );
  });

  it('pays a won yard fight from the town and spends it for the day', async () => {
    const { party, seat } = await cell();
    const purse = balanceOf(party.room, seat);
    await play(party, seat, 'yard');
    expect(balanceOf(party.room, seat)).toBeGreaterThan(purse);
    expect(bodyOf(party.room, seat)!.maxHp).toBe(balance.body.maxHp);
    expect(await open(party, seat, 'yard')).toBeNull();
  });

  it('costs maximum health on a wrong or a slow answer, to the floor and no lower', async () => {
    const { party, seat } = await cell();
    const y = balance.jail.yard;
    await open(party, seat, 'yard');
    await answer(party, seat, 'yard', { placed: 99, stop: 5 }); // wrong
    expect(bodyOf(party.room, seat)!.maxHp).toBe(balance.body.maxHp - y.maxHpLoss);
    expect(bodyOf(party.room, seat)!.hp).toBeLessThanOrEqual(bodyOf(party.room, seat)!.maxHp);
    expect(bodyOf(party.room, seat)!.hp).toBeGreaterThan(0);
    nextDay(party);
    await play(party, seat, 'yard', y.boardS + 2); // right, but slow
    expect(bodyOf(party.room, seat)!.maxHp).toBe(
      Math.max(y.maxHpFloor, balance.body.maxHp - 2 * y.maxHpLoss),
    );
    for (let i = 0; i < 3; i++) {
      nextDay(party);
      await play(party, seat, 'yard', y.boardS + 2);
    }
    expect(bodyOf(party.room, seat)!.maxHp).toBe(y.maxHpFloor);
  });

  it('loses a yard board that is opened and never answered, and an 80/80 seat still reads unhurt', async () => {
    const { party, seat } = await cell();
    const y = balance.jail.yard;
    expect(await open(party, seat, 'yard')).not.toBeNull();
    advance(party, S(y.boardS) - 5);
    expect(bodyOf(party.room, seat)!.maxHp).toBe(balance.body.maxHp); // still open
    advance(party, 10);
    expect(bodyOf(party.room, seat)!.maxHp).toBe(balance.body.maxHp - y.maxHpLoss);
    nextDay(party);
    await open(party, seat, 'yard');
    advance(party, S(y.boardS) + 2);
    const body = bodyOf(party.room, seat)!;
    expect(body.maxHp).toBe(y.maxHpFloor);
    body.hp = body.maxHp;
    expect(healthBand(party.room, seat)).toBe('unhurt');
  });

  it('pays scrubbing a wage and moves no release', async () => {
    const { party, seat } = await cell();
    const priv = party.room.state.players.get(seat)!.priv;
    const until = priv.jailUntilTick;
    const purse = balanceOf(party.room, seat);
    await play(party, seat, 'scrub');
    expect(balanceOf(party.room, seat)).toBeGreaterThan(purse);
    expect(priv.jailUntilTick).toBe(until);
    expect(isJailed(party.room, seat)).toBe(true);
  });

  it('refuses a seat out of reach of the prop', async () => {
    const { party, seat } = await cell();
    placeSeat(party, seat, 'cj_cell', 2, 2);
    advance(party, 1);
    await queued(party, human(party, seat), C2S.hold, {
      action: 'interact',
      targetId: PROPS.gym[0],
      on: true,
    });
    advance(party, 1);
    await flush(party);
    expect(starts(party, seat)).toHaveLength(0);
    expect(reasons(party, seat)).toContain('TOO_FAR');
  });
});
