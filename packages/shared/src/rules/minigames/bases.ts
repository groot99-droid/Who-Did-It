// The station games' numbers (GDD 3.35, A620): one block per kind of `balance.json` `minigames`, mirrored by the zod
// of `@wdi/content` `schemas/balance.ts`. `@wdi/shared` cannot import content, so the caller passes them in, as it
// does for the six older kinds (`MinigameBases`). SHARED FILE: a kind's builder does not edit it. A builder that needs
// a number that is not here asks the coordinator, who adds it here, in the zod, in `balance.json` and in GDD 3.35.

/** Tavern dice (wager). The seat throws `dice` dice of `sides` sides against the house, with `rerolls` throws after the first. */
export interface DiceBases {
  /** The stakes a seat may lay, in Scrip, smallest first; the first move of the record picks one by index. */
  stakes: number[];
  dice: number;
  sides: number;
  rerolls: number;
  /** The house takes this many throws more than the seat took: the house's edge. */
  houseExtra: number;
  /** What a win, a big win (the best hand) and a tie return, as multiples of the stake. A loss returns nothing. */
  payoutWin: number;
  payoutBig: number;
  payoutPush: number;
  /** The server never pays more than this multiple of the stake, whatever a rule module answers. */
  maxPayoutMult: number;
  /** Plays per seat and day; the board must be answered within `boardS` or the stake is lost. */
  playsPerDay: number;
  boardS: number;
}

/** Tavern cards (wager): twenty-one against the house. */
export interface CardsBases {
  stakes: number[];
  decks: number;
  target: number;
  dealerStandsAt: number;
  maxHits: number;
  payoutWin: number;
  /** A natural: `target` on the first two cards. */
  payoutBig: number;
  payoutPush: number;
  maxPayoutMult: number;
  playsPerDay: number;
  boardS: number;
}

/** Darts at the tavern board (skill): `throws` darts at a swaying aim; `targetScore` or more wins. */
export interface DartsBases {
  throws: number;
  /** The aim sways across the board once per `swayPeriodS`. */
  swayPeriodS: number;
  /** The bull's and the inner ring's radius, as fractions of the board's. */
  bullFrac: number;
  ringFrac: number;
  bullScore: number;
  ringScore: number;
  boardScore: number;
  targetScore: number;
  /** The least time between two throws, and before the first: the arm draws back. */
  gapS: number;
  /** How far from the bull an aim may be held on each axis, in board radii. */
  reach: number;
  /** The slow sway's reach at difficulty 1 and what each level adds, in board radii. */
  swayAmp: number;
  swayAmpPerLevel: number;
  /** Each level shortens the sway's period by this share. */
  quickenPerLevel: number;
  /** The tremor on top of the sway: nothing at difficulty 1, this much more per level, in board radii. */
  tremorPerLevel: number;
  /** The hand rests this far from the bull before each dart, in board radii. */
  restAt: number;
  timeLimitS: number;
}

/** The well's luck meter (luck; the owner's table, A200). The chances are fractions and sum to 1. */
export interface WellBases {
  priceDay1: number;
  priceGrowth: number;
  playsPerDay: number;
  bands: { luck: number; coinBack: number; rareItem: number; nothing: number; loitering: number };
  loiterSuspicion: number;
  /** The role-neutral finds of the rare band, item ids. */
  finds: string[];
  /** One more find for the seat's own card, by role id; it never leaves the private view. */
  cardFinds: Record<string, string>;
  /** How long the needle spins before it settles (the widget's, and the time the figure stands at the well). */
  spinS: number;
}

/** Kneading at the trough (skill): `folds` push-and-fold strokes; a push shorter than `tearBelowS` tears the dough. */
export interface KneadBases {
  folds: number;
  pushMinS: number;
  pushMaxS: number;
  tearBelowS: number;
  maxTears: number;
  /** Each level of difficulty above 1 takes this share off a stroke's ready window. */
  narrowPerLevel: number;
  timeLimitS: number;
}

/** Rake and set at the brick oven (skill): rake `coals` coals flat, then set `timbers` on the glow. */
export interface RakeBases {
  coals: number;
  timbers: number;
  /** How far from level a raked coal may lie, as a fraction of the bed. */
  flatTolerance: number;
  /** How wide the glow a timber must land on is, as a fraction of the bed. */
  glowFrac: number;
  /** Each level of difficulty above 1 takes this share off `flatTolerance`. */
  tolerancePerLevel: number;
  /** Billets that may miss the glow. */
  spares: number;
  /** The glow travels the bed and back once in `glowPeriodS` at difficulty 1, `glowFasterPerLevelS` less per level. */
  glowPeriodS: number;
  glowFasterPerLevelS: number;
  /** The least time between two drops. */
  dropGapS: number;
  timeLimitS: number;
}

/** The peel at the bakery oven (skill): slide `loaves` in, pull each inside the baked band before it burns. */
export interface PeelBases {
  loaves: number;
  bakeS: number;
  bandFrac: number;
  burnAfterS: number;
  /** Each level of difficulty above 1 takes this share off the baked band. */
  bandNarrowPerLevel: number;
  /** A place's heat lies within `heatSpread` of 1 at difficulty 1, `heatSpreadPerLevel` wider per level. */
  heatSpread: number;
  heatSpreadPerLevel: number;
  /** The least time between two moves of the peel. */
  gapS: number;
  timeLimitS: number;
}

/** Fishing (skill): wait for the bite, strike inside the window, then reel with the line's tension in the band. */
export interface FishingBases {
  biteMinS: number;
  biteMaxS: number;
  strikeWindowS: number;
  reelTaps: number;
  tensionPerTap: number;
  slackPerS: number;
  tensionBandFrac: number;
  snapAt: number;
  /** Casts a board gives, and how long the swing's power takes to run up and back. */
  casts: number;
  castPeriodS: number;
  /** The shoal's width on the cast's reach at difficulty 1, and what each level takes off it. */
  shoalFrac: number;
  shoalNarrowPerLevel: number;
  /** Each level of difficulty above 1 takes this share off `strikeWindowS`. */
  strikeNarrowPerLevel: number;
  /** How fast a running fish tightens the line: `runPerS` plus `runPerLevel` for each level of difficulty. */
  runPerS: number;
  runPerLevel: number;
  /** A press this soon after the fish has gone is the strike that missed, not the next swing. */
  graceS: number;
  timeLimitS: number;
}

/** Measuring at the apothecary's bench (skill): pour `doses` measures, each within `toleranceFrac` of its mark. */
export interface MeasureBases {
  doses: number;
  ratePerS: number;
  toleranceFrac: number;
  /** The weights on the pan, in drams. */
  weights: number[];
  /** Each level of difficulty above 1 takes this share off `toleranceFrac`. */
  narrowPerLevel: number;
  timeLimitS: number;
}

/** Ringing the chapel bell (skill): `pulls` pulls on the swing; a pull under `weakBelow` of full is a weak clang. */
export interface BellBases {
  pulls: number;
  periodS: number;
  bandFrac: number;
  weakBelow: number;
  maxWeak: number;
  /** Each level of difficulty above 1 makes the swing this much less even (a share of the period, either way). */
  spreadPerLevel: number;
  /** Each level above 1 takes this share off the moment a grab may land in. */
  narrowPerLevel: number;
  /** A held pull draws the whole rope in this share of the period. */
  pullFrac: number;
  timeLimitS: number;
}

/** Cracking a safe (skill): `wheels` wheels on a dial of `numbers` marks; a wheel sets within `toleranceTicks`. */
export interface SafeBases {
  wheels: number;
  numbers: number;
  toleranceTicks: number;
  /** A click is felt within this many marks of a wheel's number. */
  feelTicks: number;
  minTurnS: number;
  maxAttempts: number;
  timeLimitS: number;
}

/** The telegraph cipher (skill): a `wordLen`-letter word under a shift of 1 to `shiftMax`, `maxGuesses` tries. */
export interface CipherBases {
  wordLen: number;
  shiftMax: number;
  /** Letters given in clear at the start. */
  hints: number;
  maxGuesses: number;
  /** The plain words a wire may carry, upper case, each `wordLen` long. */
  words: string[];
  timeLimitS: number;
}

/** The twelve station kinds' blocks, by kind. */
export interface StationBases {
  dice: DiceBases;
  cards: CardsBases;
  darts: DartsBases;
  well: WellBases;
  knead: KneadBases;
  rake: RakeBases;
  peel: PeelBases;
  fishing: FishingBases;
  measure: MeasureBases;
  bell: BellBases;
  safe: SafeBases;
  cipher: CipherBases;
}

export type StationKind = keyof StationBases;

/** The station kinds in protocol order. */
export const STATION_KINDS = [
  'dice',
  'cards',
  'darts',
  'well',
  'knead',
  'rake',
  'peel',
  'fishing',
  'measure',
  'bell',
  'safe',
  'cipher',
] as const satisfies readonly StationKind[];

/**
 * How a kind is judged. `skill`: the answer is a record of play that `check` replays. `wager`: the seat lays a stake
 * and the server's hidden draw decides, the record being the seat's choices (`outcome`). `luck`: no choice at all
 * but to play (the well).
 */
export type StationMode = 'skill' | 'wager' | 'luck';

export const STATION_MODE: Record<StationKind, StationMode> = {
  dice: 'wager',
  cards: 'wager',
  darts: 'skill',
  well: 'luck',
  knead: 'skill',
  rake: 'skill',
  peel: 'skill',
  fishing: 'skill',
  measure: 'skill',
  bell: 'skill',
  safe: 'skill',
  cipher: 'skill',
};
