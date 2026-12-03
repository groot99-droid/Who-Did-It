// GDD 3.35 (A620; UI.md 14.64): the station games' prompt and the lines a finished board leaves its seat. The
// `well.*` lines are the owner's five bands (A200); "You dawdled at the well." is the owner's own wording and only
// the seat reads it. SHARED FILE: a kind's builder asks the coordinator for a line and does not edit it.

export const STATION_COPY = {
  'station.prompt': 'Press E: {label}',
  'station.clean': 'Clean work.',
  'station.base': 'Done, well enough.',
  'station.lost': 'Not this time.',
  'station.late': 'Too slow. It is over.',
  'station.empty': 'Only dregs and cobwebs.',
  'station.paid': '{n} Scrip in your purse.',
  'station.got': 'You pocket {what}.',
  'well.luck': 'The water shivers. You feel lucky.',
  'well.coinBack': 'The bucket brings your coin back up.',
  'well.rareItem': 'Something glints in the bucket.',
  'well.nothing': 'A bucket of cold water.',
  'well.loitering': 'You dawdled at the well.',
  // The five bands as the well's dial names them (the lines above are read only once the needle rests).
  'well.band.luck': 'Luck',
  'well.band.coinBack': 'Coin back',
  'well.band.rareItem': 'A find',
  'well.band.nothing': 'Nothing',
  'well.band.loitering': 'Loitering',
} as const;

export type StationCopyId = keyof typeof STATION_COPY;
