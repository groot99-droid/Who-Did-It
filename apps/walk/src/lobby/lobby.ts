// R13.4b (docs/round13/walk-match.md): the walk's lobby, a DOM panel over the walk. Name, Create or Join by code,
// the seats, Add or Remove an NPC seat and Start for the host. Loaded by a dynamic `import()` only on `#/play` or
// `#/join/CODE`, so the plain walk never fetches the network code.
import './lobby.css';
import { Connection, JoinFailed } from '../net/connection';
import { mountActs, type MatchActs } from './acts';
import { mountDeath, type DeathPanel } from './death';
import { mountPanels } from './panels';
import { canStart, cleanName, statusLine, type MatchRoute, type Roster } from '../net/route';

export { MatchSeat } from '../net/seat';

const NAME_KEY = 'wdi:walk:name';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

function storedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export interface LobbyHandle {
  readonly connection: Connection;
  /** R13.4h: your keys in the match, once the room is joined. */
  readonly acts: MatchActs | null;
  /** Call once a frame: the match panels follow the room. */
  frame(): void;
  destroy(): void;
}

export function mountLobby(parent: HTMLElement, route: MatchRoute, net = new Connection()): LobbyHandle {
  const panel = el('div', 'wdi-lobby');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Match lobby');
  panel.dataset.testid = 'lobby';
  const title = el('h2', 'wdi-lobby__title', 'Who Did It');
  const form = el('form', 'wdi-lobby__form');
  const name = el('input', 'wdi-lobby__name');
  name.placeholder = 'Your name';
  name.value = storedName();
  name.maxLength = 16;
  const code = el('input', 'wdi-lobby__code');
  code.placeholder = 'Party code';
  code.maxLength = 5;
  if (route.kind === 'join') code.value = route.code;
  const create = el('button', 'wdi-lobby__btn', 'Create a party');
  create.type = 'button';
  const join = el('button', 'wdi-lobby__btn', 'Join');
  join.type = 'submit';
  const error = el('p', 'wdi-lobby__error');
  error.setAttribute('role', 'alert');
  form.append(name, create, code, join);

  const room = el('div', 'wdi-lobby__room');
  room.hidden = true;
  const codeLine = el('p', 'wdi-lobby__codeline');
  codeLine.dataset.testid = 'party-code';
  const seats = el('ul', 'wdi-lobby__seats');
  const status = el('p', 'wdi-lobby__status');
  const npcAdd = el('button', 'wdi-lobby__btn', 'Add NPC');
  const npcRemove = el('button', 'wdi-lobby__btn', 'Remove NPC');
  const start = el('button', 'wdi-lobby__btn wdi-lobby__start', 'Start');
  const role = el('p', 'wdi-lobby__role');
  role.dataset.testid = 'role';
  room.append(codeLine, seats, status, npcAdd, npcRemove, start, role);
  panel.append(title, form, error, room);
  parent.append(panel);

  let started = false;
  let acts: MatchActs | null = null;
  let death: DeathPanel | null = null;
  const disposers = [
    net.on('roster', (r: Roster) => {
      if (!acts && net.room) acts = mountActs(parent, net.room, r.selfId);
      if (!death && net.room) death = mountDeath(parent, net.room, r.selfId);
      form.hidden = true;
      room.hidden = false;
      codeLine.textContent = `Party ${r.code}`;
      seats.replaceChildren(
        ...r.seats.map((s) =>
          el('li', s.connected ? '' : 'is-away', s.id === r.selfId ? `${s.name} (you)` : s.name),
        ),
        ...Array.from({ length: r.npcSeats }, () => el('li', 'is-npc', 'NPC')),
      );
      status.textContent = statusLine(r);
      const host = r.selfId === r.leaderId;
      npcAdd.hidden = npcRemove.hidden = start.hidden = !host || started;
      start.disabled = !canStart(r);
      if (location.hash !== `#/join/${r.code}`) history.replaceState(null, '', `#/join/${r.code}`);
    }),
    // Piece f draws the card in full; until then the lobby names the role so a match can be seen to start.
    net.on('role', (card) => {
      started = true;
      role.textContent = `Your role: ${card.roleId}`;
      panel.hidden = true; // the role card (panels.ts) takes over
      panel.classList.add('is-started');
      // Out of the way of the walk: only the role line stays, and clicks pass to the view.
      for (const e of [title, codeLine, seats, status, npcAdd, npcRemove, start]) e.hidden = true;
    }),
    net.on('left', () => {
      room.hidden = true;
      form.hidden = false;
      error.textContent = 'You left the party.';
    }),
  ];

  const go = async (connect: (n: string) => Promise<string>) => {
    const n = cleanName(name.value);
    if (n === null) {
      error.textContent = 'Names are 2 to 16 characters.';
      return;
    }
    try {
      localStorage.setItem(NAME_KEY, n);
    } catch {
      // a private window: the name is not kept
    }
    error.textContent = '';
    create.disabled = join.disabled = true;
    try {
      await connect(n);
    } catch (e) {
      error.textContent = e instanceof JoinFailed ? e.message : 'Could not reach the server.';
    } finally {
      create.disabled = join.disabled = false;
    }
  };
  create.addEventListener('click', () => void go((n) => net.create(n)));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void go((n) => net.join(code.value.trim(), n));
  });
  npcAdd.addEventListener('click', () => net.send('lobby.addNpc', {}));
  npcRemove.addEventListener('click', () => net.send('lobby.removeNpc', {}));
  start.addEventListener('click', () => net.send('lobby.start', {}));
  // Keys typed here are the lobby's, not the walk's.
  panel.addEventListener('keydown', (ev) => ev.stopPropagation());

  const panels = mountPanels(parent, net);
  return {
    connection: net,
    get acts() {
      return acts;
    },
    frame() {
      panels.frame();
      acts?.frame();
      death?.frame();
    },
    destroy() {
      panels.destroy();
      acts?.destroy();
      death?.destroy();
      for (const d of disposers) d();
      panel.remove();
    },
  };
}
