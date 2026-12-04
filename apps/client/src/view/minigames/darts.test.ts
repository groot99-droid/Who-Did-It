// BUILDER-OWNED (docs/minigames/README.md): the `darts` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import {
  DARTS_STEP,
  checkMinigame,
  generateMinigame,
  mulberry32,
  type DartsPublic,
  type MinigameBases,
} from '@wdi/shared/rules';
import { MINIGAME_COPY } from '../../ui/copy/minigames';
import { DartsModel, nextLine, ringAt } from './darts';

const bases: MinigameBases = balance.minigames;
const spec = balance.minigames.darts;
const deal = (difficulty = 2, seed = 4) => generateMinigame('darts', difficulty, mulberry32(seed), bases);
const open = (difficulty = 2, seed = 4) => {
  const puzzle = deal(difficulty, seed);
  return { puzzle, m: new DartsModel(puzzle.public as DartsPublic) };
};

/** Lets the clock run until the arm is back, in half-second steps no frame would be bigger than. */
function untilReady(m: DartsModel): void {
  while (!m.ready && !m.done) m.tick1(0.02);
}
/** Holds Steady until the tremor is inside the bull (or the breath is gone), lets go and throws at the bull. */
function bullThrow(m: DartsModel): number | null {
  untilReady(m);
  m.setAim(0, 0);
  if (m.tremor > m.pub.bullFrac * 0.8) {
    // Rest until the breath can take the whole calming, then hold.
    while (m.breath < 0.99) m.tick1(0.02);
    m.steady(true);
    for (let i = 0; i < 4000 && m.tremor > m.pub.bullFrac * 0.8 && !m.winded; i++) m.tick1(0.02);
  }
  return m.throw();
}

describe('the darts widget', () => {
  it('opens on the numbers of the board: a goal, the darts in hand, a still aim at the bull, and nothing counting down', () => {
    const { puzzle, m } = open();
    const pub = puzzle.public as DartsPublic;
    expect([pub.throws, pub.targetScore, pub.timeLimitS]).toEqual([
      spec.throws,
      spec.targetScore + spec.targetPerLevel,
      spec.timeLimitS,
    ]);
    expect(m.aim).toEqual({ x: 0, y: 0 });
    expect(m.left).toBe(pub.throws);
    expect(m.total).toBe(0);
    expect(m.held).toBe(false);
    expect(m.breath).toBe(1);
    // The first dart needs no waiting for, and an empty record is no win.
    expect(m.ready).toBe(true);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('puts the aim where it is told, inside the reach, and the cross is the aim plus the shake', () => {
    const { m } = open();
    m.setAim(0.3, -0.2);
    expect(m.aim).toEqual({ x: 0.3, y: -0.2 });
    m.moveAim(0.1, 0);
    expect(m.aim.x).toBeCloseTo(0.4, 9);
    m.setAim(9, -9);
    expect(m.aim).toEqual({ x: m.pub.reach, y: -m.pub.reach });
    m.setAim(0, 0);
    m.tick1(0.5);
    const c = m.cross;
    expect(Math.hypot(c.x, c.y)).toBeLessThanOrEqual(m.tremor + 1e-9);
    m.tick1(0.3);
    expect(m.cross).not.toEqual(c);
  });

  it('builds a shake while the arm is held out, and Steady calms it at the cost of breath, which comes back', () => {
    const { m } = open(3);
    const start = m.tremor;
    m.tick1(1);
    const wide = m.tremor;
    expect(wide).toBeGreaterThan(start);
    expect(m.steady(true)).toBe(true);
    m.tick1(0.6);
    expect(m.tremor).toBeLessThan(wide);
    expect(m.breath).toBeLessThan(1);
    const spent = m.breath;
    expect(m.steady(false)).toBe(true);
    m.tick1(1);
    expect(m.breath).toBeGreaterThan(spent);
    // The ring only ever grows back: the sure score falls as it does.
    expect(m.sure).toBeLessThanOrEqual(m.pub.bullScore);
  });

  it('runs out of breath: the Steady lets go of itself, and cannot be taken again at once', () => {
    const { m } = open(5);
    expect(m.steady(true)).toBe(true);
    for (let i = 0; i < 400 && !m.winded; i++) m.tick1(0.02);
    expect(m.winded).toBe(true);
    expect(nextLine(m)).toBe(MINIGAME_COPY['minigame.darts.next.winded']);
    expect(m.steady(true)).toBe(false);
    expect(m.steady(false)).toBe(true);
    expect(m.steady(true)).toBe(false);
    // The record has the two moves that were taken and none of those that were refused.
    expect(m.answer().log.map((l) => l[1])).toEqual([0, 1]);
  });

  it('throws at the aim plus the shake of that moment, and draws the arm back before the next', () => {
    const { puzzle, m } = open(1);
    m.tick1(0.2);
    m.setAim(0, 0);
    const where = m.cross;
    const score = m.throw();
    expect(score).toBeGreaterThan(0);
    expect(m.landed).toHaveLength(1);
    expect(m.landed[0]).toMatchObject({ x: where.x, y: where.y, score });
    expect(m.left).toBe(m.pub.throws - 1);
    expect(m.ready).toBe(false);
    expect(m.throw()).toBeNull();
    m.tick1(m.pub.gapS + DARTS_STEP * 2);
    expect(m.ready).toBe(true);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
  });

  it('wins with the bull held under a still hand on every difficulty, and the rule accepts the record', () => {
    for (let d = 1; d <= 5; d++) {
      const { puzzle, m } = open(d, d);
      while (!m.done) expect(bullThrow(m)).toBe(spec.bullScore);
      expect(m.won).toBe(true);
      expect(m.total).toBeGreaterThanOrEqual(m.pub.targetScore);
      expect(m.outcome).toBe('won');
      expect(checkMinigame(puzzle, m.answer()), `d${d}`).toBe(true);
      // A finished board takes no more darts and no more moves.
      expect(m.throw()).toBeNull();
      expect(m.steady(true)).toBe(false);
      expect(nextLine(m)).toContain(String(m.total));
    }
  });

  it('loses on the rim with every dart thrown, and the rule refuses the record', () => {
    const { puzzle, m } = open(2);
    while (!m.done) {
      untilReady(m);
      m.setAim(0.8, 0);
      m.throw();
    }
    expect(m.outcome).toBe('spent');
    expect(m.won).toBe(false);
    expect(m.left).toBe(0);
    expect(m.total).toBe(m.pub.throws * m.pub.boardScore);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
    expect(nextLine(m)).toBe(
      MINIGAME_COPY['minigame.darts.lost']
        .replace('{total}', String(m.total))
        .replace('{target}', String(m.pub.targetScore)),
    );
  });

  it('ends when the time runs out, with what was thrown', () => {
    const { puzzle, m } = open();
    expect(bullThrow(m)).not.toBeNull();
    for (let i = 0; i < 3000 && !m.done; i++) m.tick1(0.05);
    expect(m.outcome).toBe('late');
    expect(m.timeLeft).toBe(0);
    expect(m.throw()).toBeNull();
    expect(m.answer().log.length).toBeGreaterThan(0);
    expect(checkMinigame(puzzle, m.answer())).toBe(false);
    expect(nextLine(m)).toBe(
      MINIGAME_COPY['minigame.darts.late']
        .replace('{total}', String(m.total))
        .replace('{target}', String(m.pub.targetScore)),
    );
  });

  it("tells the hand what to do next, in the deck's own lines", () => {
    const { m } = open(2);
    // Opens on a tremor inside the inner ring but outside the bull: it is safe for the ring.
    expect(m.sure).toBe(m.pub.ringScore);
    expect(nextLine(m)).toBe(
      MINIGAME_COPY['minigame.darts.next.sure'].replace('{score}', String(m.pub.ringScore)),
    );
    // An aim off the bull, with the shake on top, can fall out of the inner ring.
    m.setAim(0.25, 0);
    expect(m.sure).toBeLessThan(m.pub.ringScore);
    expect(nextLine(m)).toBe(MINIGAME_COPY['minigame.darts.next.shaky']);
    m.setAim(0, 0);
    m.steady(true);
    m.tick1(0.1);
    expect(nextLine(m)).toBe(MINIGAME_COPY['minigame.darts.next.calming']);
    for (let i = 0; i < 200 && m.sure < m.pub.bullScore && !m.winded; i++) m.tick1(0.02);
    expect(m.sure).toBe(m.pub.bullScore);
    expect(nextLine(m)).toBe(MINIGAME_COPY['minigame.darts.next.bull']);
    m.throw();
    expect(nextLine(m)).toBe(MINIGAME_COPY['minigame.darts.next.back']);
  });

  it('names the ring a dart is in', () => {
    const pub = deal().public as DartsPublic;
    expect(ringAt(pub, 0, 0)).toBe('bull');
    expect(ringAt(pub, pub.ringFrac - 0.01, 0)).toBe('inner');
    expect(ringAt(pub, 0, pub.midFrac - 0.01)).toBe('mid');
    expect(ringAt(pub, pub.midFrac + 0.01, 0)).toBe('rim');
    expect(ringAt(pub, 0.9, 0.9)).toBe('off');
  });

  it('reads every dart as the rule does: the same verdict for two hundred loose hands', () => {
    const rng = mulberry32(11);
    let wins = 0;
    for (let n = 0; n < 200; n++) {
      const { puzzle, m } = open(1 + (n % 5), 100 + n);
      let guard = 0;
      while (!m.done && guard++ < 200) {
        // A hand that dithers, steadies now and then, aims roughly and lets go when it likes.
        m.tick1(0.1 + rng() * 2.5);
        if (rng() < 0.5) m.steady(!m.held);
        m.tick1(rng() * 1.5);
        m.setAim((rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3);
        if (rng() < 0.8) m.throw();
      }
      if (!m.done) m.tick1(1000);
      expect(checkMinigame(puzzle, m.answer()), `board ${n}`).toBe(m.won);
      if (m.won) wins += 1;
    }
    // Loose hands win some and lose some: the board is neither a gift nor a wall.
    expect(wins).toBeGreaterThan(5);
    expect(wins).toBeLessThan(190);
  });
});
