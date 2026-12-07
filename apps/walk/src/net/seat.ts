// R13.4c (docs/round13/walk-match.md): the walk's hook for your seat. Each frame it sends the keys and says where the
// eye stands in the open file: the server's position of your seat through the file's frame, or null when the seat is
// not placed yet or stands in another scene than the open file's (piece d loads that scene's file).
import type { Room } from '@colyseus/sdk';
import { loadScene } from '../stations/place';
import type { IndexArea, WalkIndex } from '../areas';
import { MatchDriver, type Keys, type Pose } from './drive';
import { areaForSeat } from './follow';
import { areaFrame, gameToWalk } from './frame';

export class MatchSeat {
  private readonly driver: MatchDriver;
  /** Scene sizes in tiles, loaded on first need; null while loading or when the scene has no file. */
  private readonly sizes = new Map<string, { w: number; h: number } | null>();
  /** The seat's pose at the last frame, in whatever scene it stands. */
  private last: Pose | null = null;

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
    this.last = pose;
    if (pose === null) return null;
    this.driver.input(now, keys, yaw);
    if (pose.sceneId !== openScene) return null;
    const size = this.size(pose.sceneId);
    return size && gameToWalk(pose.x, pose.y, areaFrame(size.w, size.h, extras, kind));
  }

  /**
   * R13.4d: the index area that holds the seat, or null before it is placed or while its scene's size loads. The
   * village's sections share its 1.5 m frame, so a section is found from the seat's position in it.
   */
  wantArea(index: WalkIndex): IndexArea | null {
    const pose = this.last;
    if (pose === null) return null;
    const size = this.size(pose.sceneId);
    if (size === null) return null;
    const at = gameToWalk(pose.x, pose.y, areaFrame(size.w, size.h, {}));
    return areaForSeat(index, pose.sceneId, at.x, at.z);
  }

  dispose(): void {
    this.driver.dispose();
  }
}
