// The telegraph cipher (GDD 3.35, A620): the `cipher` kind's rule, pure. BUILDER-OWNED: this file and its test
// (`packages/shared/test/minigames/cipher.test.ts`) belong to the kind's builder; `docs/minigames/README.md` is the
// contract. The four exports below keep their names and signatures; the types are the builder's to reshape.
//
// The game: a wire came through in cipher, one word of `wordLen` letters. Each letter went under one of the board's
// wheels (letter `i` under wheel `i % wheels`), and every wheel has its own shift. The seat turns the wheels, reads
// what the word becomes and sends it in clear; a send is one guess of `maxGuesses`, and a wrong one tells which
// letters came through right. A pencilled letter (a crib) fixes one wheel; the others are worked out from the word
// that is taking shape. Difficulty adds wheels (`extraSteps`) and, on the even levels, takes the easy crib away.
// The record is every send with the wheels as they stood, and `check` replays it: the last send must be the key,
// no earlier one, inside the guesses and the time.
import type { CipherBases } from './bases';
import { type KindBoard, type Rng, MAX_LIST, ascending, extraSteps, intList, isNum, pick } from './util';

/** Letters on a wheel. */
export const CIPHER_LETTERS = 26;
const A = 'A'.charCodeAt(0);

/**
 * Words a wire never carries, whatever the list holds: a card's name, the Cabal's, or the weapon. No plain text of
 * this board may name or hint at a role (CLAUDE.md, role secrecy; `docs/round8/stations.md` 2.3).
 */
const NEVER_SENT: ReadonlySet<string> = new Set(
  (
    'KILLER ACCOMPLICE HEIR DETECTIVE DOCTOR BUTLER CHILD TOWNSFOLK DRIFTER RANGER THIEF MEDIUM VICAR WATCHMAN ' +
    'HERBALIST GAMEKEEPER LAMPLIGHTER BAKER FISHER TINNER CABAL COVER KNIFE ROLE'
  ).split(' '),
);

/** What the seat's client receives: the board it draws. Letters are 0 (A) to 25 (Z). */
export interface CipherPublic {
  /** The word as it came over the wire. */
  cipher: number[];
  /**
   * The word in clear. It is on the board so a wrong send can show which letters came through right; as with the
   * lock-pick's set points the widget never draws it before the wheels have earned it.
   */
  clear: number[];
  /** How many wheels the word went under: letter `i` is under wheel `i % wheels`. */
  wheels: number;
  /** The letters pencilled in clear from the start, by their place in the word. */
  cribs: number[];
  maxGuesses: number;
  timeLimitS: number;
}
/** What the server keeps and `check` judges against. */
export interface CipherSolution {
  /** The shift of each wheel, 1 to `shiftMax`: clear = cipher - shift. */
  key: number[];
  maxGuesses: number;
  timeLimitS: number;
}
/** One press of the key: when, and how the wheels stood. */
export interface CipherSend {
  /** Seconds since the board opened. */
  t: number;
  key: number[];
}
/** The record of play: every send, in order. */
export interface CipherAnswer {
  sends: CipherSend[];
}

const mod = (n: number): number => ((n % CIPHER_LETTERS) + CIPHER_LETTERS) % CIPHER_LETTERS;

/** The wheel letter `i` of the word is under. */
export const cipherWheelOf = (i: number, wheels: number): number => i % wheels;

/** What the word reads with the wheels at `key`. */
export function cipherDecode(cipher: readonly number[], key: readonly number[]): number[] {
  return cipher.map((c, i) => mod(c - (key[cipherWheelOf(i, key.length)] ?? 0)));
}

/** A letter number as its capital. */
export const cipherLetter = (n: number): string => String.fromCharCode(A + mod(n));

/** The words of the list a wire may carry: the right length, capitals only, and never a card or the Cabal. */
export function cipherWords(b: CipherBases): string[] {
  return b.words
    .map((w) => w.toUpperCase())
    .filter((w) => w.length === b.wordLen && /^[A-Z]+$/.test(w) && !NEVER_SENT.has(w));
}

export function generate(
  difficulty: number,
  rng: Rng,
  b: CipherBases,
): KindBoard<CipherPublic, CipherSolution> {
  const words = cipherWords(b);
  if (words.length === 0) throw new Error('cipher: no word to send');
  const d = Math.max(1, Math.min(5, Math.round(difficulty)));
  const word = words[pick(rng, words.length)]!;
  const clear = [...word].map((ch) => ch.charCodeAt(0) - A);
  const wheels = Math.min(b.wordLen, 1 + extraSteps(d));
  const shiftMax = Math.max(1, Math.min(CIPHER_LETTERS - 1, Math.floor(b.shiftMax)));
  const key = Array.from({ length: wheels }, () => 1 + pick(rng, shiftMax));
  const cipher = clear.map((c, i) => mod(c + key[cipherWheelOf(i, wheels)]!));

  // The cribs. An odd level pencils `hints` letters under the wheel that drives the most of the word (wheel 0); an
  // even level with one wheel gives none (the word has to be read off the turning wheel), and with more it pencils
  // them under the wheel that drives the fewest, so more of the word is worked out than given.
  const cribs: number[] = [];
  const even = d % 2 === 0;
  if (!(even && wheels === 1)) {
    const wheel = even ? wheels - 1 : 0;
    const cells = clear.map((_, i) => i).filter((i) => cipherWheelOf(i, wheels) === wheel);
    for (let n = Math.min(Math.max(0, Math.floor(b.hints)), cells.length); n > 0; n--)
      cribs.push(...cells.splice(pick(rng, cells.length), 1));
    cribs.sort((x, y) => x - y);
  }
  return {
    public: { cipher, clear, wheels, cribs, maxGuesses: b.maxGuesses, timeLimitS: b.timeLimitS },
    solution: { key, maxGuesses: b.maxGuesses, timeLimitS: b.timeLimitS },
  };
}

/** One send of a record as the wheels it names, or null for anything that is not `wheels` wheel positions. */
function sendOf(v: unknown, wheels: number): CipherSend | null {
  if (typeof v !== 'object' || v === null) return null;
  const { t, key } = v as { t?: unknown; key?: unknown };
  const k = intList(key, CIPHER_LETTERS);
  return isNum(t) && k !== null && k.length === wheels ? { t, key: k } : null;
}

/** Replays the record against the board; a bare "done" or another board's record fails. */
export function check(s: CipherSolution, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false;
  const raw = (answer as { sends?: unknown }).sends;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LIST || raw.length > s.maxGuesses)
    return false;
  const sends: CipherSend[] = [];
  for (const v of raw) {
    const send = sendOf(v, s.key.length);
    if (send === null) return false;
    sends.push(send);
  }
  const times = sends.map((x) => x.t);
  if (!ascending(times) || times[times.length - 1]! > s.timeLimitS) return false;
  const right = (x: CipherSend): boolean => x.key.every((k, i) => k === s.key[i]);
  // The line closes on the right send: it is the last one, and nothing before it was right.
  return sends.every((x, i) => right(x) === (i === sends.length - 1));
}

/** A right record for the board: the contract test, the dev hook and the bots play it. */
export function solve(s: CipherSolution): CipherAnswer {
  return { sends: [{ t: 1, key: [...s.key] }] };
}
