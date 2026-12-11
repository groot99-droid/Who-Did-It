// BUILDER-OWNED (docs/minigames/README.md): the `cipher` kind's own rule tests. The shared contract every kind keeps is
// in `packages/shared/test/minigameKinds.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/index';
import {
  check,
  cipherDecode,
  cipherLetter,
  cipherWheelOf,
  cipherWords,
  generate,
  solve,
} from '../../src/rules/minigames/cipher';
import { TEST_STATION_BASES } from '../stationBases';

const b = TEST_STATION_BASES.cipher;
const word = (letters: readonly number[]) => letters.map(cipherLetter).join('');
const boards = (difficulty: number, n = 60) =>
  Array.from({ length: n }, (_, seed) => generate(difficulty, mulberry32(seed + 1), b));

describe('the cipher kind: the board', () => {
  it('sends a word of the list under one shift per wheel, and the key reads it back in clear', () => {
    for (let d = 1; d <= 5; d++)
      for (const { public: p, solution: s } of boards(d)) {
        expect(p.cipher).toHaveLength(b.wordLen);
        expect(cipherWords(b)).toContain(word(p.clear));
        expect(s.key).toHaveLength(p.wheels);
        for (const k of s.key) {
          expect(Number.isInteger(k)).toBe(true);
          expect(k).toBeGreaterThanOrEqual(1);
          expect(k).toBeLessThanOrEqual(b.shiftMax);
        }
        expect(cipherDecode(p.cipher, s.key)).toEqual(p.clear);
        // No wheel is left where it starts: no letter of the wire is already in clear.
        expect(p.cipher.some((c, i) => c === p.clear[i])).toBe(false);
        expect([p.maxGuesses, p.timeLimitS]).toEqual([b.maxGuesses, b.timeLimitS]);
      }
  });

  it('adds a wheel every two levels and takes the easy crib away on the even ones', () => {
    const shape = (d: number) => {
      const p = generate(d, mulberry32(9), b).public;
      return [p.wheels, p.cribs.length, p.cribs.map((i) => cipherWheelOf(i, p.wheels))];
    };
    expect(shape(1)).toEqual([1, 1, [0]]);
    expect(shape(2)).toEqual([1, 0, []]);
    expect(shape(3)).toEqual([2, 1, [0]]);
    expect(shape(4)).toEqual([2, 1, [1]]);
    expect(shape(5)).toEqual([3, 1, [0]]);
    // Out of range is held to the ends.
    expect(shape(0)).toEqual(shape(1));
    expect(shape(9)).toEqual(shape(5));
  });

  it('pencils no more cribs than the wheel has letters, each a place in the word, none twice', () => {
    const many = { ...b, hints: 9 };
    for (let d = 1; d <= 5; d++) {
      const p = generate(d, mulberry32(d), many).public;
      expect(new Set(p.cribs).size).toBe(p.cribs.length);
      for (const i of p.cribs) expect(i >= 0 && i < b.wordLen).toBe(true);
      expect(new Set(p.cribs.map((i) => cipherWheelOf(i, p.wheels))).size).toBeLessThanOrEqual(1);
    }
    expect(generate(1, mulberry32(1), { ...b, hints: 0 }).public.cribs).toEqual([]);
  });

  it('never sends a card, the Cabal or the weapon, whatever the list holds', () => {
    const list = {
      ...b,
      words: ['VICAR', 'CABAL', 'KNIFE', 'THIEF', 'BAKER', 'CHILD', 'train', 'TOOLONG', 'AB1DE'],
    };
    expect(cipherWords(list)).toEqual(['TRAIN']);
    for (let seed = 1; seed <= 30; seed++)
      expect(word(generate(3, mulberry32(seed), list).public.clear)).toBe('TRAIN');
    expect(cipherWords(b)).not.toContain('KNIFE');
    expect(() => generate(1, mulberry32(1), { ...b, words: ['VICAR', 'CABAL'] })).toThrow();
  });

  it('draws every word of the list and many keys over the seeds', () => {
    const all = boards(3, 300);
    expect(new Set(all.map((x) => word(x.public.clear))).size).toBe(cipherWords(b).length);
    expect(new Set(all.map((x) => x.solution.key.join())).size).toBeGreaterThan(100);
  });
});

describe('the cipher kind: the record', () => {
  const { public: p, solution: s } = generate(3, mulberry32(3), b);
  const wrong = s.key.map((k) => (k + 1) % 26);

  it('accepts the key as the last send and nothing else', () => {
    expect(check(s, solve(s))).toBe(true);
    expect(
      check(s, {
        sends: [
          { t: 4, key: wrong },
          { t: 9.5, key: [...s.key] },
        ],
      }),
    ).toBe(true);
    expect(check(s, {})).toBe(false);
    expect(check(s, { sends: [] })).toBe(false);
    expect(check(s, { sends: [{ t: 4, key: wrong }] })).toBe(false);
    // Half the key is not the key.
    expect(check(s, { sends: [{ t: 4, key: [s.key[0]!, wrong[1]!] }] })).toBe(false);
    // The line closed on the right send: a record that goes on after it is not a play of this board.
    expect(
      check(s, {
        sends: [
          { t: 4, key: [...s.key] },
          { t: 5, key: wrong },
        ],
      }),
    ).toBe(false);
    expect(
      check(s, {
        sends: [
          { t: 4, key: [...s.key] },
          { t: 5, key: [...s.key] },
        ],
      }),
    ).toBe(false);
  });

  it('holds the record to the guesses and the time', () => {
    const miss = (t: number) => ({ t, key: wrong });
    const hit = (t: number) => ({ t, key: [...s.key] });
    const misses = (n: number) => Array.from({ length: n }, (_, i) => miss(i + 1));
    expect(check(s, { sends: [...misses(b.maxGuesses - 1), hit(40)] })).toBe(true);
    expect(check(s, { sends: [...misses(b.maxGuesses), hit(40)] })).toBe(false);
    expect(check(s, { sends: [hit(b.timeLimitS)] })).toBe(true);
    expect(check(s, { sends: [hit(b.timeLimitS + 0.01)] })).toBe(false);
    expect(check(s, { sends: [miss(8), hit(7)] })).toBe(false);
    expect(check(s, { sends: [hit(-1)] })).toBe(false);
  });

  it('refuses a malformed send and never throws on a hostile payload', () => {
    for (const junk of [
      { sends: 'x' },
      { sends: [null] },
      { sends: [7] },
      { sends: [{ key: [...s.key] }] },
      { sends: [{ t: 'now', key: [...s.key] }] },
      { sends: [{ t: NaN, key: [...s.key] }] },
      { sends: [{ t: 1, key: 'AB' }] },
      { sends: [{ t: 1, key: [] }] },
      { sends: [{ t: 1, key: [...s.key, 0] }] },
      { sends: [{ t: 1, key: s.key.map((k) => k + 26) }] },
      { sends: [{ t: 1, key: s.key.map((k) => k + 0.5) }] },
      { sends: [{ t: 1, key: s.key.map((k) => -k) }] },
      { sends: Array.from({ length: 5000 }, () => ({ t: 1, key: [...s.key] })) },
      { sends: { length: 1, 0: { t: 1, key: [...s.key] } } },
      { done: true, sends: undefined },
    ])
      expect(check(s, junk), JSON.stringify(junk)?.slice(0, 60)).toBe(false);
  });

  it("refuses another board's record", () => {
    const other = boards(3).find((x) => x.solution.key.join() !== s.key.join())!;
    expect(check(s, solve(other.solution))).toBe(false);
    // A one-wheel board's record names one wheel: it is not a play of a two-wheel board.
    expect(check(s, solve(generate(1, mulberry32(3), b).solution))).toBe(false);
    expect(p.wheels).toBe(2);
  });
});
