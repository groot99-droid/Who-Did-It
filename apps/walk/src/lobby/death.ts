// R13.4l (docs/round13/walk-match.md): the panel of your own death over the walk. A ghost's panel lists every role and
// closes so the ghost can walk on; the line's panel stays until the seat is alive again.
import type { Room } from '@colyseus/sdk';
import { loadScene } from '../stations/place';
import { DEATH_COPY, deathView, type Killed } from '../net/death';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

interface Collection<T> {
  forEach(cb: (item: T, key: string) => void): void;
}
type Players = Collection<{ id: string; name: string; alive?: boolean }>;

export interface DeathPanel {
  /** Call once a frame: a seat on the line that is alive again closes its panel. */
  frame(): void;
  destroy(): void;
}

export function mountDeath(parent: HTMLElement, room: Room, selfId: string): DeathPanel {
  const panel = el('section', 'wdi-match__vote wdi-match__death');
  panel.dataset.testid = 'death';
  panel.setAttribute('role', 'dialog');
  panel.hidden = true;
  parent.append(panel);
  let waitingForLife = false;

  const show = async (m: Killed) => {
    const names = new Map<string, string>();
    (room.state as { players?: Players }).players?.forEach((p) => names.set(p.id, p.name));
    const scene = (await loadScene(m.sceneId).catch(() => null)) as { name?: string } | null;
    const v = deathView(m, names, scene?.name ?? m.sceneId?.replaceAll('_', ' '));
    const body: HTMLElement[] = [el('h3', '', v.title), ...v.lines.map((l) => el('p', '', l))];
    if (v.roles.length > 0) {
      body.push(el('p', 'wdi-match__note', DEATH_COPY['ghost.roles']));
      const list = el('ul', '');
      for (const [name, role] of v.roles) list.append(el('li', '', `${name}: ${role}`));
      body.push(list);
    }
    if (v.kind !== 'line') {
      const close = el('button', 'wdi-lobby__btn', 'Close');
      close.addEventListener('click', () => (panel.hidden = true));
      body.push(close);
    }
    panel.replaceChildren(...body);
    panel.setAttribute('aria-label', v.title);
    panel.dataset.kind = v.kind;
    panel.hidden = false;
    waitingForLife = v.kind === 'line';
  };
  const off = room.onMessage('killed', (m: Killed) => void show(m));

  return {
    frame() {
      if (!waitingForLife) return;
      let alive = false;
      (room.state as { players?: Players }).players?.forEach((p) => {
        if (p.id === selfId) alive = p.alive !== false;
      });
      if (!alive) return;
      waitingForLife = false;
      panel.replaceChildren(el('h3', '', DEATH_COPY['line.back']));
      window.setTimeout(() => (panel.hidden = true), 3000);
    },
    destroy() {
      off();
      panel.remove();
    },
  };
}
