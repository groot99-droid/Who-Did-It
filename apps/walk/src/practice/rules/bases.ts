// The gathering games' numbers: `balance.json` `walkPractice` (GDD 3.36, approved A625). Every number a game deals from
// is here; what stays in a rule file is a fixed shape and is named as such.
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
export interface ForageBases {
  patchMin: number;
  patchMax: number;
  lookAlikes: number;
  lookAlikesPerLevel: number;
  tell: number;
  tellNarrowPerLevel: number;
}
export interface WalkPracticeBases {
  tickS: number;
  maxS: number;
  minActions: number;
  chop: ChopBases;
  break: BreakBases;
  forage: ForageBases;
}
