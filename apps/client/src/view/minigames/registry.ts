import balance from '@wdi/content/data/balance.json';
import { cratesGame } from './crates';
import { lockpickGame } from './lockpick';
import { pourGame } from './pour';
import { slideGame } from './slide';
import { stokeGame } from './stoke';
import { tapGame } from './tap';
// GDD 3.35 (A620): the station kinds, one widget file each. SHARED FILE: a kind's builder does not edit this one.
import { bellGame } from './bell';
import { cardsGame } from './cards';
import { cipherGame } from './cipher';
import { dartsGame } from './darts';
import { diceGame } from './dice';
import { fishingGame } from './fishing';
import { kneadGame } from './knead';
import { measureGame } from './measure';
import { peelGame } from './peel';
import { rakeGame } from './rake';
import { safeGame } from './safe';
import { wellGame } from './well';
import type { MiniSkin } from './skin';

export { skinOf, type MiniSkin } from './skin';

type Bases = typeof balance.minigames;
export type MiniKind =
  | 'crates'
  | 'lockpick'
  | 'pour'
  | 'slide'
  | 'stoke'
  | 'tap'
  | 'dice'
  | 'cards'
  | 'darts'
  | 'well'
  | 'knead'
  | 'rake'
  | 'peel'
  | 'fishing'
  | 'measure'
  | 'bell'
  | 'safe'
  | 'cipher';
/** One kind's numbers from `balance.json` `minigames` (GDD 3.16), tagged with the kind. */
export type MiniGameSpec = { [K in MiniKind]: { kind: K } & Bases[K] }[MiniKind];

/** What a mini-game is given: its slot, its station's numbers and a local RNG for the bands. */
export interface MiniGameHost {
  root: HTMLElement;
  spec: MiniGameSpec;
  /** Local: the bands come from the server's seed through `bandRng` (`board.ts`). */
  rng: () => number;
  /** The station it is drawn as; the kind's own when absent. */
  skin?: MiniSkin | undefined;
  /** The mini-game is done. Calling it twice is harmless. */
  onDone(): void;
  /** The server's board size where it differs from the station's base (`minigames.json` difficulty adds steps). */
  steps?: number | undefined;
  holdS?: number | undefined;
  /** The server's `public` as sent (the lock-pick and every station kind draw their board from it). */
  pub?: unknown;
  /**
   * A served kind (dice, cards, the well; GDD 3.35): sends the record so far and keeps the board open. The server's
   * word comes back through the widget's `reveal`. Absent for every other kind, whose one answer `onDone` sends.
   */
  submit?(answer: unknown): void;
}

/** The server's word on a station board (`S2C.minigameEnd`), as a widget's `reveal` is given it. */
export interface MiniGameEnd {
  done: boolean;
  won: boolean;
  reveal?: unknown;
  scrip?: number | undefined;
  items?: ReadonlyArray<{ item: string; qty: number }> | undefined;
  line?: string | undefined;
}

export interface MiniGame {
  destroy(): void;
  /** What the player did, in the record `checkMinigame` replays; read once `onDone` has fired. */
  answer?(): unknown;
  /** A served kind: what the server answered to the last `submit`. After a `done` reveal the dialog closes itself. */
  reveal?(end: MiniGameEnd): void;
  /**
   * A served kind, read right after a `done` reveal: how long the dialog keeps the server's last line back, in
   * milliseconds, where the board has something to finish first (the well's needle). Absent or 0: at once.
   */
  endHoldMs?(): number;
  /**
   * A skill kind, read when `onDone` fires: whether the board in hand was lost. The server keeps a board open on a
   * wrong record unless its row is one round (GDD 3.35), so the dialog then sends nothing and deals the same board
   * again. Absent: every finished board is sent.
   */
  lost?(): boolean;
}

export type MiniGameFactory = (host: MiniGameHost) => MiniGame;

/** Every mini-game by kind (GDD 3.16). */
export const MINIGAMES: Partial<Record<MiniKind, MiniGameFactory>> = {
  crates: cratesGame,
  lockpick: lockpickGame,
  pour: pourGame,
  slide: slideGame,
  stoke: stokeGame,
  tap: tapGame,
  dice: diceGame,
  cards: cardsGame,
  darts: dartsGame,
  well: wellGame,
  knead: kneadGame,
  rake: rakeGame,
  peel: peelGame,
  fishing: fishingGame,
  measure: measureGame,
  bell: bellGame,
  safe: safeGame,
  cipher: cipherGame,
};
