// The station views of the walk (DECISIONS A623). Adding a kind is one `v_<kind>.ts` and one line in VIEWS; the
// contract below is `apps/walk/README.md`, "Stations".
import type { Group } from 'three';
import type { ServedStep } from '@wdi/shared/rules';
import type { Action } from './actions';

/** Where the camera stands, in the station's frame: the game at the origin, the player toward +Z. */
export interface Pose {
  eye: readonly [number, number, number];
  look: readonly [number, number, number];
  /** Vertical field of view in degrees; the walk's own when absent. */
  fov?: number;
}

export interface ViewCtx {
  /** The station's frame: add every mesh here; the runner removes the group on leave. */
  group: Group;
  /** The board's public part, from `generateMinigame`. */
  pub: unknown;
  /** The row that opened the view (`lanternPour`, `tavernDarts`): a board kind's view dresses itself by it. */
  dress?: string;
  level: number;
  /** Reduced motion: no glide, no shake; cues in colour and words. */
  still: boolean;
  /**
   * A served kind only (a wager, the well): the shared rule's reading of the moves so far (`stationOutcome` on the
   * board's solution), the word the 2.5D server sends back. The view shows only what it reveals.
   */
  outcome?: (moves: readonly number[]) => ServedStep | null;
}

export interface ViewHud {
  /** The goal, one plain line. */
  goal: string;
  /** This kind's controls, one short line (the runner adds "Esc or B leaves"). */
  keys?: string;
  /** What to do next, or how the board stands. */
  line: string;
  /** Figures for tests and `?debug` (`window.__walk.station.data`). */
  data: Record<string, string | number | boolean>;
}

export interface StationView {
  pose(): Pose;
  /** An action pressed (`down` true) or released. `b` is the runner's (leave) and never reaches a view. */
  input(action: Action, down: boolean): void;
  /** Runs the view's clock and its picture on by `dt` seconds. */
  update(dt: number): void;
  /** The record of play so far, as the rule's `check` (or `outcome`) reads it. */
  record(): unknown;
  /** The hand is finished: the runner judges the record now. A view never decides a win. */
  over(): boolean;
  hud(): ViewHud;
  destroy(): void;
}

export interface ViewModule {
  /** How far from the game the player stands, in metres along +Z. */
  stand: number;
  build(ctx: ViewCtx): StationView;
}

/** By view name: a station kind, or a board kind (`games.ts` `Game.view`). */
export const VIEWS: Record<string, () => Promise<ViewModule>> = {
  dice: () => import('./v_dice'),
  cards: () => import('./v_cards'),
  darts: () => import('./v_darts'),
  fishing: () => import('./v_fishing'),
  bell: () => import('./v_bell'),
  cipher: () => import('./v_cipher'),
  well: () => import('./v_well'),
  safe: () => import('./v_safe'),
  knead: () => import('./v_knead'),
  rake: () => import('./v_rake'),
  peel: () => import('./v_peel'),
  measure: () => import('./v_measure'),
  pour: () => import('./v_pour'),
  slide: () => import('./v_slide'),
  tap: () => import('./v_tap'),
  crates: () => import('./v_crates'),
  stoke: () => import('./v_stoke'),
  lockpick: () => import('./v_lockpick'),
  search: () => import('./v_search'),
  // The gathering games of the practice (A624, GDD 3.36).
  chop: () => import('../practice/v_chop'),
  break: () => import('../practice/v_break'),
  pry: () => import('../practice/v_pry'),
  saw: () => import('../practice/v_saw'),
  sharpen: () => import('../practice/v_sharpen'),
  forage: () => import('../practice/v_forage'),
  dig: () => import('../practice/v_dig'),
};
