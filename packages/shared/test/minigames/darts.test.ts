// BUILDER-OWNED (docs/minigames/README.md): the `darts` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  DARTS_OP as OP,
  DARTS_STEP,
  check,
  dartsAdvance,
  dartsLanding,
  dartsLastTick,
  dartsMove,
  dartsReady,
  dartsReplay,
  dartsScoreAt,
  dartsStart,
  dartsSwayAt,
  generate,
  solve,
  type DartsThrow,
} from '../../src/rules/minigames/darts';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.darts;
const deal = (difficulty = 1, seed = 3) => generate(difficulty, mulberry32(seed), b);
const bull = (tick: number): DartsThrow => [tick, OP.throw, 0, 0];
const near = (n: number, s: number): number => Math.round(n / s);

describe('the darts kind', () => {
  it('deals one shake figure per dart and the numbers of the bases', () => {
    const { public: p } = deal();
    expect(p.throws).toBe(b.throws);
    expect(p.sways).toHaveLength(b.throws);
    expect([p.targetScore, p.bullFrac, p.ringFrac, p.midFrac, p.timeLimitS]).toEqual([
      b.targetScore,
      b.bullFrac,
      b.ringFrac,
      b.midFrac,
      b.timeLimitS,
    ]);
    // A different seed is a different figure; the same seed the same.
    expect(deal(1, 4).public.sways).not.toEqual(p.sways);
    expect(deal(1, 3)).toEqual(deal(1, 3));
  });

  it('keeps the solution apart from what is sent', () => {
    const board = deal();
    board.public.sways[0]!.x[0]!.amp = 99;
    expect(board.solution.sways[0]!.x[0]!.amp).not.toBe(99);
  });

  it('asks more and gives less as the difficulty rises: a higher score, fewer darts, a hand that tires and calms less', () => {
    const at = (d: number) => deal(d).public;
    expect([1, 2, 3, 4, 5].map((d) => at(d).throws)).toEqual([5, 5, 4, 4, 3]);
    for (let d = 2; d <= 5; d++) {
      expect(at(d).targetScore).toBeGreaterThan(at(d - 1).targetScore);
      expect(at(d).growPerS).toBeGreaterThan(at(d - 1).growPerS);
      expect(at(d).calmPerS).toBeLessThan(at(d - 1).calmPerS);
      expect(at(d).drainPerS).toBeGreaterThan(at(d - 1).drainPerS);
    }
    // Every difficulty can be won with the bull alone, so the score is within reach of a still hand.
    for (let d = 1; d <= 5; d++) expect(at(d).targetScore).toBeLessThanOrEqual(at(d).throws * b.bullScore);
    // The shake's figure never leaves the unit circle, and runs quicker with the level.
    for (let d = 1; d <= 5; d++)
      for (const s of at(d).sways)
        for (let t = 0; t < 90; t += 0.37) {
          const o = dartsSwayAt(s, t);
          expect(Math.hypot(o.x, o.y)).toBeLessThanOrEqual(1 + 1e-9);
        }
    expect(Math.min(...at(5).sways[0]!.x.map((w) => w.periodS))).toBeLessThan(b.swayPeriodS);
  });

  it('scores the bull, the inner ring, the middle ring, the rim and nothing off the board', () => {
    const { solution: s } = deal();
    expect(dartsScoreAt(s, 0, 0)).toBe(b.bullScore);
    expect(dartsScoreAt(s, b.bullFrac, 0)).toBe(b.bullScore);
    expect(dartsScoreAt(s, b.bullFrac + 0.01, 0)).toBe(b.ringScore);
    expect(dartsScoreAt(s, 0, -(b.ringFrac + 0.01))).toBe(b.midScore);
    expect(dartsScoreAt(s, b.midFrac + 0.01, 0)).toBe(b.boardScore);
    expect(dartsScoreAt(s, 0.8, 0.8)).toBe(0);
  });
});

describe('the hand: tremor and breath', () => {
  const { solution: s } = deal(3);
  const open = () => dartsStart(s);

  it('starts with a small tremor and a full breath, and the tremor builds while the arm is held out', () => {
    const st = open();
    expect([st.tremor, st.breath]).toEqual([b.tremorStart, 1]);
    dartsAdvance(s, st, 50);
    expect(st.tremor).toBeCloseTo(b.tremorStart + s.growPerS * 50 * DARTS_STEP, 9);
    dartsAdvance(s, st, 100000);
    expect(st.outcome).toBe('late');
    const long = open();
    dartsAdvance(s, long, 2000);
    expect(long.tremor).toBe(b.tremorMax);
  });

  it('calms under Steady and spends breath, which comes back when it is let go', () => {
    const st = open();
    dartsAdvance(s, st, 100);
    const wide = st.tremor;
    expect(dartsMove(s, st, 100, OP.steady)).toBe(true);
    dartsAdvance(s, st, 150);
    expect(st.tremor).toBeLessThan(wide);
    expect(st.breath).toBeCloseTo(1 - s.drainPerS * 50 * DARTS_STEP, 9);
    expect(dartsMove(s, st, 150, OP.release)).toBe(true);
    const spent = st.breath;
    dartsAdvance(s, st, 200);
    expect(st.breath).toBeGreaterThan(spent);
    expect(st.tremor).toBeGreaterThan(b.tremorFloor);
  });

  it('never calms below the floor, and runs out of breath: the Steady lets go and needs breathMin back', () => {
    const st = open();
    expect(dartsMove(s, st, 0, OP.steady)).toBe(true);
    while (!st.winded) dartsAdvance(s, st, st.tick + 1);
    expect(st.breath).toBe(0);
    expect(st.tremor).toBe(b.tremorFloor);
    // Winded, the tremor grows again though the hand is still on the Steady.
    const t0 = st.tremor;
    dartsAdvance(s, st, st.tick + 20);
    expect(st.tremor).toBeGreaterThan(t0);
    expect(dartsMove(s, st, st.tick, OP.steady)).toBe(false);
    expect(dartsMove(s, st, st.tick, OP.release)).toBe(true);
    // Taken again at once there is no breath for it; later there is.
    expect(dartsMove(s, st, st.tick, OP.steady)).toBe(false);
    dartsAdvance(s, st, st.tick + Math.ceil(b.breathMin / s.refillPerS / DARTS_STEP) + 1);
    expect(dartsMove(s, st, st.tick, OP.steady)).toBe(true);
    expect(st.tremor).toBeGreaterThanOrEqual(b.tremorFloor);
  });

  it('lands a dart at the aim plus the figure scaled by the tremor, never further than the tremor from the aim', () => {
    const st = open();
    dartsAdvance(s, st, 60);
    const at = dartsLanding(s, st, 0.2, -0.3);
    const off = dartsSwayAt(s.sways[0]!, 60 * DARTS_STEP);
    expect(at.x).toBeCloseTo(0.2 + off.x * st.tremor, 9);
    expect(at.y).toBeCloseTo(-0.3 + off.y * st.tremor, 9);
    for (let k = 0; k < 400; k += 7) {
      const q = open();
      dartsAdvance(s, q, k);
      const l = dartsLanding(s, q, 0, 0);
      expect(Math.hypot(l.x, l.y)).toBeLessThanOrEqual(q.tremor + 1e-9);
    }
  });

  it('draws the arm back after a dart: the next cannot leave before gapS, and the tremor starts again', () => {
    const st = open();
    dartsAdvance(s, st, 200);
    expect(st.tremor).toBeGreaterThan(b.tremorStart);
    expect(dartsMove(s, st, 200, OP.throw, 0, 0)).toBe(true);
    expect(st.tremor).toBe(b.tremorStart);
    expect(dartsReady(s, st)).toBe(false);
    expect(dartsMove(s, st, 201, OP.throw, 0, 0)).toBe(false);
    expect(dartsMove(s, st, 200 + Math.ceil(b.gapS / DARTS_STEP), OP.throw, 0, 0)).toBe(true);
  });
});

describe('the record', () => {
  it('replays a bull held with Steady, and a dart thrown at the first tick from a rested hand', () => {
    const { solution: s } = deal(1);
    // Thrown at the open the tremor is tremorStart, inside the bull: a bull.
    const st = dartsReplay(s, { log: [bull(0)] });
    expect(st?.landed.map((d) => d.score)).toEqual([b.bullScore]);
    expect(st?.outcome).toBe('play');
    const gap = Math.ceil(b.gapS / DARTS_STEP);
    const won = dartsReplay(s, { log: [bull(0), bull(gap)] });
    expect(won?.total).toBe(100);
    expect(won?.outcome).toBe('won');
    expect(check(s, { log: [bull(0), bull(gap)] })).toBe(true);
    // A record may stop as soon as the score is made, and goes no further after it.
    expect(dartsReplay(s, { log: [bull(0), bull(gap), bull(gap * 2)] })).toBeNull();
  });

  it('loses on a spent hand: every dart thrown and short of the score', () => {
    const { solution: s } = deal(1);
    const gap = Math.ceil(b.gapS / DARTS_STEP);
    const rim = Array.from({ length: s.throws }, (_, i): DartsThrow => [i * gap, OP.throw, 0.9, 0]);
    const st = dartsReplay(s, { log: rim });
    expect(st?.outcome).toBe('spent');
    expect(st?.total).toBeLessThan(s.targetScore);
    expect(check(s, { log: rim })).toBe(false);
    // Held in the far corner a dart flies off the board whatever the shake.
    const wide = dartsReplay(s, { log: [[0, OP.throw, s.reach, s.reach]] });
    expect(wide?.landed[0]?.score).toBe(0);
  });

  it('accepts the solved record on every difficulty and seed, and no shorter one', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 25; seed++) {
        const { solution: s } = deal(d, seed);
        const a = solve(s);
        expect(check(s, a), `d${d} s${seed}`).toBe(true);
        const st = dartsReplay(s, a)!;
        expect(st.landed.length).toBeLessThanOrEqual(s.throws);
        expect(JSON.parse(JSON.stringify(a))).toEqual(a);
        for (let n = 0; n < a.log.length; n++) expect(check(s, { log: a.log.slice(0, n) })).toBe(false);
      }
  });

  it('refuses a record that is not a play of this board', () => {
    const { solution: s } = deal(2);
    const last = dartsLastTick(s);
    const gap = Math.ceil(b.gapS / DARTS_STEP);
    const bad: unknown[] = [
      // Not a record at all.
      null,
      undefined,
      true,
      'done',
      7,
      [],
      {},
      { done: true },
      { assist: true },
      { log: 'x' },
      { log: [null] },
      { log: [[]] },
      { log: [[1]] },
      { log: [['1', OP.steady]] },
      { log: [[Number.NaN, OP.steady]] },
      { log: [[1, 9]] },
      { log: [[1.5, OP.steady]] },
      { log: [[-1, OP.steady]] },
      // A throw with no aim, a Steady with one, an aim not a number, an aim out of reach.
      { log: [[0, OP.throw]] },
      { log: [[0, OP.steady, 0, 0]] },
      { log: [[0, OP.throw, 'a', 0]] },
      { log: [[0, OP.throw, 0, Number.NaN]] },
      { log: [[0, OP.throw, s.reach + 0.1, 0]] },
      { log: [[0, OP.throw, 0, -s.reach - 0.1]] },
      // Out of order, a Steady twice, a release with none held, a throw before the arm is back.
      {
        log: [
          [5, OP.steady],
          [3, OP.release],
        ],
      },
      {
        log: [
          [1, OP.steady],
          [2, OP.steady],
        ],
      },
      { log: [[1, OP.release]] },
      { log: [bull(0), bull(gap - 1)] },
      { log: [bull(0), bull(0)] },
      // After the time, more than the cap, more darts than the board has.
      { log: [bull(last + 1)] },
      { log: Array.from({ length: 5000 }, () => bull(0)) },
      { log: Array.from({ length: s.throws + 1 }, (_, i) => bull(i * gap)) },
    ];
    for (const junk of bad) {
      expect(dartsReplay(s, junk), JSON.stringify(junk)).toBeNull();
      expect(check(s, junk), JSON.stringify(junk)).toBe(false);
    }
    // Another board's solved record misses this one.
    expect(check(s, solve(deal(2, 99).solution))).toBe(true);
    expect(check(deal(5, 3).solution, solve(deal(1, 3).solution))).toBe(false);
  });

  it('is the same play on the widget and on the server: one step, whatever the order the clock is driven in', () => {
    const { solution: s } = deal(3, 7);
    const a = dartsStart(s);
    const c = dartsStart(s);
    dartsAdvance(s, a, 400);
    for (let k = 1; k <= 400; k++) dartsAdvance(s, c, k);
    expect(a).toEqual(c);
    expect(near(a.tremor, 1e-9)).toBe(near(c.tremor, 1e-9));
  });
});
