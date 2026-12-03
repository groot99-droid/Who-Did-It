// BUILDER-OWNED (docs/minigames/README.md): the `measure` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { MeasurePublic } from '@wdi/shared/rules';
import { MeasureModel, measureLine } from './measure';

const bases: MinigameBases = balance.minigames;
const FRAME = 1 / 60;
const deal = (difficulty = 2, seed = 4) => {
  const puzzle = generateMinigame('measure', difficulty, mulberry32(seed), bases);
  return {
    puzzle,
    pub: puzzle.public as MeasurePublic,
    model: new MeasureModel(puzzle.public as MeasurePublic),
  };
};

/** The places (bench 0, left pan 1, right pan 2) that make `drams` of the weights, fewest moved. */
function placesFor(weights: readonly number[], drams: number): number[] {
  let best: number[] | null = null;
  for (let code = 0; code < 3 ** weights.length; code++) {
    const places = weights.map((_, i) => Math.floor(code / 3 ** i) % 3);
    const net = weights.reduce((sum, w, i) => sum + (places[i] === 1 ? w : places[i] === 2 ? -w : 0), 0);
    const moved = places.filter((p) => p !== 0).length;
    if (net === drams && (!best || moved < best.filter((p) => p !== 0).length)) best = places;
  }
  return best!;
}

function setWeights(m: MeasureModel, drams: number): void {
  placesFor(m.pub.weights, drams).forEach((place, i) => {
    while (m.places[i] !== place) m.cycle(i);
  });
}

/** Holds the pour, frame by frame, until the beam is `over` shares past level. */
function pourTo(m: MeasureModel, over = 0): void {
  m.pour();
  for (let i = 0; i < 2000 && m.off < over && m.pouring; i++) m.tick(FRAME);
  m.stop();
}

/** Plays one line of the card as a careful hand does. */
function doLine(m: MeasureModel): void {
  m.tick(0.2);
  m.takeJar(m.need.jar);
  setWeights(m, m.need.drams);
  pourTo(m);
  m.tick(0.1);
  m.tip();
}

describe('the measure widget', () => {
  it('mixes a remedy weighed well, on every difficulty, with a record the rule accepts', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 12; seed++) {
        const { puzzle, model } = deal(d, seed);
        expect(checkMinigame(puzzle, model.answer())).toBe(false);
        while (!model.done) doLine(model);
        expect(model.outcome, `d${d} s${seed}`).toBe('mixed');
        expect(checkMinigame(puzzle, model.answer())).toBe(true);
        expect(model.elapsed).toBeLessThan(model.pub.timeLimitS);
      }
  });

  it('reads a careless hand exactly as the rule does, win or lose', () => {
    let lost = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const { puzzle, model } = deal(1 + (seed % 5), seed);
      const rng = mulberry32(seed * 17);
      for (let guard = 0; guard < 60 && !model.done; guard++) {
        model.tick(0.1 + rng() * 0.3);
        // Now and then the wrong vessel, a measure one weight off, or a pour let run.
        model.takeJar(rng() < 0.1 ? Math.floor(rng() * model.pub.jars.length) : model.need.jar);
        setWeights(model, model.need.drams);
        if (rng() < 0.1) model.cycle(Math.floor(rng() * model.pub.weights.length));
        pourTo(model, (rng() - 0.6) * 0.12);
        model.tick(0.1);
        if (!model.tip()) {
          // Not level: short is poured on, too much is emptied and the line begun again.
          if (model.off < 0) pourTo(model);
          else model.empty();
          model.tip();
        }
      }
      if (!model.won) lost += 1;
      expect(checkMinigame(puzzle, model.answer()), `s${seed} ${model.outcome}`).toBe(model.won);
    }
    expect(lost).toBeGreaterThan(5);
    expect(lost).toBeLessThan(80);
  });

  it('pours only from a vessel in hand and keeps it while its powder is on the pan', () => {
    const { model } = deal();
    model.tick(0.1);
    expect(model.pour()).toBe(false);
    expect(measureLine(model)).toMatch(/Take it down from the shelf\.$/);
    expect(model.takeJar(0)).toBe(true);
    expect(model.takeJar(0)).toBe(false);
    expect(measureLine(model)).toMatch(/Set the weights, then hold to pour\.$/);
    expect(model.pour()).toBe(true);
    expect(model.cycle(0)).toBe(false);
    model.tick(0.2);
    expect(measureLine(model)).toMatch(/Pouring\.\.\.$/);
    expect(model.stop()).toBe(true);
    expect(model.poured).toBeCloseTo(0.2 * model.pub.ratePerS);
    expect(model.takeJar(1)).toBe(false);
    expect(model.empty()).toBe(true);
    expect(model.poured).toBe(0);
    expect(model.takeJar(1)).toBe(true);
    expect(model.log.map((m) => m[1])).toEqual([0, 2, 3, 4, 0]);
  });

  it('leans the beam by what is on the pans and lights the tell only when level', () => {
    const { model, pub } = deal();
    model.tick(0.1);
    model.takeJar(model.need.jar);
    model.place(pub.weights.indexOf(5), 1);
    model.place(pub.weights.indexOf(1), 2);
    expect(model.net).toBe(4);
    expect(model.tilt).toBe(-1);
    expect(model.level).toBe(false);
    expect(model.tip()).toBe(false);
    pourTo(model);
    expect(model.level).toBe(true);
    expect(Math.abs(model.tilt)).toBeLessThan(0.4);
    expect(measureLine(model)).toMatch(/Level\. Tip it in\.$/);
    pourTo(model, pub.toleranceFrac + 0.02);
    expect(model.level).toBe(false);
    expect(model.tilt).toBeGreaterThan(0);
    expect(measureLine(model)).toMatch(/Too much\. Empty the pan\.$/);
    model.empty();
    model.pour();
    model.tick(0.05);
    model.stop();
    expect(measureLine(model)).toMatch(/Short\. Pour on\.$/);
  });

  it('cycles a weight bench, left pan, right pan and back', () => {
    const { model } = deal();
    model.tick(0.1);
    expect([1, 2, 3].map(() => (model.cycle(0), model.places[0]))).toEqual([1, 2, 0]);
  });

  it('spoils the remedy on the wrong vessel, and says so', () => {
    const { puzzle, model, pub } = deal();
    model.tick(0.1);
    model.takeJar((model.need.jar + 1) % pub.jars.length);
    setWeights(model, model.need.drams);
    pourTo(model);
    expect(model.tip()).toBe(true);
    expect([model.outcome, model.done, model.won]).toEqual(['spoiled', true, false]);
    expect(measureLine(model)).toBe('Spoiled: that is not what the card asks.');
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    expect(model.takeJar(0)).toBe(false);
  });

  it('stops a pour at the brim and is lost when the time runs out', () => {
    const { model, pub } = deal();
    model.tick(0.1);
    model.takeJar(0);
    model.pour();
    for (let t = 0; t < 5; t += FRAME) model.tick(FRAME);
    expect([model.pouring, model.poured]).toEqual([false, 1]);
    model.tick(pub.timeLimitS);
    expect(model.outcome).toBe('late');
    expect(measureLine(model)).toBe('Too slow. It has set.');
  });

  it('names the line of the card in hand', () => {
    const { model, pub } = deal();
    const need = pub.doses[0]!;
    expect(measureLine(model)).toContain(`1 of ${pub.doses.length}: ${need.drams} of ${pub.jars[need.jar]}.`);
    while (!model.done) doLine(model);
    expect(measureLine(model)).toBe(`${pub.remedy}: mixed, and to the measure.`);
  });
});
