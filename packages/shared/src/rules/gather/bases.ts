// The gathering games' numbers: `balance.json` `minigames.gather` (GDD 3.36, approved A625; moved in R13.2, A629).
// Every number a game deals from is here; what stays in a rule file is a fixed shape and is named as such.
export interface ChopBases {
  cutsPerS: number;
  riseS: number;
  riseFasterPerLevelS: number;
  band: number;
  bandNarrowPerLevel: number;
  tierWiden: number;
  sticksAt: number;
}
export interface BreakBases {
  hitsPerS: number;
  handHitsMult: number;
  swingS: number;
  radius: number;
  radiusNarrowPerLevel: number;
  handRadiusMult: number;
  wanderPerS: number;
  wanderPerLevel: number;
  aimPerS: number;
  missesAt: number;
}
export interface PryBases {
  nailsPerS: number;
  nailsPerLevel: number;
  ratePerS: number;
  accelPerS: number;
  fallPerS: number;
  band: number;
  bandNarrowPerLevel: number;
  slipsAt: number;
}
export interface SawBases {
  strokesPerS: number;
  strokeS: number;
  strokeFasterPerLevelS: number;
  band: number;
  bandNarrowPerLevel: number;
  handBandMult: number;
  jamsAt: number;
}
export interface SharpenBases {
  band: number;
  bandNarrowPerLevel: number;
  wobble: number;
  wobblePerLevel: number;
  pushPerS: number;
  limitMult: number;
}
export interface ForageBases {
  patchMin: number;
  patchMax: number;
  lookAlikes: number;
  lookAlikesPerLevel: number;
  tell: number;
  tellNarrowPerLevel: number;
}
export interface DigBases {
  digsPerS: number;
  ratePerS: number;
  rateJitter: number;
  band: number;
  bandNarrowPerLevel: number;
  breaksAt: number;
}
export interface GatherBases {
  tickS: number;
  maxS: number;
  minActions: number;
  chop: ChopBases;
  break: BreakBases;
  pry: PryBases;
  saw: SawBases;
  sharpen: SharpenBases;
  forage: ForageBases;
  dig: DigBases;
}

/** The walk's name for `GatherBases`, from before R13.2. */
export type WalkPracticeBases = GatherBases;
