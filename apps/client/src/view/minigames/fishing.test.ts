// BUILDER-OWNED (docs/minigames/README.md): the `fishing` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { FishingPublic } from '@wdi/shared/rules';
import { FishingModel, castPower, fishingLine } from './fishing';

const bases: MinigameBases = balance.minigames;
const FRAME = 1 / 60;
const deal = (difficulty = 2, seed = 4) => {
  const puzzle = generateMinigame('fishing', difficulty, mulberry32(seed), bases);
  return {
    puzzle,
    pub: puzzle.public as FishingPublic,
    model: new FishingModel(puzzle.public as FishingPublic),
  };
};

/** Ticks frame by frame until `until` holds, or for `maxS` seconds. */
function wait(m: FishingModel, until: () => boolean, maxS = 60): void {
  for (let t = 0; t < maxS && !until() && !m.done; t += FRAME) m.tick(FRAME);
}

/** Swings and lets go with the power inside the shoal. */
function castAtShoal(m: FishingModel): void {
  m.tick(0.2);
  m.press();
  const mid = m.pub.shoal + m.pub.shoalFrac / 2;
  wait(m, () => Math.abs(m.power - mid) < 0.03);
  m.release();
}

/** Reels as a careful hand does: a turn whenever the tension stands in the band. `rash` reels on regardless. */
function reel(m: FishingModel, rash = () => false): void {
  while (!m.done) {
    m.tick(FRAME);
    if (m.view.phase !== 'reel') break;
    if (m.pull === 'band' || rash()) m.press();
  }
}

describe('the fishing widget', () => {
  it('lands a fish played well, on every difficulty, with a record the rule accepts', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 12; seed++) {
        const { puzzle, model } = deal(d, seed);
        expect(checkMinigame(puzzle, model.answer())).toBe(false);
        castAtShoal(model);
        expect(model.view.inShoal, `d${d} s${seed}`).toBe(true);
        wait(model, () => model.biting);
        model.press();
        expect(model.view.phase).toBe('reel');
        reel(model);
        expect(model.view.outcome, `d${d} s${seed}`).toBe('landed');
        expect(model.won).toBe(true);
        expect(checkMinigame(puzzle, model.answer())).toBe(true);
        expect(model.elapsed).toBeLessThan(model.pub.timeLimitS);
      }
  });

  it('reads a rash hand exactly as the rule does, win or lose', () => {
    let lost = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { puzzle, model } = deal(1 + (seed % 5), seed);
      const rng = mulberry32(seed * 31);
      castAtShoal(model);
      wait(model, () => model.biting);
      model.tick(rng() * model.pub.strikeWindowS * 1.3);
      model.press();
      reel(model, () => rng() < 0.005);
      wait(model, () => false, 3);
      if (!model.won) lost += 1;
      expect(checkMinigame(puzzle, model.answer()), `s${seed} ${model.view.outcome}`).toBe(model.won);
    }
    expect(lost).toBeGreaterThan(5);
    expect(lost).toBeLessThan(60);
  });

  it('casts on the letting go, as far as the swing stood', () => {
    const { model, pub } = deal();
    model.release();
    expect(model.acts).toHaveLength(0);
    model.tick(0.5);
    model.press();
    model.press();
    expect([model.view.phase, model.acts.length]).toEqual(['swing', 1]);
    model.tick(pub.castPeriodS / 4);
    expect(model.power).toBeCloseTo(0.5, 1);
    model.release();
    expect(model.view.phase).toBe('wait');
    expect(model.view.power).toBeCloseTo(castPower(pub.castPeriodS / 4, pub.castPeriodS), 2);
    model.release();
    expect(model.acts).toHaveLength(2);
  });

  it('spends a cast in dead water, on a strike too soon and on a bite left alone', () => {
    const { model, pub } = deal();
    model.tick(0.2);
    model.press();
    model.release();
    expect(model.view.inShoal).toBe(false);
    expect(fishingLine(model, 'float', 'water')).toBe('Dead water. Press to pull the line in.');
    model.tick(1);
    model.press();
    expect([model.view.phase, model.view.cast]).toEqual(['idle', 1]);
    castAtShoal(model);
    expect(fishingLine(model, 'float', 'water')).toBe('Watch the float...');
    model.tick(0.3);
    model.press();
    expect([model.view.cast, model.view.last]).toEqual([2, 'early']);
    expect(fishingLine(model, 'float', 'water')).toMatch(/^Too soon/);
    castAtShoal(model);
    wait(model, () => model.biting);
    expect(fishingLine(model, 'float', 'water')).toBe('It is under. Strike.');
    model.tick(pub.strikeWindowS + 0.1);
    expect([model.view.outcome, model.done, model.won]).toEqual(['spent', true, false]);
    expect(fishingLine(model, 'float', 'water')).toBe('No bait left.');
  });

  it('trembles on a nibble and goes under only for the bite', () => {
    const { model, pub } = deal(5, 2);
    expect(pub.nibbles[0]!.length).toBeGreaterThan(0);
    castAtShoal(model);
    wait(model, () => model.nibbling);
    expect([model.nibbling, model.biting]).toEqual([true, false]);
    expect(model.elapsed - model.view.castT).toBeLessThan(pub.bites[0]!);
  });

  it('snaps on a reel too hard, and says so', () => {
    const { puzzle, model } = deal();
    castAtShoal(model);
    wait(model, () => model.biting);
    model.press();
    for (let i = 0; i < 8 && !model.done; i++) {
      model.tick(FRAME);
      model.press();
    }
    expect(model.view.outcome).toBe('snapped');
    expect(fishingLine(model, 'float', 'water')).toBe('The line snaps.');
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
    const n = model.acts.length;
    model.press();
    expect(model.acts).toHaveLength(n);
  });

  it('is lost when the light goes', () => {
    const { model, pub } = deal();
    model.tick(pub.timeLimitS + 0.1);
    expect(model.view.outcome).toBe('late');
  });
});
