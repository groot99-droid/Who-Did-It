// The well's luck meter (GDD 3.35, A200, A620; docs/round8/stations.md 4): the `well` kind's rule, pure.
// BUILDER-OWNED: this file and its test (`packages/shared/test/minigames/well.test.ts`) belong to the kind's builder;
// `docs/minigames/README.md` is the contract. The exports below keep their names and signatures.
//
// A LUCK kind: the seat drops a coin and the needle settles on one of the owner's five bands. The server rolls the
// band when the board opens and keeps it; the one move is the drop (`moves: [0]`), and `outcome` then reveals the
// band. THE RULE IS THE OWNER'S AND IS COMPLETE HERE: the chances, the price and the once-a-day limit are numbers of
// `balance.json` `minigames.well`, and what each band does to the seat is the server's (`sim/stations/Stations.ts`).
// What is left for the builder is the widget (the coin, the spin, the settle, reduced motion).
import type { WellBases } from './bases';
import { type KindBoard, type MovesAnswer, type Rng, type ServedStep, movesOf } from './util';

/** The owner's five bands, in the order the roll reads them. */
export const WELL_BANDS = ['luck', 'coinBack', 'rareItem', 'nothing', 'loitering'] as const;
export type WellBand = (typeof WELL_BANDS)[number];

/** What the seat's client receives: what this drop costs and the bands the meter shows. Never the roll. */
export interface WellPublic {
  price: number;
  bands: Array<{ band: WellBand; chance: number }>;
  spinS: number;
}
/** What the server keeps: the band rolled, and a second draw for which find the rare band gives. */
export interface WellSolution {
  price: number;
  band: WellBand;
  findDraw: number;
}
export type WellAnswer = MovesAnswer;
export interface WellReveal {
  band: WellBand;
}

/** What a seat's next drop costs after `plays` drops this match: `priceDay1`, then `priceGrowth` times the last. */
export function wellPrice(b: WellBases, plays: number): number {
  return Math.min(0xffffffff, Math.round(b.priceDay1 * b.priceGrowth ** Math.max(0, plays)));
}

/** The band a draw `u` in [0, 1) lands on. */
export function wellBand(bands: WellBases['bands'], u: number): WellBand {
  let edge = 0;
  for (const band of WELL_BANDS) {
    edge += bands[band];
    if (u < edge) return band;
  }
  return 'loitering';
}

/** `ctx.plays` is how many drops the seat has made this match; it sets the price. */
export function generate(
  _difficulty: number,
  rng: Rng,
  b: WellBases,
  ctx: { plays?: number } = {},
): KindBoard<WellPublic, WellSolution> {
  const price = wellPrice(b, ctx.plays ?? 0);
  const band = wellBand(b.bands, rng());
  const findDraw = rng();
  const pub: WellPublic = {
    price,
    bands: WELL_BANDS.map((name) => ({ band: name, chance: b.bands[name] })),
    spinS: b.spinS,
  };
  return { public: pub, solution: { price, band, findDraw } };
}

/** The one move is the drop. `payoutMult` 1 is the coin coming back. */
export function outcome(s: WellSolution, moves: readonly number[]): ServedStep | null {
  if (moves.length !== 1 || moves[0] !== 0) return null;
  const reveal: WellReveal = { band: s.band };
  return { done: true, reveal, payoutMult: s.band === 'coinBack' ? 1 : 0 };
}

export function check(s: WellSolution, answer: unknown): boolean {
  const moves = movesOf(answer);
  return moves !== null && outcome(s, moves)?.done === true;
}

export function solve(_s: WellSolution): WellAnswer {
  return { moves: [0] };
}
