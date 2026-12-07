// R13.4h (docs/round13/walk-match.md): your keys in a match. E acts on the nearest thing in reach (a body to report, a
// clue to hold, the bell, a door), Q, R and F fire the card's active abilities, X strikes. The targets are read from
// the scene's public state and your own avatar, as the 2.5D client read them (`net/act.ts`); the server checks every
// one again and says why it refuses.
import type { Room } from '@colyseus/sdk';
import type { RoleRevealAbility } from '@wdi/shared/protocol';
import { loadScene } from '../stations/place';
import {
  SLOT_KEYS,
  STATUS_GHOST,
  aimOf,
  cardSlots,
  nearestHandle,
  pickTarget,
  promptWords,
  strikeTarget,
  tileCentre,
  type Avatar,
  type Point,
  type Target,
  type TargetWorld,
} from '../net/act';
import { INSPECT_REACH_PX, inspectLine, inspectLines, noticedLine, type InspectResult } from '../net/inspect';
import { voteTargets } from '../net/match';
import { interactionFails, refusalText, type RefusalIn } from '../net/refusals';

interface Collection<T> {
  forEach(cb: (item: T, key: string) => void): void;
}
interface SceneLike {
  avatars?: Collection<{ x: number; y: number; statusBits: number }>;
  bodies?: Collection<{ id: string; x: number; y: number; hidden: boolean }>;
  clues?: Collection<{ id: string; x: number; y: number; claimed: boolean }>;
  doors?: Collection<{ id: string; state: number }>;
  mobs?: Collection<{ id: string; x: number; y: number; state: number }>;
}
interface StateLike {
  players?: Collection<{ id: string; alive?: boolean; priv?: { avatar?: string } }>;
  scenes?: Collection<SceneLike>;
}

/** A door whose state is `DoorState.closed` is boarded (`@wdi/shared` schema). */
const DOOR_CLOSED = 1;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

/** Your scene, your avatar and what stands in it, read from the room's state; null before you are placed. */
interface Here {
  sceneId: string;
  scene: SceneLike;
  handle: string;
  me: Point;
  ghost: boolean;
  avatars: Avatar[];
}

function here(state: unknown, selfId: string): Here | null {
  const s = state as StateLike | undefined;
  let handle = '';
  let alive = true;
  s?.players?.forEach((p) => {
    if (p.id !== selfId) return;
    handle = p.priv?.avatar ?? '';
    alive = p.alive !== false;
  });
  if (!handle) return null;
  let out: Here | null = null;
  s?.scenes?.forEach((scene, sceneId) => {
    const avatars: Avatar[] = [];
    scene.avatars?.forEach((a, h) => avatars.push({ handle: h, x: a.x, y: a.y, statusBits: a.statusBits }));
    const own = avatars.find((a) => a.handle === handle);
    if (!own) return;
    out = {
      sceneId,
      scene,
      handle,
      me: { x: own.x, y: own.y },
      ghost: !alive || (own.statusBits & STATUS_GHOST) !== 0,
      avatars,
    };
  });
  return out;
}

const list = <T>(c: Collection<T> | undefined): T[] => {
  const out: T[] = [];
  c?.forEach((v) => out.push(v));
  return out;
};

export interface MatchActs {
  /** Call once a frame: the prompt follows what is in reach. */
  frame(): void;
  /** Whether E would act on something now (the walk's own stations then do not take it). */
  readonly hasTarget: boolean;
  /** A station's game is open: its keys are its own. */
  blocked: boolean;
  destroy(): void;
}

export function mountActs(parent: HTMLElement, room: Room, selfId: string): MatchActs {
  const prompt = el('div', 'wdi-match__prompt');
  prompt.dataset.testid = 'prompt';
  prompt.hidden = true;
  const toast = el('div', 'wdi-match__toast');
  toast.dataset.testid = 'toast';
  toast.setAttribute('role', 'status');
  const picker = el('div', 'wdi-match__vote wdi-match__picker');
  picker.dataset.testid = 'seat-picker';
  picker.hidden = true;
  parent.append(prompt, toast, picker);

  // R13.4k: the inspect card (UI.md 14.33), up until closed, replaced or six seconds pass.
  const card = el('section', 'wdi-match__vote wdi-match__inspect');
  card.dataset.testid = 'inspect';
  card.setAttribute('role', 'dialog');
  card.hidden = true;
  parent.append(card);
  let cardTimer = 0;
  const showCard = (r: InspectResult) => {
    const lines = inspectLines(r);
    const close = el('button', 'wdi-lobby__btn', 'Close');
    close.addEventListener('click', () => (card.hidden = true));
    const ul = (items: string[]) => {
      const u = el('ul', '');
      for (const i of items) u.append(el('li', '', i));
      return u;
    };
    card.replaceChildren(el('h3', '', lines.title), ul(lines.signs), ul(lines.facts), close);
    card.setAttribute('aria-label', lines.title);
    card.hidden = false;
    window.clearTimeout(cardTimer);
    cardTimer = window.setTimeout(() => (card.hidden = true), 6000);
  };

  let toastTimer = 0;
  const say = (words: string) => {
    toast.textContent = words;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.textContent = ''), 2500);
  };

  let abilities: RoleRevealAbility[] = [];
  const offRole = room.onMessage('roleReveal', (card: { abilities: RoleRevealAbility[] }) => {
    abilities = card.abilities;
  });
  // The server names a reason, never a sentence; the line is the one the 2.5D client showed (`net/refusals.ts`).
  const offInspect = [
    room.onMessage('inspect.result', (r: InspectResult) => showCard(r)),
    room.onMessage('inspect.noticed', (m: { lookId: string }) => say(noticedLine(m.lookId))),
    room.onMessage('inspect.hunch', (m: { copyId: string }) => {
      const line = inspectLine(m.copyId);
      if (line) say(line);
    }),
  ];
  const offError = room.onMessage('error', (e: RefusalIn) => {
    const line = refusalText(e, { dev: import.meta.env.DEV, fails: interactionFails });
    if (line) say(line);
  });

  /** Portals and the bell of each scene file, in pixels, loaded on first need. */
  const fixtures = new Map<string, { portals: TargetWorld['portals']; bell: Point | null } | null>();
  const fixturesOf = (sceneId: string) => {
    if (!fixtures.has(sceneId)) {
      fixtures.set(sceneId, null);
      void loadScene(sceneId).then((f) => {
        const raw = f as unknown as {
          portals?: Array<{ id: string; x: number; y: number }>;
          props?: Array<{ kind: string; x: number; y: number }>;
        } | null;
        const bell = raw?.props?.find((p) => p.kind === 'bell');
        fixtures.set(sceneId, {
          portals: (raw?.portals ?? []).map((p) => ({ id: p.id, ...tileCentre(p.x, p.y) })),
          bell: bell ? tileCentre(bell.x, bell.y) : null,
        });
      });
    }
    return fixtures.get(sceneId) ?? null;
  };

  let target: Target | null = null;
  let holding: string | null = null;
  const acts: MatchActs = {
    blocked: false,
    get hasTarget() {
      return target !== null && !acts.blocked;
    },
    frame() {
      const h = here(room.state, selfId);
      const fx = h && fixturesOf(h.sceneId);
      if (!h || !fx) {
        target = null;
      } else {
        const boarded = new Set<string>();
        h.scene.doors?.forEach((d) => d.state === DOOR_CLOSED && boarded.add(d.id));
        target = pickTarget(h.me, h.ghost, {
          bodies: list(h.scene.bodies),
          clues: list(h.scene.clues),
          bell: fx.bell,
          portals: fx.portals,
          boarded,
        });
        // Nothing else in reach: the nearest living figure, to inspect.
        if (target === null && !h.ghost) {
          const near = nearestHandle(h.avatars, h.handle, h.me, INSPECT_REACH_PX);
          if (near !== null) target = { kind: 'seat', id: near, x: h.me.x, y: h.me.y };
        }
      }
      const words = acts.blocked ? null : promptWords(target);
      prompt.hidden = words === null;
      prompt.textContent = words ?? '';
    },
    destroy() {
      offRole();
      offError();
      for (const off of offInspect) off();
      window.clearTimeout(cardTimer);
      card.remove();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      prompt.remove();
      toast.remove();
      picker.remove();
    },
  };

  const use = () => {
    const t = target;
    if (!t) return;
    switch (t.kind) {
      case 'body':
        room.send('act.reportBody', { bodyId: t.id });
        break;
      case 'bell':
        room.send('act.bell', {});
        break;
      case 'door':
        room.send('act.enterPortal', { portalId: t.id });
        break;
      case 'seat':
        room.send('act.inspect', { targetId: t.id });
        break;
      case 'clue':
        holding = t.id;
        room.send('act.hold', { action: 'collect', targetId: t.id, on: true });
        break;
    }
  };
  const release = () => {
    if (holding === null) return;
    room.send('act.hold', { action: 'collect', targetId: holding, on: false });
    holding = null;
  };

  const pickSeat = (abilityId: string, title: string) => {
    picker.replaceChildren(el('h3', '', title));
    for (const s of voteTargets(room.state)) {
      if (s.id === selfId) continue;
      const b = el('button', 'wdi-lobby__btn', s.name);
      b.addEventListener('click', () => {
        room.send('act.ability', { abilityId, targetId: s.id });
        picker.hidden = true;
      });
      picker.append(b);
    }
    const cancel = el('button', 'wdi-lobby__btn', 'Cancel');
    cancel.addEventListener('click', () => (picker.hidden = true));
    picker.append(cancel);
    picker.hidden = false;
  };

  const fire = (slot: number) => {
    const row = cardSlots(abilities)[slot];
    const h = here(room.state, selfId);
    if (!row || !h || h.ghost) return;
    const aim = aimOf(row.id);
    if (aim === null) return;
    if (aim.kind === 'seat') return pickSeat(row.id, row.name);
    if (aim.kind === 'none') return room.send('act.ability', { abilityId: row.id });
    const near = nearestHandle(h.avatars, h.handle, h.me, aim.reachPx);
    if (near === null) return say('Nobody is in reach.');
    room.send('act.ability', { abilityId: row.id, targetId: near });
  };

  const strike = () => {
    const h = here(room.state, selfId);
    if (!h || h.ghost) return;
    const t = strikeTarget(h.avatars, h.handle, list(h.scene.mobs), h.me);
    if (t === null) return say('Nobody is in reach.');
    room.send('act.ability', { abilityId: 'strike', targetId: t });
  };

  function down(e: KeyboardEvent): void {
    if (e.repeat || acts.blocked) return;
    const slot = (SLOT_KEYS as readonly string[]).indexOf(e.code);
    if (e.code === 'KeyE' || e.code === 'Enter') use();
    else if (slot >= 0) fire(slot);
    else if (e.code === 'KeyX') strike();
    else if (e.code === 'Escape') picker.hidden = card.hidden = true;
  }
  function up(e: KeyboardEvent): void {
    if (e.code === 'KeyE' || e.code === 'Enter') release();
  }
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return acts;
}
