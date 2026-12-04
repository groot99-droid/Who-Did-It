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

/** Darts at the tavern board (skill): `throws` darts, a hand that shakes and a breath to steady it; `targetScore` wins. */
export interface DartsBases {
  /** The darts at difficulty 1; every `throwsDropEvery` levels above it takes one away. */
  throws: number;
  throwsDropEvery: number;
  /** The score to reach at difficulty 1, and what each level adds. */
  targetScore: number;
  targetPerLevel: number;
  /** The rings' radii as fractions of the board's (the bull, the inner ring, the middle ring) and what each scores. */
  bullFrac: number;
  ringFrac: number;
  midFrac: number;
  bullScore: number;
  ringScore: number;
  midScore: number;
  boardScore: number;
  /** How long the arm takes to come back after a dart. */
  gapS: number;
  /** How far from the bull an aim may be put on each axis, in board radii. */
  reach: number;
  /** The shake figure's period at difficulty 1, and the share each level takes off it. */
  swayPeriodS: number;
  quickenPerLevel: number;
  /** The tremor in board radii: where it starts each dart, the least Steady brings it to, and its cap. */
  tremorStart: number;
  tremorFloor: number;
  tremorMax: number;
  /** The tremor's growth a second at difficulty 1 and what each level adds; Steady's fall a second and what each level takes. */
  growPerS: number;
  growPerLevel: number;
  calmPerS: number;
  calmLossPerLevel: number;
  /** Breath, a tank of 1: spent a second of Steady (and what each level adds), regained a second without it, and the least to take Steady. */
  drainPerS: number;
  drainPerLevel: number;
  refillPerS: number;
  breathMin: number;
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

/** Kneading at the trough (skill): push (hold, let go in the green) and fold cycles until the dough is smooth. */
export interface KneadBases {
  /** How long the ring takes to fill, in seconds. */
  ringS: number;
  /** The green zone's length as a share of the ring at each level, 1 to 5: it narrows as the difficulty rises. */
  zoneLens: number[];
  /** The margin outside the green where a push is only poor, as a share of the zone's length. */
  marginShare: number;
  /** A zone starts after `zoneMin` and ends before `zoneMax` of the ring. */
  zoneMin: number;
  zoneMax: number;
  /** Smoothness (of 100) a good cycle adds at level 1, and what each level above takes off it. */
  goodGain: number;
  gainLossPerLevel: number;
  /** A poor push adds this share of a good one. */
  poorShare: number;
  /** The nth tear spoils the dough. */
  spoilAt: number;
}

/**
 * Rake and set at the brick oven (skill, no clock): level a bed of `columns` coal columns with a budget of strokes,
 * then set `timbers` billets on glowing spots.
 */
export interface RakeBases {
  /** Columns in the bed at difficulty 1; every two levels add one. */
  columns: number;
  /** Billets to set at difficulty 1; every two levels add one. */
  timbers: number;
  /** The hearth wall, in coals: no column holds more. */
  depth: number;
  /** The marked line is this many coals high, or one more (drawn from the board's rng). */
  level: number;
  /** How far, in coals, a column of a fresh bed stands off the line at most at difficulty 1; every two levels add one. */
  spread: number;
  /** Fewest strokes a dealt bed takes to level at difficulty 1; every two levels add one. */
  minStrokes: number;
  /** How many coals a column may stand off the line and still count as even at difficulty 1. */
  tolerance: number;
  /** Each level of difficulty above 1 takes this many coals off `tolerance`, down to none: exactly on the line. */
  tolerancePerLevel: number;
  /** Strokes to spare over the fewest that level the bed at difficulty 1, and what each level above takes off. */
  slack: number;
  slackLessPerLevel: number;
  /** Half the width of a glowing spot, as a share of the bed, at difficulty 1. */
  spotHalf: number;
  /** Each level of difficulty above 1 takes this share off `spotHalf`. */
  narrowPerLevel: number;
  /** Billets that may be let go off the glow at difficulty 1; every two levels take one. */
  spares: number;
}

/**
 * The peel at the bakery oven (skill): a row of ovens (`ovens`, one more per level), a loaf set in each, then each pulled
 * inside its golden band, the first before it burns. Walking from one oven to the next takes `travelS`.
 */
export interface PeelBases {
  /** Ovens in the row at difficulty 1, and how many more each level adds. */
  ovens: number;
  ovensPerLevel: number;
  bakeS: number;
  bandFrac: number;
  burnAfterS: number;
  /** Each level of difficulty above 1 takes this share off the baked band. */
  bandNarrowPerLevel: number;
  /** A place's heat lies within `heatSpread` of 1 at difficulty 1, `heatSpreadPerLevel` wider per level. */
  heatSpread: number;
  heatSpreadPerLevel: number;
  /** Seconds to walk the peel from one oven to the next. */
  travelS: number;
  /** The least time between two acts of the peel. */
  gapS: number;
  /** The average grade (0 to 100) the pulls must reach, for difficulty 1 to 5 in turn. */
  passScores: number[];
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

/** Ringing the chapel bell (skill): `pulls` strokes rung on the swing; a pull off the swing is a weak one. */
export interface BellBases {
  pulls: number;
  periodS: number;
  bandFrac: number;
  /** The middle of the moment, as a share of it, in which a stroke is Perfect. */
  perfectFrac: number;
  /** Weak pulls the ring forgives; one more spoils it. */
  maxWeak: number;
  /** Each level of difficulty above 1 makes the swing this much less even (a share of the period, either way). */
  spreadPerLevel: number;
  /** The moment a pull may land in is divided by `1 + narrowPerLevel * (level - 1)`. */
  narrowPerLevel: number;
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
