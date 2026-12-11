// BUILDER-OWNED (docs/minigames/README.md): the `peel` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { PeelPublic } from '@wdi/shared/rules';
import { MINIGAME_COPY } from '../../ui/copy/minigames';
import { PeelModel, peelLine } from './peel';

const bases: MinigameBases = balance.minigames;
const DT = 1 / 60;
const deal = (difficulty = 2, seed = 4) => {
  const puzzle = generateMinigame('peel', difficulty, mulberry32(seed), bases);
  return { puzzle, pub: puzzle.public as PeelPublic, model: new PeelModel(puzzle.public as PeelPublic) };
};

/** Lets time pass, a frame at a time, until `until` holds or `max` seconds have gone. */
function wait(m: PeelModel, until: () => boolean, max = 30): void {
  for (let t = 0; t < max && !m.done && !until(); t += DT) m.tick(DT);
}

/** Sets the whole row, left to right, by tapping each oven in turn. */
function setRow(m: PeelModel): void {
  for (let slot = 0; slot < m.pub.ovens; slot++) {
    m.tap(slot);
    wait(m, () => m.st.fate[slot] === 1);
  }
}

/** Pulls the oven the peel stands at once its loaf reaches the middle of its band. */
function pullAtMiddle(m: PeelModel, slot: number): void {
  m.tap(slot);
  wait(m, () => m.standing === slot && !m.walking);
  wait(m, () => m.untilMiddle(slot) <= 0);
  m.work();
}

/** A careful hand: the row, then back to the ovens one after another as each reaches its middle. */
function careful(m: PeelModel): void {
  setRow(m);
  const order = [...m.pub.heats.keys()].sort((a, b) => m.untilMiddle(a) - m.untilMiddle(b));
  for (const slot of order) pullAtMiddle(m, slot);
}

/** The human-like hand: reaction 250 to 400 ms, a pull a little off the middle, its aim imprecise. */
export function human(
  pub: PeelPublic,
  rng: () => number,
  o: { aimSd: number; aimBias: number; lat: [number, number]; byReady?: boolean },
): PeelModel {
  const m = new PeelModel(pub);
  const lat = () => o.lat[0] + rng() * (o.lat[1] - o.lat[0]);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  const n = pub.ovens;
  let t = 0;
  // The taps still to make, one a reaction apart: the row to set out, then the ovens in the order they will be ready.
  const taps: number[] = [...pub.heats.keys()];
  let planned = false;
  let next = 0.4 + lat();
  let hold = 0;
  let aim: { slot: number; at: number } | null = null;
  const order = (): number[] =>
    [...pub.heats.keys()]
      .filter((i) => m.st.fate[i] !== 2)
      .sort((a, b) => {
        const want = (i: number) =>
          (m.st.inAt[i] ?? m.elapsed + (i - (m.standing ?? 0)) * pub.travelS) +
          (pub.bakeS + pub.bandS / 2) / pub.heats[i]!;
        return want(a) - want(b);
      });
  while (!m.done && t < pub.timeLimitS + 1) {
    m.tick(DT);
    t += DT;
    if (taps.length > 0 && t >= next) {
      m.tap(taps.shift()!);
      next = t + lat();
      if (taps.length === 0 && !planned) {
        planned = true;
        // The row is out: the next taps lay the way back, the ovens in the order they will be ready.
        if (n > 1) taps.push(...(o.byReady ? order() : [...pub.heats.keys()]));
      }
    } else if (taps.length === 0 && m.set === n && m.pulled < n) {
      const here = m.standing;
      if (m.atLoaf && here !== null) {
        if (aim === null || aim.slot !== here)
          aim = { slot: here, at: t + m.untilMiddle(here) + o.aimBias + gauss() * o.aimSd };
        if (t >= aim.at && t >= hold) {
          const r = m.work();
          if (r === 'raw') aim = { slot: here, at: t + lat() };
          else if (r === 'pull') {
            aim = null;
            hold = t + lat();
          }
        }
      } else if (!m.walking && !m.atLoaf && t >= hold) {
        // Nothing queued and nothing in front: back to the oven whose loaf is nearest its middle.
        const best = order()[0];
        if (best !== undefined) m.go(best);
        hold = t + lat();
      }
    }
  }
  return m;
}

describe('the peel widget', () => {
  it('bakes the batch it was given to a record the rule accepts, on every difficulty', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 6; seed++) {
        const { puzzle, model } = deal(d, seed);
        expect(checkMinigame(puzzle, model.answer())).toBe(false);
        careful(model);
        expect(model.won, `d${d} s${seed} ${model.st.outcome} ${model.st.grades}`).toBe(true);
        expect(model.pulled).toBe(model.pub.ovens);
        expect(model.average).toBeGreaterThanOrEqual(model.pub.passScore);
        expect(checkMinigame(puzzle, model.answer()), `d${d} s${seed}`).toBe(true);
        expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(model.answer())))).toBe(true);
      }
  });

  it('puts one loaf in each oven of the row and records each set and each pull', () => {
    const { model, pub } = deal(4, 3);
    expect(pub.ovens).toBe(4);
    setRow(model);
    expect(model.set).toBe(4);
    expect(model.acts.map((a) => a.slot)).toEqual([0, 1, 2, 3]);
    for (let i = 1; i < model.acts.length; i++)
      expect(model.acts[i]!.t - model.acts[i - 1]!.t).toBeGreaterThanOrEqual(pub.travelS - 0.01);
    expect(model.state(0)).toMatch(/pale|baked/);
    careful(new PeelModel(pub));
  });

  it('takes real time to walk, in proportion to the distance', () => {
    const { model, pub } = deal(5, 2);
    model.tick(0.1);
    expect(model.standing).toBe(0);
    expect(model.go(3)).toBe(true);
    expect(model.walking).toBe(true);
    // Not there after two ovens' worth of walking, and not working a loaf on the way.
    for (let t = 0; t < 2 * pub.travelS; t += DT) model.tick(DT);
    expect(model.pos).toBeGreaterThan(1.5);
    expect(model.pos).toBeLessThan(2.3);
    expect(model.work()).toBe('moving');
    wait(model, () => model.standing === 3 && !model.walking);
    // 3 ovens' walk from time 0.1, and the loaf went in on arrival.
    expect(model.elapsed).toBeGreaterThanOrEqual(0.1 + 3 * pub.travelS - 0.05);
    expect(model.state(3)).toBe('pale');
    expect(model.acts).toEqual([{ t: expect.closeTo(0.1 + 3 * pub.travelS, 1), slot: 3 }]);
  });

  it('queues taps so a row can be set out without waiting between them', () => {
    const { model, pub } = deal(3, 5);
    model.tap(0);
    model.tap(1);
    model.tap(2);
    expect(model.route).toEqual([1, 2]);
    wait(model, () => model.set === 3);
    expect(model.set).toBe(3);
    expect(model.elapsed).toBeLessThan(2 * pub.travelS + 0.2);
    expect(model.step(-1)).toBe(true);
    expect(model.step(-1)).toBe(true);
    expect(model.route).toEqual([1, 0]);
    expect(model.step(-1)).toBe(false);
  });

  it('does not pull a loaf that is not yet golden, and says so', () => {
    const { model, puzzle } = deal(1, 1);
    model.tap(0);
    model.tick(0.5);
    expect(model.state(0)).toBe('pale');
    expect(model.work()).toBe('raw');
    expect(model.last).toBe('raw');
    expect(peelLine(model)).toBe(MINIGAME_COPY['minigame.peel.raw']);
    expect(model.pulled).toBe(0);
    // Nothing was recorded for the refused pull.
    expect(model.acts).toHaveLength(1);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    pullAtMiddle(model, 0);
    expect(model.won).toBe(true);
  });

  it('grades a pull by how near the middle of the band it came', () => {
    const grade = (offset: number) => {
      const { model, pub } = deal(1, 3);
      model.tap(0);
      wait(model, () => model.untilMiddle(0) <= 0);
      wait(model, () => model.age(0) >= pub.bakeS + pub.bandS / 2 + offset * (pub.bandS / 2));
      model.work();
      return model.st.grades[0]!;
    };
    expect(grade(0)).toBeGreaterThanOrEqual(95);
    expect(grade(0.5)).toBeLessThan(grade(0));
    expect(grade(0.5)).toBeGreaterThan(grade(0.9));
    expect(grade(0.9)).toBeGreaterThanOrEqual(40);
  });

  it('loses the batch to a loaf left to burn, naming the oven', () => {
    const { model, puzzle } = deal(2, 2);
    setRow(model);
    wait(model, () => false, 20);
    expect(model.spoiled).toBe(true);
    expect(model.state(model.burntSlot)).toBe('burnt');
    expect(peelLine(model)).toContain(`Oven ${model.burntSlot + 1} burnt`);
    expect(model.done).toBe(true);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    expect(model.work()).toBe('none');
    expect(model.go(1)).toBe(false);
  });

  it('loses a batch pulled all dark, and one pulled right but not close enough to the middle', () => {
    const { model, puzzle } = deal(2, 2);
    setRow(model);
    for (let slot = 0; slot < model.pub.ovens; slot++) {
      model.tap(slot);
      wait(model, () => model.standing === slot && !model.walking);
      wait(model, () => model.state(slot) === 'dark');
      model.work();
    }
    expect(model.weak || model.spoiled).toBe(true);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    // All out inside the band but at its very edges: under the pass mark of a hard board.
    const hard = deal(5, 3);
    setRow(hard.model);
    for (const slot of [...hard.pub.heats.keys()].sort(
      (a, b) => hard.model.untilMiddle(a) - hard.model.untilMiddle(b),
    )) {
      hard.model.tap(slot);
      wait(hard.model, () => hard.model.standing === slot && !hard.model.walking);
      wait(hard.model, () => hard.model.state(slot) === 'baked');
      hard.model.work();
    }
    expect(hard.model.pulled + (hard.model.spoiled ? 1 : 0)).toBeGreaterThan(0);
    expect(hard.model.won).toBe(false);
  });

  it('stops at the time limit', () => {
    const { model } = deal(1, 1);
    for (let t = 0; t < model.pub.timeLimitS + 1; t += 0.5) model.tick(0.5);
    expect(model.late).toBe(true);
    expect(model.won).toBe(false);
    expect(model.work()).toBe('none');
  });

  it('says what to do next at every step of a level-3 board', () => {
    const { model } = deal(3, 4);
    expect(peelLine(model)).toBe(MINIGAME_COPY['minigame.peel.start']);
    model.tap(0);
    model.tick(0.1);
    expect(peelLine(model)).toMatch(/^Set\. Tap the next oven/);
    setRow(model);
    expect(peelLine(model)).toMatch(/^Every oven is set\. Tap oven \d and walk back/);
    model.go(model.urgent);
    model.tick(0.1);
    expect(peelLine(model)).toMatch(/^Walking to oven \d/);
    wait(model, () => model.standing === model.urgent && !model.walking);
    expect(peelLine(model)).toMatch(/^Oven \d is still pale/);
    wait(model, () => model.state(model.standing!) === 'baked');
    expect(peelLine(model)).toMatch(/^Golden\./);
    wait(model, () => model.state(model.standing!) === 'dark');
    expect(peelLine(model)).toMatch(/^Going dark/);
  });

  it('is won by a hand of human speed most of the time at level 1, about half at 3 and seldom at 5', () => {
    const rate = (d: number) => {
      let wins = 0;
      const runs = 200;
      for (let i = 0; i < runs; i++) {
        const rng = mulberry32(9000 + d * 1000 + i);
        const puzzle = generateMinigame('peel', d, rng, bases);
        const m = human(puzzle.public as PeelPublic, rng, { aimSd: 0.2, aimBias: 0.08, lat: [0.25, 0.4] });
        expect(checkMinigame(puzzle, m.answer()), `d${d} i${i}`).toBe(m.won);
        if (m.won) wins += 1;
      }
      return wins / runs;
    };
    const rates = [1, 2, 3, 4, 5].map(rate);
    console.log('peel bot win rates', rates.map((r) => r.toFixed(2)).join(' '));
    expect(rates[0]!).toBeGreaterThan(0.8);
    expect(rates[2]!).toBeGreaterThan(0.3);
    expect(rates[2]!).toBeLessThan(0.7);
    expect(rates[4]!).toBeGreaterThan(0.05);
    expect(rates[4]!).toBeLessThan(0.35);
    for (let d = 1; d < 5; d++) expect(rates[d]!).toBeLessThanOrEqual(rates[d - 1]! + 0.03);
  });
});
