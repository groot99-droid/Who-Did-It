// R13.4c (docs/round13/walk-match.md): the walk's hook for your seat. Each frame it sends the keys and says where the
// eye stands in the open file: the server's position of your seat through the file's frame, or null when the seat is
// not placed yet or stands in another scene than the open file's (piece d loads that scene's file).
import type { Room } from '@colyseus/sdk';
import type { Object3D } from 'three';
import { loadScene } from '../stations/place';
import type { IndexArea, WalkIndex } from '../areas';
import { MatchDriver, type Keys, type Pose } from './drive';
import { Figures, readFigures } from './figures';
import { areaForSeat } from './follow';
import { areaFrame, gameToWalk } from './frame';

export class MatchSeat {
  private readonly driver: MatchDriver;
  /** Scene sizes in tiles, loaded on first need; null while loading or when the scene has no file. */
  private readonly sizes = new Map<string, { w: number; h: number } | null>();
  /** The seat's pose at the last frame, in whatever scene it stands. */
  private last: Pose | null = null;
  private figures: Figures | null = null;

  constructor(private readonly room: Room) {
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

  /**
   * R13.4e: draws the others of your scene under `parent` when the open file is that scene's, else none. Call after
   * `seat` in the same frame.
   */
  others(
    now: number,
    parent: Object3D,
    openScene: string,
    extras: Record<string, unknown>,
    kind: string | null,
    ground: (x: number, z: number) => number | null,
  ): number {
    this.figures ??= new Figures(parent);
    const pose = this.last;
    const size = pose && pose.sceneId === openScene ? this.size(pose.sceneId) : null;
    const frame = size && areaFrame(size.w, size.h, extras, kind);
    this.figures.update(now, frame ? readFigures(this.room.state) : [], frame, ground);
    return this.figures.count;
  }

  /** Your seat's scene and position in pixels at the last frame (the debug hook reads it). */
  get pose(): Pose | null {
    return this.last;
  }

  /** Where the others stand (the debug hook reads it). */
  get figurePositions(): Array<[string, number, number, number]> {
    return this.figures?.positions() ?? [];
  }

  dispose(): void {
    this.driver.dispose();
  }
}
