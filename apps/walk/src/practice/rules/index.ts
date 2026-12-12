// The seven gathering games' rules (GDD 3.36, approved A625), by kind.
import * as breakRule from './break';
import * as chop from './chop';
import * as dig from './dig';
import * as forage from './forage';
import * as pry from './pry';
import * as saw from './saw';
import * as sharpen from './sharpen';
import type { WalkPracticeBases } from './bases';
import type { Board, GatherRow, Rng } from './machine';

export const GATHER_KINDS = ['chop', 'break', 'pry', 'saw', 'sharpen', 'forage', 'dig'] as const;
export type GatherKind = (typeof GATHER_KINDS)[number];

export interface GatherRule {
  generate(level: number, rng: Rng, bases: WalkPracticeBases, row: GatherRow): Board<unknown>;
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

export type { WalkPracticeBases } from './bases';
export type { GatherRow, PracticeRecord } from './machine';
