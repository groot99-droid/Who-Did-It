// The seven gathering games' rules (GDD 3.36, approved A625), by kind, moved from the walk in R13.2 (A629). Imported
// as `@wdi/shared/rules/gather`; the server deals and judges them from R13.3.
import * as breakRule from './break';
import * as chop from './chop';
import * as dig from './dig';
import * as forage from './forage';
import * as pry from './pry';
import * as saw from './saw';
import * as sharpen from './sharpen';
import type { GatherBases } from './bases';
import type { Board, GatherRow, Rng } from './machine';

export * from './bases';
export * from './machine';
export { breakRule, chop, dig, forage, pry, saw, sharpen };

export const GATHER_KINDS = ['chop', 'break', 'pry', 'saw', 'sharpen', 'forage', 'dig'] as const;
export type GatherKind = (typeof GATHER_KINDS)[number];

export interface GatherRule {
  generate(level: number, rng: Rng, bases: GatherBases, row: GatherRow): Board<unknown>;
  check(solution: never, record: unknown): boolean;
}

export const GATHER_RULES: Record<GatherKind, GatherRule> = {
  chop,
  break: breakRule,
  pry,
  saw,
  sharpen,
  forage,
  dig,
};
