import balance from '@wdi/content/data/balance.json';
import tasks from '@wdi/content/data/tasks.json';
import { M5B_COPY as C } from '../../ui/copy/m5b';
import { h } from '../../ui/dom';
import {
  MINIGAMES,
  skinOf,
  type MiniGame,
  type MiniGameEnd,
  type MiniGameFactory,
  type MiniGameSpec,
  type MiniKind,
} from './registry';
import { bandRng } from './board';
import type { MinigameKind } from '@wdi/shared/protocol';
import { isServedKind } from '@wdi/shared/rules';
import { endLine } from './endLine';
import { stationOfProp } from './stations';

export interface MinigameOpen {
  taskId: string;
  kind: MinigameKind;
  /** `S2C.minigameStart.public`: the board, as the server generated it. */
  public: unknown;
  /** Seconds before the Done control appears (`minigames.json` `assistS`). */
  assistS: number;
  /** A Cabal seat's fake task: the same board, the same answer, no `taskBar`. The copy is the same line. */
  fake?: boolean;
  /** The board's name where neither a task nor a station prop gives one (the `?minigame=` hook). */
  title?: string;
}

export interface MinigameModal {
  readonly root: HTMLElement;
  readonly taskId: string;
  /** Whether the board is a served kind's (GDD 3.35): it stays open until the server's `done`. */
  readonly served: boolean;
  /** The server's word on a station board (`S2C.minigameEnd`): shown, handed to the widget, and a `done` closes. */
  end(msg: MiniGameEnd): void;
  close(): void;
}

/** How long a served board shows its last line before it closes, so the line is read. */
export const END_HOLD_MS = 1800;

/** The task's own name (`tasks.json`), so the board says which work it is. */
const taskName = (taskId: string): string =>
  (tasks.tasks as Record<string, { name?: string } | undefined>)[taskId]?.name ??
  stationOfProp(taskId)?.name ??
  '';

const specOf = (kind: MinigameKind): MiniGameSpec => ({ kind, ...balance.minigames[kind] }) as MiniGameSpec;

/**
 * The main-mode station mini-game as a DOM modal (UI.md 14.19.6): the widget of `kind` inside a dialog, fed the
 * server's board (`bandRng`, `steps`, `holdS`), with the assist control after `assistS` and a way to step away. When the widget reports done the
 * modal sends the answer once through `send` and closes. `factory` is a seam for tests; it defaults to the registry's widget.
 */
export function openMinigame(
  parent: HTMLElement,
  open: MinigameOpen,
  send: (taskId: string, answer: unknown) => void,
  onClose: () => void,
  now: () => number = () => performance.now(),
  factory: MiniGameFactory | undefined = MINIGAMES[open.kind as MiniKind],
): MinigameModal {
  const stage = h('div', { class: 'wdi-m5b__stage', 'data-testid': 'minigame-stage' });
  const assist = h(
    'button',
    {
      type: 'button',
      class: 'wdi-btn wdi-btn--sm',
      hidden: true,
      'data-testid': 'minigame-assist',
      title: C['mini.assist.hint'],
    },
    C['mini.assist'],
  );
  const cancel = h(
    'button',
    { type: 'button', class: 'wdi-btn wdi-btn--sm wdi-btn--ghost', 'data-testid': 'minigame-cancel' },
    C['mini.cancel'],
  );
  const status = h('p', { class: 'wdi-hint', 'data-testid': 'minigame-status', 'aria-live': 'polite' });
  const root = h(
    'div',
    {
      class: 'wdi-root wdi-m5b__modal',
      role: 'dialog',
      'aria-modal': 'true',
      'data-testid': 'minigame',
      'data-kind': open.kind,
      'data-state': 'play',
    },
    h(
      'div',
      { class: 'wdi-m5b__panel wdi-m5b__panel--modal' },
      h('header', { class: 'wdi-m5b__head' }, h('h2', {}, C[open.fake ? 'mini.fake' : 'mini.title']), cancel),
      h('p', { class: 'wdi-m5b__sub', 'data-testid': 'minigame-task' }, open.title ?? taskName(open.taskId)),
      stage,
      status,
      h('div', { class: 'wdi-m5b__foot' }, assist),
    ),
  );
  parent.append(root);

  const served = isServedKind(open.kind);
  let widget: MiniGame | null = null;
  let finished = false;
  const finish = (assisted = false) => {
    if (finished) return;
    finished = true;
    root.dataset.state = 'sent';
    status.textContent = C['mini.sent'];
    // The Done control is the server's assist answer (GDD 3.16); a played board sends what the player did.
    send(open.taskId, assisted ? { assist: true } : (widget?.answer?.() ?? null));
    window.setTimeout(close, 400);
  };
  const close = () => {
    window.clearInterval(timer);
    widget?.destroy();
    widget = null;
    root.remove();
    onClose();
  };
  if (factory)
    widget = factory({
      root: stage,
      spec: specOf(open.kind),
      rng: bandRng(open.kind, open.public),
      skin: skinOf(open.taskId, open.kind),
      steps: (open.public as { steps?: number }).steps,
      holdS: (open.public as { holdS?: number }).holdS,
      pub: open.public,
      // A served board sends each record and waits for the server's word; `onDone` is not its way out.
      onDone: () => (served ? undefined : finish()),
      ...(served && { submit: (answer: unknown) => (finished ? undefined : send(open.taskId, answer)) }),
    });
  const born = now();
  const timer = window.setInterval(() => {
    assist.hidden = open.assistS <= 0 || (now() - born) / 1000 < open.assistS || finished;
  }, 500);
  assist.addEventListener('click', () => finish(true));
  cancel.addEventListener('click', () => {
    if (!finished) close();
  });
  const end = (msg: MiniGameEnd) => {
    if (finished && !served) return;
    widget?.reveal?.(msg);
    const line = endLine(msg);
    if (line) status.textContent = line;
    if (!msg.done || finished) return;
    finished = true;
    root.dataset.state = 'done';
    root.dataset.won = String(msg.won);
    window.setTimeout(close, END_HOLD_MS);
  };
  return { root, taskId: open.taskId, served, end, close };
}
