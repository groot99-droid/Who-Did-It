// A station's buttons (DECISIONS A623): presses and releases of eight actions from the keyboard, the first gamepad and
// the touch pad the runner shows. A view hears only these, never a key or a button.
export type Action = 'up' | 'down' | 'left' | 'right' | 'a' | 'x' | 'y' | 'b';
export type ActionEvent = readonly [Action, boolean];

const KEYS: Record<string, Action> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'a',
  KeyE: 'a',
  Enter: 'a',
  KeyX: 'x',
  KeyQ: 'x',
  KeyY: 'y',
  KeyR: 'y',
  Escape: 'b',
  Backspace: 'b',
};
/** Standard gamepad buttons: A, B, X, Y and the d-pad. */
const PAD: readonly (readonly [number, Action])[] = [
  [0, 'a'],
  [1, 'b'],
  [2, 'x'],
  [3, 'y'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
];

export class Actions {
  private queue: ActionEvent[] = [];
  /** The codes holding each action down (two keys can hold one action). */
  private readonly holders = new Map<Action, Set<string>>();

  constructor(
    target: Pick<Window, 'addEventListener'> | null = typeof window === 'undefined' ? null : window,
  ) {
    target?.addEventListener('keydown', (e) => {
      const a = KEYS[e.code];
      if (a && !e.repeat) this.set(a, e.code, true);
    });
    target?.addEventListener('keyup', (e) => {
      const a = KEYS[e.code];
      if (a) this.set(a, e.code, false);
    });
    target?.addEventListener('blur', () => {
      for (const [a, codes] of this.holders) for (const c of [...codes]) this.set(a, c, false);
    });
  }

  /** A press or release from a source named `code` (a key code, `pad<n>`, `touch`). */
  set(a: Action, code: string, down: boolean): void {
    const codes = this.holders.get(a) ?? new Set<string>();
    this.holders.set(a, codes);
    const was = codes.size > 0;
    if (down) codes.add(code);
    else codes.delete(code);
    if (was !== codes.size > 0) this.queue.push([a, down]);
  }

  /** Every press and release since the last call; the first gamepad is read here. */
  drain(pad: Gamepad | null = firstPad()): ActionEvent[] {
    for (const [i, a] of PAD) this.set(a, `pad${i}`, pad?.buttons[i]?.pressed ?? false);
    const out = this.queue;
    this.queue = [];
    return out;
  }
}

function firstPad(): Gamepad | null {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
  for (const p of navigator.getGamepads()) if (p?.connected) return p;
  return null;
}
