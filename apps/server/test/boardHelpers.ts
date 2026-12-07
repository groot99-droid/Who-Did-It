import { TICK_RATE, C2S, RATE_LIMITS } from '@wdi/shared';
import {
  ACTS,
  breakRule,
  chop,
  dig,
  forage,
  pry,
  saw,
  sharpen,
  type Act,
  type Ev,
  type GatherKind,
  type Machine,
  type PracticeRecord,
} from '@wdi/shared/rules/gather';
import { gatherSpanS, openBoardOf } from '../src/sim/interact/boards';
import { type Human, type Party, advance, flush, queued } from './npcHelpers';

/**
 * R13.3 (A629): a hand that plays a gathering board well. Each kind's policy reads the machine the server judges with,
 * as a player reads the board, and says which actions it holds and which it taps; the driver writes every press and
 * release down at the tick it falls on, so the record replays the same game the policy played.
 */

type Hand = { hold: (a: Act, down: boolean) => void; tap: (a: Act) => void };
type Policy<M> = (m: M, hand: Hand) => void;

const toward = (hand: Hand, lo: Act, hi: Act, d: number, dead: number): void => {
  hand.hold(hi, d > dead);
  hand.hold(lo, d < -dead);
};

const POLICIES: Record<GatherKind, { make: (p: never) => Machine; policy: Policy<never> }> = {
  chop: {
    make: (p) => new chop.ChopMachine(p),
    policy: ((m: chop.ChopMachine, hand) => {
      if (!m.swinging) {
        hand.tap(m.notch === -1 ? 'left' : 'right');
        hand.hold('a', true);
      } else if (m.meter >= 1 - m.p.band / 2) hand.hold('a', false);
    }) as Policy<never>,
  },
  break: {
    make: (p) => new breakRule.BreakMachine(p),
    policy: ((m: breakRule.BreakMachine, hand) => {
      const c = m.crack;
      const v = m.p.aimPerS * m.p.dt;
      toward(hand, 'left', 'right', c.x - m.rx, v / 2);
      toward(hand, 'down', 'up', c.y - m.ry, v / 2);
      if (m.swingT < 0 && Math.hypot(c.x - m.rx, c.y - m.ry) < m.p.radius / 3) hand.tap('a');
    }) as Policy<never>,
  },
  pry: {
    make: (p) => new pry.PryMachine(p),
    policy: ((m: pry.PryMachine, hand) => hand.hold('a', m.gauge < m.give)) as Policy<never>,
  },
  saw: {
    make: (p) => new saw.SawMachine(p),
    policy: ((m: saw.SawMachine, hand) => {
      if (m.lastSide === 0) return hand.tap('left');
      if (m.tick - m.lastTick >= Math.round(m.p.strokeS / m.p.dt))
        hand.tap(m.lastSide === -1 ? 'right' : 'left');
    }) as Policy<never>,
  },
  sharpen: {
    make: (p) => new sharpen.SharpenMachine(p),
    policy: ((m: sharpen.SharpenMachine, hand) =>
      toward(hand, 'right', 'left', m.angle, m.p.band / 3)) as Policy<never>,
  },
  forage: {
    make: (p) => new forage.ForageMachine(p),
    policy: ((m: forage.ForageMachine, hand) => {
      const next = m.p.plants.findIndex((x, i) => x === 1 && !m.picked[i]);
      if (next < 0) return;
      while (m.cursor < next) hand.tap('right');
      while (m.cursor > next) hand.tap('left');
      hand.tap('a');
    }) as Policy<never>,
  },
  dig: {
    make: (p) => new dig.DigMachine(p),
    policy: ((m: dig.DigMachine, hand) => hand.hold('a', m.depth < m.ore)) as Policy<never>,
  },
};

/** A winning record of a gathering board, played from its solution. */
export function winRecord(kind: GatherKind, solution: unknown): PracticeRecord {
  const { make, policy } = POLICIES[kind];
  const m = make(solution as never);
  const p = solution as { dt: number; maxS: number };
  const events: Ev[] = [];
  const held = new Set<Act>();
  const press = (a: Act, down: boolean) => {
    events.push([m.tick, ACTS.indexOf(a), down ? 1 : 0]);
    m.input(a, down);
  };
  const hand: Hand = {
    hold: (a, down) => {
      if (held.has(a) === down) return;
      if (down) held.add(a);
      else held.delete(a);
      press(a, down);
    },
    tap: (a) => {
      press(a, true);
      press(a, false);
    },
  };
  const maxTicks = Math.round(p.maxS / p.dt);
  while (!m.done && m.tick < maxTicks) {
    policy(m as never, hand);
    if (!m.done) m.step();
  }
  if (!m.won) throw new Error(`the ${kind} policy lost its board`);
  return { events };
}

/** A record that plays nothing: always a wrong answer. */
export const emptyRecord = (): PracticeRecord => ({ events: [] });

/**
 * Answers `h`'s open gathering board: with a winning record unless `record` is given, after waiting as long as the
 * record says (A630), less what the board has been open.
 */
export async function answerBoard(party: Party, h: Human, record?: PracticeRecord): Promise<void> {
  const open = openBoardOf(party.room, h.id);
  if (!open) throw new Error('no board open');
  advance(party, Math.ceil(TICK_RATE / RATE_LIMITS[C2S.minigameResult]!));
  const rec = record ?? winRecord(open.gather!.kind, open.gather!.solution);
  const spanS = gatherSpanS(open.gather!.kind, open.gather!.solution, rec);
  const need = Math.ceil(spanS * TICK_RATE) - (party.room.state.tick - open.startTick);
  if (need > 0) advance(party, need);
  await queued(party, h, C2S.minigameResult, { taskId: open.taskId, answer: rec });
  advance(party, 1);
  await flush(party);
}
