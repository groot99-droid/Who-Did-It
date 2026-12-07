import type { RoleRevealPayload } from '@wdi/shared';
import { addLobbyStyle } from './style';
import { roleLines, type LobbyView } from './view';

/**
 * R13.4 (A629): the lobby panel of a match (`?play`): a name, Create or Join by code, then the party's seats with the
 * leader's controls, and the role card at the start. Names are players' words, so every line is set as text, never as
 * markup. The panel stops its own keys so typing a name does not walk the player.
 */

type Attrs = Record<string, string>;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', { type: 'button', ...(cls && { class: cls }) }, label);
  b.addEventListener('click', onClick);
  return b;
}

export interface LobbyActions {
  create(name: string): void;
  join(code: string, name: string): void;
  addNpc(): void;
  removeNpc(): void;
  start(): void;
  ready(): void;
}

/** A button of a panel. */
export interface PanelButton {
  label: string;
  onClick(): void;
  quiet?: boolean;
  disabled?: boolean;
}

export class Lobby {
  readonly root: HTMLElement;
  /** The phase line at the top of the view, empty outside play. */
  readonly clock: HTMLElement;
  private shown = '';

  constructor(
    parent: HTMLElement,
    private readonly act: LobbyActions,
  ) {
    addLobbyStyle(parent.ownerDocument);
    this.root = el('div', { class: 'net-panel', 'data-net': 'lobby' });
    // Keys typed here are the panel's: the walk's input listens on the window.
    for (const t of ['keydown', 'keyup'] as const) this.root.addEventListener(t, (e) => e.stopPropagation());
    this.clock = el('div', { class: 'net-clock', 'data-net': 'clock' });
    this.clock.hidden = true;
    parent.append(this.root, this.clock);
  }

  setClock(line: string): void {
    this.clock.hidden = line === '';
    if (this.clock.textContent !== line) this.clock.textContent = line;
  }

  /** Whether the panel covers the view (the walk's wish is zero while it does). */
  get open(): boolean {
    return !this.root.hidden;
  }

  hide(): void {
    this.root.hidden = true;
    this.shown = '';
  }

  private show(key: string, ...kids: Node[]): void {
    this.root.hidden = false;
    if (key === this.shown) return;
    this.shown = key;
    this.root.replaceChildren(...kids);
  }

  /** Name, then Create or Join; `error` is the last join's line. */
  showJoin(name: string, error = '', busy = false): void {
    const nameIn = el('input', {
      name: 'name',
      maxlength: '16',
      placeholder: 'Your name',
      autocomplete: 'nickname',
    });
    nameIn.value = name;
    const codeIn = el('input', {
      name: 'code',
      maxlength: '5',
      placeholder: 'Code',
      autocapitalize: 'characters',
    });
    const create = button('Create a party', () => this.act.create(nameIn.value));
    const join = button('Join', () => this.act.join(codeIn.value, nameIn.value), 'quiet');
    create.disabled = join.disabled = busy;
    this.show(
      `join:${error}:${busy}`,
      el('h1', {}, 'Play Who Did It'),
      el('label', {}, 'Name', nameIn),
      el('div', { class: 'row' }, create),
      el('label', {}, 'Or join with a code', codeIn),
      el('div', { class: 'row' }, join),
      el('p', { class: 'error', 'data-net': 'error' }, error),
    );
  }

  /** The party: its code, its seats, and Start and the NPC seats for the leader. */
  showRoom(code: string, view: LobbyView): void {
    const rows = view.seats.map((s) =>
      el(
        'li',
        {},
        s.name + (s.self ? ' (you)' : ''),
        el(
          'span',
          { class: 'mark' },
          [s.leader && 'leader', !s.connected && 'away'].filter(Boolean).join(' · '),
        ),
      ),
    );
    const controls = view.leader
      ? [
          el(
            'div',
            { class: 'row' },
            button('Add an NPC', () => this.act.addNpc(), 'quiet'),
            button('Remove an NPC', () => this.act.removeNpc(), 'quiet'),
          ),
          el(
            'div',
            { class: 'row' },
            button('Start', () => this.act.start()),
          ),
        ]
      : [el('p', {}, 'The leader starts the match.')];
    this.show(
      `room:${code}:${view.leader}:${JSON.stringify(view.seats)}`,
      el('h1', {}, 'Your party'),
      el('p', {}, 'Share this code:'),
      el('div', { class: 'code', 'data-net': 'code' }, code),
      el('p', {}, view.count),
      el('ul', {}, ...rows),
      ...controls,
    );
  }

  /** The role card; Ready closes it (`lobby.ready`), and the server starts the day when every seat is ready. */
  showCard(card: RoleRevealPayload): void {
    const { title, lines } = roleLines(card);
    this.show(
      `card:${card.roleId}`,
      el('h1', { 'data-net': 'role' }, title),
      ...lines.map((l) => el('p', {}, l)),
      el(
        'div',
        { class: 'row' },
        button('Ready', () => {
          this.act.ready();
          this.hide();
        }),
      ),
    );
  }

  /** A panel of lines and buttons: the meeting, the verdict, the end. `key` changes when its content does. */
  showPanel(key: string, net: string, title: string, lines: string[], buttons: PanelButton[] = []): void {
    const row = buttons.length
      ? [
          el(
            'div',
            { class: 'row' },
            ...buttons.map((b) => {
              const e = button(b.label, b.onClick, b.quiet ? 'quiet' : '');
              e.disabled = b.disabled ?? false;
              return e;
            }),
          ),
        ]
      : [];
    this.show(
      `panel:${key}`,
      el('h1', { 'data-net': net }, title),
      ...lines.map((l) => el('p', {}, l)),
      ...row,
    );
  }

  /** A one-line notice in the panel (waiting for the others, the party is gone). */
  showNote(title: string, line: string): void {
    this.show(`note:${title}:${line}`, el('h1', {}, title), el('p', {}, line));
  }
}
