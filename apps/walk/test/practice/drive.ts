// Plays a gathering view through its input and update only, as a player would: a strategy reads the HUD's data each
// frame and says which actions are held; the driver presses and releases to match.
import { Group } from 'three';
import { mulberry32 } from '@wdi/shared/rules';
import type { Action } from '../../src/stations/actions';
import type { StationView, ViewModule } from '../../src/stations/registry';
import { gatherGame, gatherSpec } from '../../src/practice/games';

export const STEP = 1 / 60;
export type Data = Record<string, number | string | boolean>;
/** A strategy: the actions to hold this frame, and the actions to tap (down and up) this frame. */
export type Strategy = (d: Data) => { hold?: Action[]; tap?: Action[] };

export function deal(id: string, mod: ViewModule, level: number, seed: number, stem?: string) {
  const spec = gatherSpec(id, stem);
  if (!spec) throw new Error(`no gathering game for ${id}`);
  const game = gatherGame(spec);
  const board = game.deal(level, mulberry32(seed));
  const view = mod.build({ group: new Group(), pub: board.public, level, still: true, dress: id });
  return { spec, game, board, view, pub: board.public as Record<string, unknown> };
}

export function drive(view: StationView, strategy: Strategy, frames = 60 * 240): void {
  const held = new Set<Action>();
  for (let i = 0; i < frames && !view.over(); i++) {
    const want = strategy(view.hud().data);
    const hold = new Set(want.hold ?? []);
    for (const a of [...held])
      if (!hold.has(a)) {
        view.input(a, false);
        held.delete(a);
      }
    for (const a of hold)
      if (!held.has(a)) {
        view.input(a, true);
        held.add(a);
      }
    for (const a of want.tap ?? []) {
      view.input(a, true);
      view.input(a, false);
    }
    view.update(STEP);
  }
  for (const a of held) view.input(a, false);
}
