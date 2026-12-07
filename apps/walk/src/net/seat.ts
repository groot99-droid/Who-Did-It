// R13.4c (docs/round13/walk-match.md): the walk's hook for your seat. Each frame it sends the keys and says where the
// eye stands in the open file: the server's position of your seat through the file's frame, or null when the seat is
// not placed yet or stands in another scene than the open file's (piece d loads that scene's file).
import type { Room } from '@colyseus/sdk';
import { loadScene } from '../stations/place';
import { MatchDriver, type Keys } from './drive';
import { areaFrame, gameToWalk } from './frame';

export class MatchSeat {
  private readonly driver: MatchDriver;
  /** Scene sizes in tiles, loaded on first need; null while loading or when the scene has no file. */
  private readonly sizes = new Map<string, { w: number; h: number } | null>();

  constructor(room: Room) {
    this.driver = new MatchDriver(room);
  }

  private size(sceneId: string): { w: number; h: number } | null {
    if (!this.sizes.has(sceneId)) {
      this.sizes.set(sceneId, null);
      void loadScene(sceneId).then((s) => this.sizes.set(sceneId, s ? s.size : null));
    }
    return this.sizes.get(sceneId) ?? null;
  }

  seat(
    now: number,
    keys: Keys,
    yaw: number,
    openScene: string,
    extras: Record<string, unknown>,
    kind: string | null,
  ): { x: number; z: number } | null {
    const pose = this.driver.pose(now);
    if (pose === null) return null;
    this.driver.input(now, keys, yaw);
    if (pose.sceneId !== openScene) return null;
    const size = this.size(pose.sceneId);
    return size && gameToWalk(pose.x, pose.y, areaFrame(size.w, size.h, extras, kind));
  }

  dispose(): void {
    this.driver.dispose();
  }
}
