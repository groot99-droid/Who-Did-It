import balance from '@wdi/content/data/balance.json';
import { TILE_PX } from '@wdi/shared/constants';
import type Phaser from 'phaser';
import { REG_WORLD, type WorldFeed } from '../../net/world';
import { stationSpots, type StationSpot } from '../../view/minigames/stations';
import { fill } from '../copy';
import { STATION_COPY as C } from '../copy/stations';
import { h, overlayRoot } from '../dom';
import { nearest } from '../M5bLayer';

const REACH_PX = balance.doors.reachTiles * TILE_PX;
/** Mock and server phase ids with the world running: grace, day, dusk, night, and the final night. */
const VERB_PHASES = new Set([2, 3, 4, 5, 11]);

export interface StationLayer {
  /** E pressed or released; true when the layer took the press (a station prop in reach). */
  use(down: boolean): boolean;
  destroy(): void;
}

/**
 * The station layer over the World (GDD 3.35, A620; UI.md 14.64): the prompt at a prop whose hold opens a mini-game
 * through the logic table (a station game, the lock-pick, a jail game), and the `interact` hold that asks the server
 * for it. The board itself is the mini-game dialog (`M5bLayer` opens it on `minigameStart`); the server decides
 * every refusal, which the refusal toast shows in the interaction's own words. SHARED FILE: a kind's builder does
 * not edit it.
 */
export function mountStationLayer(
  scene: Phaser.Scene,
  blocked: () => boolean = () => false,
  parent: HTMLElement = overlayRoot(),
): StationLayer | null {
  const feed = scene.registry.get(REG_WORLD) as WorldFeed | undefined;
  return feed ? new Layer(scene, feed, parent, blocked) : null;
}

/** The prompt line for a spot. */
export const stationPrompt = (s: StationSpot): string => fill(C['station.prompt'], { label: s.label });

class Layer implements StationLayer {
  private readonly root: HTMLElement;
  private readonly prompt: HTMLButtonElement;
  private spots: StationSpot[] = [];
  private target: StationSpot | null = null;
  private gone = false;
  private readonly offs: Array<() => void> = [];

  constructor(
    scene: Phaser.Scene,
    private readonly feed: WorldFeed,
    parent: HTMLElement,
    /** Whether a World verb (a body, a clue, the bell, a door) holds the key now. */
    private readonly blocked: () => boolean,
  ) {
    this.prompt = h('button', {
      type: 'button',
      class: 'wdi-m5b__prompt',
      hidden: true,
      'data-testid': 'station-prompt',
    });
    this.root = h(
      'div',
      { class: 'wdi-root wdi-m5b wdi-station', 'data-testid': 'station-layer' },
      this.prompt,
    );
    parent.append(this.root);
    this.prompt.addEventListener('pointerdown', () => this.use(true));

    const onUpdate = () => this.tick();
    scene.events.on('update', onUpdate);
    this.offs.push(() => scene.events.off('update', onUpdate));
    const sceneId = (scene as unknown as { sceneId?: string }).sceneId ?? '';
    if (sceneId)
      void import('@wdi/content').then(({ scenes }) => {
        const props = (scenes as unknown as Record<string, { props?: SpotProp[] }>)[sceneId]?.props ?? [];
        if (!this.gone) this.spots = stationSpots(props, TILE_PX);
      });
  }

  use(down: boolean): boolean {
    const t = this.target;
    if (this.gone || !t) return false;
    if (down) this.feed.hold('interact', t.propId, true);
    return true;
  }

  private tick(): void {
    const me = this.feed.snapshot().find((p) => p.id === this.feed.selfId)?.presence;
    const live =
      VERB_PHASES.has(this.feed.clock().phase) && !this.feed.dead() && !this.feed.sleeping().asleep;
    // Another layer's prompt (a task, a bed, a counter) or an open board wins the key and the line.
    const busy = this.blocked() || overlayBusy(this.prompt);
    const t = me && live && !busy ? nearest(me, this.spots, REACH_PX) : null;
    if (t === this.target) return;
    this.target = t;
    this.prompt.hidden = !t;
    this.prompt.textContent = t ? stationPrompt(t) : '';
    this.prompt.title = t?.hint ?? '';
  }

  destroy(): void {
    this.gone = true;
    for (const off of this.offs) off();
    this.root.remove();
  }
}

/** Whether another prompt is showing or a mini-game dialog is open. */
function overlayBusy(own: HTMLElement): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[data-testid="minigame"]')) return true;
  for (const el of document.querySelectorAll<HTMLElement>('.wdi-m5b__prompt'))
    if (el !== own && !el.hidden) return true;
  return false;
}

type SpotProp = { id: string; kind: string; x: number; y: number };
