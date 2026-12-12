// The station games and chores in the walk (DECISIONS A623, A624): the prompt near a place, the pocket a chore's tool
// rides in, the camera's glide to the view's pose, the HUD strip, the touch pad, the judging and the result card. The
// board is dealt and judged by `@wdi/shared` only; nothing is paid or sent.
import { Group, Quaternion, Vector3, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import { isServedKind, mulberry32, stationOutcome, type StationKind } from '@wdi/shared/rules';
import type { Collider } from '../physics/collider';
import { Actions, type Action } from './actions';
import { IDLE, again, begin, end, leave, type Flow } from './flow';
import { TASKS, boardGame, boardOfTask, choreGame, itemName, takeOf } from './games';
import { craftById } from '../practice/craft';
import {
  choices,
  findProp,
  loadScene,
  placeStations,
  stationOfKind,
  standIn,
  thingOfProp,
  walkProp,
  thingStand,
  TAKE_STAND,
  walkProp,
  type Placed,
  type Thing,
} from './place';
import { place as setModel } from './models';
import { gatherGame, gatherSpec } from '../practice/games';
import { VIEWS, type StationView, type ViewModule } from './registry';
import './stations.css';

const NEAR_M = 2;
const GLIDE_S = 0.45;
/** A finished board is held this long before the card, so the last dart is seen to land. */
const END_HOLD_S = 1.2;
/** The longest step a game is advanced by in one frame: a hitch slows a game down rather than skipping past it. */
const MAX_STEP_S = 0.1;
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

/** Whether a placed thing is where a dev hook's game is played: the game itself, the chore at the same prop (the
 * letter at the dartboard), a recipe it offers, or the prop a chore's board is played at (its target). */
function homeOf(q: Placed, h: Placed): boolean {
  const id = h.game?.id;
  if (!id) return false;
  const targets = Object.values(TASKS)
    .filter((t) => boardOfTask(t.id)?.id === id)
    .flatMap((t) => (t.targets ?? []).map((x) => x.prop));
  return (
    q.game?.id === id ||
    q.alt?.game?.id === id ||
    !!(q as { crafts?: { id: string }[] }).crafts?.some((c) => c.id === id) ||
    targets.includes(q.propId)
  );
}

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
  private mods = new Map<string, ViewModule>();
  /** The practice pocket (DECISIONS A624): one carried tool, kept across areas, lost on reload. */
  private pocket: string | null = null;
  private pressed = new Set<Action>();
  private glide = 0;
  private hold = 0;
  /** Seconds of play on the board, for a one-round board's limit (`Game.limitS`). */
  private clock = 0;
  private timedOut = false;
  private from = { pos: new Vector3(), quat: new Quaternion(), fov: 70 };
  private wantEnter = false;
  /** The chooser open at a place that offers more than one thing (a station, a chore, its recipes). */
  private choosing: { at: Placed; list: Thing[]; sel: number } | null = null;
  private readonly choose = el('div', 'st-choose');
  private readonly prompt = el('button', 'st-prompt');
  private readonly strip = el('div', 'st-strip');
  private readonly goal = el('div', 'st-goal');
  private readonly keys = el('div', 'st-keys', 'Esc or B leaves');
  private readonly line = el('div', 'st-line');
  private readonly pad = el('div', 'st-pad');
  private readonly card = el('div', 'st-card');
  private readonly carry = el('div', 'st-carry');
  private readonly note = el('div', 'st-note');
  private noteS = 0;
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
    this.carry.hidden = this.note.hidden = this.choose.hidden = true;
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
    root.append(this.prompt, this.strip, this.pad, this.card, this.carry, this.note, this.choose);
  }

  /** The open game's group. The page draws it over the room in a pass of its own, so the walls, ceiling and
   * furniture round its prop never hide it; the room stays all round it as the backdrop. */
  get overlay(): Object3D | null {
    return this.view ? this.group : null;
  }

  get busy(): boolean {
    return this.flow.phase !== 'idle' || this.choosing !== null;
  }

  private async load(views: Iterable<string>): Promise<void> {
    for (const v of views) if (VIEWS[v] && !this.mods.has(v)) this.mods.set(v, await VIEWS[v]!());
  }

  /** The view's stand, or null when the view is not loaded. */
  private stand = (view: string): number | null => this.mods.get(view)?.stand ?? null;

  /**
   * The dev hooks: `?station=<kind>`, `?board=<row id>` (a station or chore board, a jail game, `lockpick`, played at
   * once), `?craft=<recipe id>` (a station recipe's board, played at once), `?chore=<task id>` (its source and its
   * target side by side), `?prop=<prop id>` (what that prop of any scene offers, to the right of the spawn, to walk
   * up to) and `?gather=<interaction or resource id>` (a gathering game, played at once). Null when none is asked.
   */
  private async hooked(spawn: { position: Vector3; yaw: number }): Promise<Placed[] | null> {
    const at = (stand: number, side = 0) => {
      const s = standIn(spawn, stand);
      const r = new Vector3(Math.cos(spawn.yaw), 0, -Math.sin(spawn.yaw)).multiplyScalar(side);
      return { at: s.at.add(r), yaw: s.yaw, propId: 'standin', source: 'spawn' as const };
    };
    const kind = this.params.get('station');
    if (kind) {
      const t = stationOfKind(kind);
      const stand = t?.game && this.stand(t.game.view);
      return t && stand != null ? [{ ...t, ...at(stand) }] : null;
    }
    const board = this.params.get('board') ?? this.params.get('craft');
    if (board) {
      const game = this.params.has('craft') ? craftById(board) : boardGame(board);
      const stand = game && this.stand(game.view);
      return game && stand != null ? [{ game, take: null, label: game.label, ...at(stand) }] : null;
    }
    const propId = this.params.get('prop');
    if (propId) {
      const found = await findProp(propId);
      const t = found && thingOfProp(found.prop);
      const stand = t && thingStand(t, this.stand);
      return t && stand != null ? [{ ...t, ...at(stand, 1.6), propId }] : null;
    }
    const gather = this.params.get('gather');
    const spec = gather ? gatherSpec(gather) : null;
    if (gather) {
      const game = spec && gatherGame(spec);
      const stand = game && this.stand(game.view);
      return game && stand != null ? [{ game, take: null, label: game.label, ...at(stand) }] : null;
    }
    const chore = this.params.get('chore');
    const task = chore ? TASKS[chore] : undefined;
    const b = task && boardOfTask(task.id);
    if (task && b) {
      const game = choreGame(task, b);
      const take = takeOf(task);
      const stand = this.stand(game.view);
      if (stand == null) return null;
      const out: Placed[] = [{ game, take: null, label: task.name, ...at(stand, 1.6) }];
      if (take) out.push({ game: null, take, label: take.label, ...at(TAKE_STAND, -1.6) });
      return out;
    }
    return null;
  }

  /** Places the stations and chores of a newly opened file, and starts a dev hook's game at its spawn. */
  async open(
    world: OpenWorld,
    spawn: { position: Vector3; yaw: number } | null,
    sceneId: string | null,
    frame: 'village' | 'room' | null,
  ): Promise<void> {
    this.close();
    this.root = world.root;
    await this.load(Object.keys(VIEWS));
    const hooked = spawn && (await this.hooked(spawn));
    const asked = ['station', 'board', 'craft', 'gather', 'chore', 'prop'].find((k) => this.params.has(k));
    if (asked) {
      if (!hooked)
        return console.warn(`?${asked}=${this.params.get(asked)}: nothing with a view by that name`);
      // A game (?station, ?board, ?craft, ?gather) is played where the open file keeps it (its prop, in its room),
      // else beside the spawn.
      const home =
        asked !== 'station' && asked !== 'board' && asked !== 'craft' && asked !== 'gather'
          ? undefined
          : placeStations({
              root: world.root,
              collider: world.collider,
              scene: sceneId ? await loadScene(sceneId) : null,
              frame,
              spawn,
              stand: this.stand,
            }).find((q) => homeOf(q, hooked[0]!));
      // Played at its home's place, as the hook's own game (a recipe at the station that offers it, a chore's board at
      // its target).
      this.placed = home
        ? [
            { ...hooked[0]!, at: home.at, yaw: home.yaw, propId: home.propId, source: home.source },
            ...hooked.slice(1),
          ]
        : hooked;
      this.dress(world.root);
      const first = this.placed[0]!;
      if (
        (asked === 'station' || asked === 'board' || asked === 'craft' || asked === 'gather') &&
        first.game
      ) {
        const level = Number(this.params.get('level')) || first.game.difficulty;
        this.enter(first, level, Number(this.params.get('seed')) || 7);
      }
      return;
    }
    const scene = sceneId ? await loadScene(sceneId) : null;
    this.placed = placeStations({
      root: world.root,
      collider: world.collider,
      scene,
      frame,
      spawn,
      stand: this.stand,
    });
    this.dress(world.root);
  }

  /** The stations the built map has no model of yet (`WALK_PROPS`): their models stand where they are played. */
  private dress(root: Object3D): void {
    for (const q of this.placed) {
      const w = walkProp(q.propId);
      if (w)
        void setModel(root, w.model, [q.at.x, q.at.y, q.at.z], w.size, q.yaw).then((m) => {
          if (m) m.userData.wdi_id = q.propId;
        });
    }
  }

  /** Leaves any game and forgets the open file's stations. */
  close(): void {
    this.shut();
    this.leave();
    this.placed = [];
  }

  private standAt(p: Placed): Vector3 {
    const s = thingStand(p, this.stand) ?? 0;
    return p.at.clone().add(new Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw)).multiplyScalar(s));
  }

  private enter(p: Placed, level: number, seed: number): void {
    const mod = p.game && this.mods.get(p.game.view);
    if (!mod || !p.game) return;
    this.at = p;
    this.hideProp(p.propId);
    this.flow = begin(p.game, level, seed);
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
    this.board = p.game!.deal(this.flow.level, mulberry32(this.flow.seed));
    this.group = new Group();
    this.group.position.copy(p.at);
    this.group.rotation.y = p.yaw;
    this.scene.add(this.group);
    this.view = mod.build({
      group: this.group,
      pub: this.board.public,
      dress: p.game!.dress ?? p.game!.id,
      level: this.flow.level,
      still: this.still,
      ...(isServedKind(p.game!.view) && {
        outcome: (m) => stationOutcome(p.game!.view as StationKind, this.board!.solution, m),
      }),
    });
    this.hold = this.clock = 0;
    this.timedOut = false;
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
    const game = this.at!.game!;
    const hud = this.view!.hud();
    const used = f.won && game.needs && this.pocket === game.needs.item;
    if (used) this.pocket = null;
    const won = f.won === true;
    const [record, solution] = [this.view!.record(), this.board!.solution];
    this.card.replaceChildren(
      el('h2', '', game.title?.(won, record, solution) ?? (won ? 'Won' : 'Lost')),
      el('p', '', hud.goal),
      ...(this.timedOut ? [el('p', '', `Out of time: ${game.limitS} s for this board.`)] : []),
      ...(used ? [el('p', '', `${itemName(game.needs!.item)} used.`)] : []),
      el(
        'p',
        'st-pay',
        `${game.practice ?? 'Practice: nothing is paid here.'} ${game.pay(won, record, solution)}`,
      ),
      el('p', 'st-keys', 'A: play again · B or Esc: leave'),
    );
    this.card.dataset.won = String(f.won);
    this.card.hidden = false;
  }

  /** A short line over the prompt, for a few seconds. */
  private say(text: string): void {
    this.note.textContent = text;
    this.note.hidden = false;
    this.noteS = 3;
  }

  /** What a place offers now: only games whose view is loaded. */
  private offers = (p: Placed): Thing[] => choices(p, this.pocket, (g) => this.mods.has(g.view));

  /** E at a place: one offer is used at once; more open the chooser. */
  private use(here: Placed): void {
    const list = this.offers(here);
    if (list.length > 1) return this.openChooser(here, list);
    if (list[0]) this.useThing(here, list[0]);
  }

  private openChooser(at: Placed, list: Thing[]): void {
    this.choosing = { at, list, sel: 0 };
    this.prompt.hidden = true;
    document.exitPointerLock?.();
    this.drawChooser();
  }

  private drawChooser(): void {
    const c = this.choosing!;
    const items = c.list.map((t, i) => {
      const b = el('button', i === c.sel ? 'st-pick st-sel' : 'st-pick', t.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (this.choosing !== c) return;
        this.shut();
        this.useThing(c.at, t);
      });
      return b;
    });
    this.choose.replaceChildren(...items, el('p', 'st-keys', '▲▼ choose · A: this one · B or Esc: leave'));
    this.choose.dataset.sel = String(c.sel);
    this.choose.hidden = false;
  }

  /** Closes the chooser without choosing. */
  private shut(): void {
    this.choosing = null;
    this.choose.hidden = true;
    this.pad.hidden = true;
  }

  /** Takes a chore's tool, or opens a game (a chore's only with its tool in the pocket). */
  private useThing(here: Placed, t: Thing): void {
    const p: Placed = { ...here, ...t };
    if (p.take) {
      if (this.pocket === p.take.item) return this.say(`You already carry ${itemName(p.take.item)}.`);
      if (this.pocket) this.say(`You put down ${itemName(this.pocket)} and take ${itemName(p.take.item)}.`);
      else this.say(`You take ${itemName(p.take.item)}.`);
      this.pocket = p.take.item;
      return;
    }
    const g = p.game!;
    if (g.needs && this.pocket !== g.needs.item) return this.say(g.needs.fail);
    this.enter(p, g.difficulty, (Math.random() * 2 ** 32) >>> 0);
  }

  /** One frame. Call after the walk has set the camera; while busy it takes the camera over. */
  frame(dt: number, use: boolean, foot: Vector3 | null): void {
    const events = this.actions.drain();
    if ((this.noteS -= dt) <= 0) this.note.hidden = true;
    this.carry.hidden = this.pocket === null || this.busy;
    if (this.pocket) this.carry.textContent = `Carrying: ${itemName(this.pocket)}`;
    if (!this.busy) {
      let near: Placed | null = null;
      let best = NEAR_M;
      for (const p of foot ? this.placed : []) {
        const s = this.standAt(p);
        const d = Math.hypot(s.x - foot!.x, s.z - foot!.z);
        if (d <= best && Math.abs(s.y - foot!.y) < 1.5) [near, best] = [p, d];
      }
      const offers = near ? this.offers(near) : [];
      this.prompt.hidden = offers.length === 0;
      const more = offers.length > 1 ? ` · and ${offers.length - 1} more` : '';
      if (offers[0]) this.prompt.textContent = `${this.touch() ? '' : 'E · '}${offers[0].label}${more}`;
      if (near && offers.length > 0 && (use || this.wantEnter)) this.use(near);
      this.wantEnter = false;
      return;
    }
    if (this.choosing) return this.chooserFrame(events);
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
          this.deal(this.mods.get(this.at!.game!.view)!);
        }
      } else this.view!.input(a, down);
    }
    const view = this.view!;
    const step = Math.min(dt, MAX_STEP_S);
    const limit = this.at!.game!.limitS;
    if (this.flow.phase === 'play' && !view.over()) {
      view.update(step);
      this.clock += step;
      // A one-round board left unfinished past its time is lost, as a slow answer (GDD 3.27, 3.35).
      if (limit && this.clock >= limit && !view.over()) {
        this.timedOut = true;
        this.flow = end(this.flow, false);
        this.showCard();
      }
    } else view.update(step);
    if (this.flow.phase === 'play' && view.over() && (this.hold += dt) >= END_HOLD_S) {
      this.flow = end(this.flow, this.at!.game!.judge(this.board!.solution, view.record()));
      this.showCard();
    }
    const hud = view.hud();
    const left = limit && this.flow.phase === 'play' ? Math.max(0, Math.ceil(limit - this.clock)) : null;
    this.goal.textContent = left === null ? hud.goal : `${hud.goal} · ${left} s left`;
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

  /** The chooser's keys: up and down move, A uses the one chosen, B leaves. The E that opened it is let go. */
  private chooserFrame(events: readonly (readonly [Action, boolean])[]): void {
    const c = this.choosing!;
    this.pad.hidden = !this.touch();
    for (const [a, down] of events) {
      if (!down) continue;
      if (a === 'b') return this.shut();
      if (a === 'up' || a === 'down') {
        c.sel = (c.sel + (a === 'up' ? -1 : 1) + c.list.length) % c.list.length;
        this.drawChooser();
      } else if (a === 'a') {
        this.shut();
        return this.useThing(c.at, c.list[c.sel]!);
      }
    }
  }

  /** For `?debug`: `window.__walk.station`. */
  get debug(): object {
    const f = this.flow;
    return {
      phase: f.phase,
      choosing: this.choosing
        ? { sel: this.choosing.sel, list: this.choosing.list.map((t) => t.label) }
        : null,
      id: f.game?.id ?? null,
      kind: this.at?.game?.view ?? null,
      pocket: this.pocket,
      level: f.level,
      seed: f.seed,
      won: f.won,
      source: this.at?.source ?? null,
      left: this.at?.game?.limitS ? Math.max(0, this.at.game.limitS - this.clock) : null,
      timedOut: this.timedOut,
      placed: this.placed.map((p) => ({
        id: p.game?.id ?? `take:${p.take?.item}`,
        prop: p.propId,
        source: p.source,
        at: p.at.toArray(),
      })),
      ...(this.view ? this.view.hud() : {}),
    };
  }
}
