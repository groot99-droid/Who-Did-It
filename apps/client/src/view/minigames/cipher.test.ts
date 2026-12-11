// BUILDER-OWNED (docs/minigames/README.md): the `cipher` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { checkMinigame, generateMinigame, mulberry32, type MinigameBases } from '@wdi/shared/rules';
import type { CipherPublic } from '@wdi/shared/rules';
import { CipherModel } from './cipher';

const bases: MinigameBases = balance.minigames;
const deal = (difficulty: number, seed = 4) => {
  const puzzle = generateMinigame('cipher', difficulty, mulberry32(seed), bases);
  return {
    puzzle,
    pub: puzzle.public as CipherPublic,
    model: new CipherModel(puzzle.public as CipherPublic),
  };
};
const word = (letters: readonly number[]) => letters.map((n) => String.fromCharCode(65 + n)).join('');
/** The place a wheel must stand at for its letters to read in clear, worked out from the board alone. */
const placeOf = (pub: CipherPublic, wheel: number) => {
  const i = pub.cipher.findIndex((_, at) => at % pub.wheels === wheel);
  return (pub.cipher[i]! - pub.clear[i]! + 26) % 26;
};
const solveBy = (model: CipherModel, turn: (wheel: number, to: number) => void) => {
  for (let w = 0; w < model.pub.wheels; w++) turn(w, placeOf(model.pub, w));
};

describe('the cipher widget: the wire', () => {
  it('opens on the tape as it came, and an unplayed board answers nothing', () => {
    const { puzzle, pub, model } = deal(3);
    expect(model.read()).toEqual(pub.cipher);
    expect(model.wheels).toEqual([0, 0]);
    expect([model.guessesLeft, model.timeLeft]).toEqual([pub.maxGuesses, pub.timeLimitS]);
    expect(model.done).toBe(false);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
  });

  it('turns only the letters wired to the wheel, and round the alphabet both ways', () => {
    const { pub, model } = deal(3);
    model.turn(1, 1);
    const read = model.read();
    for (let i = 0; i < pub.cipher.length; i++)
      expect(read[i]).toBe(i % 2 === 1 ? (pub.cipher[i]! + 25) % 26 : pub.cipher[i]);
    model.turn(1, -2);
    expect(model.wheels[1]).toBe(25);
    model.turnTo(0, 27);
    expect(model.wheels[0]).toBe(1);
    model.turn(7, 1);
    model.select(9);
    expect(model.selected).toBe(1);
    model.select(-3);
    expect(model.selected).toBe(0);
  });

  it('sets the cribbed wheel by its pencilled letter, then the word is read off the other', () => {
    const { puzzle, pub, model } = deal(3);
    const crib = pub.cribs[0]!;
    expect(model.reads(crib)).toBe(false);
    // Turn the crib's wheel until its glass agrees: every letter of that wheel is then in clear.
    for (let i = 0; i < 26 && !model.reads(crib); i++) model.turn(model.wheelOf(crib), 1);
    expect(model.reads(crib)).toBe(true);
    for (let i = 0; i < pub.cipher.length; i += 2) expect(model.reads(i)).toBe(true);
    // Half a word sent is a wrong send, but it sets the wheel that was right.
    model.tick(12);
    expect(model.send()).toBe('wrong');
    expect([...model.set]).toEqual([0]);
    expect(model.guessesLeft).toBe(pub.maxGuesses - 1);
    model.turn(0, 1);
    expect(model.wheels[0]).toBe(placeOf(pub, 0));
    // The same wheels again say nothing new.
    expect(model.send()).toBe('wait');
    expect(model.sends).toHaveLength(1);
    model.tick(5);
    model.turnTo(1, placeOf(pub, 1));
    expect(word(model.read())).toBe(word(pub.clear));
    expect(model.send()).toBe('right');
    expect(model.done && model.solved).toBe(true);
    expect(model.answer().sends.map((s) => s.t)).toEqual([12, 17]);
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
    // A finished board neither turns nor sends.
    model.turn(1, 1);
    expect(model.send()).toBe('wait');
    expect(checkMinigame(puzzle, JSON.parse(JSON.stringify(model.answer())))).toBe(true);
  });

  it('is solved on every difficulty by turning each wheel to its place', () => {
    for (let d = 1; d <= 5; d++)
      for (let seed = 1; seed <= 20; seed++) {
        const { puzzle, model } = deal(d, seed);
        model.tick(3);
        solveBy(model, (w, to) => model.turnTo(w, to));
        expect(model.send(), `d${d} s${seed}`).toBe('right');
        expect(checkMinigame(puzzle, model.answer())).toBe(true);
      }
  });

  it('closes after the last guess, and the record of a lost board is refused', () => {
    const { puzzle, pub, model } = deal(1);
    const place = placeOf(pub, 0);
    for (let i = 0; i < pub.maxGuesses; i++) {
      expect(model.done).toBe(false);
      model.tick(1);
      model.turnTo(0, place + 1 + i);
      expect(model.send()).toBe('wrong');
    }
    expect(model.guessesLeft).toBe(0);
    expect(model.done).toBe(true);
    expect(model.solved).toBe(false);
    model.turnTo(0, place);
    expect(model.send()).toBe('wait');
    expect(model.answer().sends).toHaveLength(pub.maxGuesses);
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
  });

  it('closes when the line does: a send after the time limit is not made', () => {
    const { puzzle, pub, model } = deal(1);
    model.tick(pub.timeLimitS - 1);
    expect(model.done).toBe(false);
    model.tick(5);
    expect(model.elapsed).toBe(pub.timeLimitS);
    expect(model.timeLeft).toBe(0);
    expect(model.done).toBe(true);
    model.turnTo(0, placeOf(pub, 0));
    expect(model.send()).toBe('wait');
    expect(checkMinigame(puzzle, model.answer())).toBe(false);
  });

  it('a send on the last second is still inside the time', () => {
    const { puzzle, pub, model } = deal(5);
    model.tick(pub.timeLimitS - 0.0004);
    solveBy(model, (w, to) => model.turnTo(w, to));
    expect(model.send()).toBe('right');
    expect(model.answer().sends[0]!.t).toBeLessThanOrEqual(pub.timeLimitS);
    expect(checkMinigame(puzzle, model.answer())).toBe(true);
  });

  it('never has a word in clear that names a card', () => {
    for (let seed = 1; seed <= 200; seed++)
      expect(word(deal(3, seed).pub.clear)).not.toMatch(/VICAR|CABAL|KNIFE|THIEF|BAKER|CHILD/);
  });
});
