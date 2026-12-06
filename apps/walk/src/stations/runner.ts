// The station games in the walk (DECISIONS A623): the prompt near a station, the camera's glide to the view's pose,
// the HUD strip, the touch pad, the judging and the result card. The board is dealt and judged by `@wdi/shared` only;
// nothing is paid or sent.
import { Group, Quaternion, Vector3, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import balanceJson from '@wdi/content/data/balance.json';
import {
  STATION_KINDS,
  generateStation,
  isServedKind,
  mulberry32,
  stationOutcome,
  type StationKind,
} from '@wdi/shared/rules';
import type { Collider } from '../physics/collider';
import { Actions, type Action } from './actions';
import { IDLE, again, begin, end, judge, leave, payWords, type Flow } from './flow';
import { loadScene, placeStations, stationOfKind, standIn, type Placed } from './place';
import { VIEWS, type StationView, type ViewModule } from './registry';
import './stations.css';

const BASES = (balanceJson as unknown as { minigames: Record<string, unknown> }).minigames;
const NEAR_M = 2;
const GLIDE_S = 0.45;
/** A finished board is held this long before the card, so the last dart is seen to land. */
const END_HOLD_S = 1.2;
const PAD: readonly (readonly [Action, string])[] = [
  ['left', '◀'],
  ['up', '▲'],
  ['down', '▼'],
  ['right', '▶'],
  ['x', 'X'],
  ['a', 'A'],
  ['b', 'B'],
];

export interface OpenWorld {
  root: Object3D;
  collider: Collider;
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text = '',
): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  n.className = cls;
  n.textContent = text;
  return n;
};

export class Stations {
  private placed: Placed[] = [];
  private flow: Flow = IDLE;
  private at: Placed | null = null;
  /** The open file's root, and the room's own models of the prop being played, hidden while its game is drawn. */
  private root: Object3D | null = null;
  private hidden: Object3D[] = [];
  private view: StationView | null = null;
  private board: { public: unknown; solution: unknown } | null = null;
  private group: Group | null = null;
  private mods = new Map<StationKind, ViewModule>();
  private pressed = new Set<Action>();
  private glide = 0;
  private hold = 0;
  private from = { pos: new Vector3(), quat: new Quaternion(), fov: 70 };
  private wantEnter = false;
  private readonly prompt = el('button', 'st-prompt');
  private readonly strip = el('div', 'st-strip');
  private readonly goal = el('div', 'st-goal');
  private readonly keys = el('div', 'st-keys', 'Esc or B leaves');
  private readonly line = el('div', 'st-line');
  private readonly pad = el('div', 'st-pad');
  private readonly card = el('div', 'st-card');
  private readonly still =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    root: HTMLElement,
    private readonly params: URLSearchParams,
    private readonly actions: Actions,
    private readonly touch: () => boolean,
  ) {
    this.prompt.type = 'button';
    this.prompt.hidden = this.strip.hidden = this.pad.hidden = this.card.hidden = true;
    this.prompt.addEventListener('click', () => (this.wantEnter = true));
    this.strip.append(this.goal, this.line, this.keys);
    for (const [a, label] of PAD) {
      const b = el('button', `st-${a}`, label);
      b.type = 'button';
      b.dataset.action = a;
      b.addEventListener('pointerdown', (e) => (e.preventDefault(), this.actions.set(a, 'touch', true)));
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const)
        b.addEventListener(ev, () => this.actions.set(a, 'touch', false));
      this.pad.append(b);
    }
    root.append(this.prompt, this.strip, this.pad, this.card);
  }

  /** The open game's group. The page draws it over the room in a pass of its own, so the walls, ceiling and
   * furniture round its prop never hide it; the room stays all round it as the backdrop. */
  get overlay(): Object3D | null {
    return this.view ? this.group : null;
  }

  get busy(): boolean {
    return this.flow.phase !== 'idle';
  }

  /** Places the stations of a newly opened file, and starts the `?station=` game at its spawn. */
  async open(
    world: OpenWorld,
    spawn: { position: Vector3; yaw: number } | null,
    sceneId: string | null,
    frame: 'village' | 'room' | null,
  ): Promise<void> {
    this.close();
    this.root = world.root;
    const asked = this.params.get('station') as StationKind | null;
    const kinds = asked ? [asked] : STATION_KINDS.filter((k) => VIEWS[k]);
    for (const k of kinds) if (VIEWS[k] && !this.mods.has(k)) this.mods.set(k, await VIEWS[k]!());
    const stand = (k: StationKind) => this.mods.get(k)?.stand ?? null;
    if (asked) {
      const st = stationOfKind(asked);
      if (!st || !spawn || stand(asked) === null)
        return console.warn(`?station=${asked}: no such kind with a view`);
      // Played where the open file keeps it (its prop, in its room), else one metre ahead of the spawn.
      const scene = sceneId ? await loadScene(sceneId) : null;
      const home = placeStations({
        root: world.root,
        collider: world.collider,
        scene,
        frame,
        spawn,
        stand,
      }).find((q) => q.kind === asked);
      this.placed = [home ?? { ...st, propId: 'standin', ...standIn(spawn, stand(asked)!), source: 'spawn' }];
      const level = Number(this.params.get('level')) || st.row.difficulty;
      this.enter(this.placed[0]!, level, Number(this.params.get('seed')) || 7);
      return;
    }
    const scene = sceneId ? await loadScene(sceneId) : null;
    this.placed = placeStations({ root: world.root, collider: world.collider, scene, frame, spawn, stand });
  }

  /** Leaves any game and forgets the open file's stations. */
  close(): void {
    this.leave();
    this.placed = [];
  }

  private standAt(p: Placed): Vector3 {
    const s = this.mods.get(p.kind)?.stand ?? 0;
    return p.at.clone().add(new Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw)).multiplyScalar(s));
  }

  private enter(p: Placed, level: number, seed: number): void {
    const mod = this.mods.get(p.kind);
    if (!mod) return;
    this.at = p;
    this.hideProp(p.propId);
    this.flow = begin(p.row, level, seed);
    this.from = {
      pos: this.camera.position.clone(),
      quat: this.camera.quaternion.clone(),
      fov: this.camera.fov,
    };
    this.glide = this.still ? GLIDE_S : 0;
    document.exitPointerLock?.();
    this.deal(mod);
  }

  private deal(mod: ViewModule): void {
    const p = this.at!;
    this.view?.destroy();
    if (this.group) this.scene.remove(this.group);
    this.board = generateStation(p.kind, this.flow.level, mulberry32(this.flow.seed), BASES[p.kind] as never);
    this.group = new Group();
    this.group.position.copy(p.at);
    this.group.rotation.y = p.yaw;
    this.scene.add(this.group);
    this.view = mod.build({
      group: this.group,
      pub: this.board.public,
      level: this.flow.level,
      still: this.still,
      ...(isServedKind(p.kind) && { outcome: (m) => stationOutcome(p.kind, this.board!.solution, m) }),
    });
    this.hold = 0;
    this.card.hidden = true;
    this.pressed.clear();
  }

  /** The game is the prop up close: the room's model of it (its `wdi_id`) would stand inside the game. */
  private hideProp(id: string): void {
    this.root?.traverse((o) => {
      if ((o.userData as { wdi_id?: unknown }).wdi_id === id && o.visible) {
        o.visible = false;
        this.hidden.push(o);
      }
    });
  }

  private leave(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
    if (!this.busy) return;
    this.view?.destroy();
    if (this.group) this.scene.remove(this.group);
    this.view = this.group = this.board = this.at = null;
    this.flow = leave();
    this.camera.fov = this.from.fov;
    this.camera.updateProjectionMatrix();
    this.strip.hidden = this.pad.hidden = this.card.hidden = true;
    this.pressed.clear();
  }

  private showCard(): void {
    const f = this.flow;
    const hud = this.view!.hud();
    const wager = BASES[this.at!.kind] as { payoutWin?: number };
    this.card.replaceChildren(
      el('h2', '', f.won ? 'Won' : 'Lost'),
      el('p', '', hud.goal),
      el(
        'p',
        'st-pay',
        `Practice: nothing is paid here. ${payWords(f.row!, wager.payoutWin ? { payoutWin: wager.payoutWin } : undefined)}`,
      ),
      el('p', 'st-keys', 'A: play again · B or Esc: leave'),
    );
    this.card.dataset.won = String(f.won);
    this.card.hidden = false;
  }

  /** One frame. Call after the walk has set the camera; while busy it takes the camera over. */
  frame(dt: number, use: boolean, foot: Vector3 | null): void {
    const events = this.actions.drain();
    if (!this.busy) {
      let near: Placed | null = null;
      let best = NEAR_M;
      for (const p of foot ? this.placed : []) {
        const s = this.standAt(p);
        const d = Math.hypot(s.x - foot!.x, s.z - foot!.z);
        if (d <= best && Math.abs(s.y - foot!.y) < 1.5) [near, best] = [p, d];
      }
      this.prompt.hidden = near === null;
      if (near) this.prompt.textContent = this.touch() ? near.label : `E · ${near.label}`;
      if (near && (use || this.wantEnter))
        this.enter(near, near.row.difficulty, (Math.random() * 2 ** 32) >>> 0);
      this.wantEnter = false;
      return;
    }
    this.prompt.hidden = true;
    for (const [a, down] of events) {
      // A key held from before the game (the E that opened it) is let go without effect.
      if (!down && !this.pressed.delete(a)) continue;
      if (down) this.pressed.add(a);
      if (a === 'b') {
        if (down) this.leave();
        if (!this.busy) return;
      } else if (this.flow.phase === 'result') {
        if (a === 'a' && down) {
          this.flow = again(this.flow);
          this.deal(this.mods.get(this.at!.kind)!);
        }
      } else this.view!.input(a, down);
    }
    const view = this.view!;
    view.update(dt);
    if (this.flow.phase === 'play' && view.over() && (this.hold += dt) >= END_HOLD_S) {
      this.flow = end(this.flow, judge(this.at!.kind, this.board!.solution, view.record()));
      this.showCard();
    }
    const hud = view.hud();
    this.goal.textContent = hud.goal;
    this.line.textContent = hud.line;
    this.keys.textContent = hud.keys ? `${hud.keys} · Esc or B leaves` : 'Esc or B leaves';
    this.strip.hidden = false;
    this.pad.hidden = !this.touch();
    // The camera glides to the view's pose.
    const pose = view.pose();
    const g = this.group!;
    const eye = g.localToWorld(new Vector3(...pose.eye));
    const look = g.localToWorld(new Vector3(...pose.look));
    this.glide = Math.min(GLIDE_S, this.glide + dt);
    const u = this.glide / GLIDE_S;
    const k = u * u * (3 - 2 * u);
    this.camera.position.copy(eye);
    this.camera.lookAt(look);
    const to = this.camera.quaternion.clone();
    this.camera.position.lerpVectors(this.from.pos, eye, k);
    this.camera.quaternion.slerpQuaternions(this.from.quat, to, k);
    // A narrow screen widens the view so the game fits across it.
    const fov = pose.fov ?? this.from.fov;
    const a = this.camera.aspect;
    const want = a < 1 ? (2 * Math.atan(Math.tan((fov * Math.PI) / 360) / a) * 180) / Math.PI : fov;
    this.camera.fov = this.from.fov + (want - this.from.fov) * k;
    this.camera.updateProjectionMatrix();
  }

  /** For `?debug`: `window.__walk.station`. */
  get debug(): object {
    const f = this.flow;
    return {
      phase: f.phase,
      id: f.row?.id ?? null,
      kind: this.at?.kind ?? null,
      level: f.level,
      seed: f.seed,
      won: f.won,
      source: this.at?.source ?? null,
      placed: this.placed.map((p) => ({
        id: p.row.id,
        prop: p.propId,
        source: p.source,
        at: p.at.toArray(),
      })),
      ...(this.view ? this.view.hud() : {}),
    };
  }
}
