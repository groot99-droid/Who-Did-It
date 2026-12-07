/**
 * The lobby's and the role card's styles, on the walk's own tokens (`style.css` `:root`). Added once, as a style
 * element, so the lobby keeps to its own folder.
 */
const CSS = `
.net-panel {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: min(26rem, calc(100vw - 2rem));
  max-height: calc(100vh - 2rem);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 1.25rem;
  border-radius: 0.75rem;
  background: var(--panel);
  color: var(--ink);
  pointer-events: auto;
  z-index: 20;
}
.net-panel h1 { margin: 0 0 0.75rem; font-size: 1.25rem; text-wrap: balance; }
.net-panel p { margin: 0.4rem 0; color: var(--muted); line-height: 1.4; }
.net-panel .code { font: 600 1.75rem/1 ui-monospace, monospace; letter-spacing: 0.2em; color: var(--accent); }
.net-panel input {
  width: 100%;
  box-sizing: border-box;
  margin: 0.25rem 0 0.5rem;
  padding: 0.5rem;
  border: 1px solid var(--muted);
  border-radius: 0.4rem;
  background: var(--ink-dark);
  color: var(--ink);
  font: inherit;
}
.net-panel .row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
.net-panel button {
  flex: 1 1 auto;
  min-height: 2.5rem;
  padding: 0.4rem 0.9rem;
  border: 0;
  border-radius: 0.4rem;
  background: var(--accent);
  color: var(--ink-dark);
  font: 600 1rem/1 inherit;
  cursor: pointer;
}
.net-panel button.quiet { background: transparent; color: var(--ink); border: 1px solid var(--muted); }
.net-panel button:disabled { opacity: 0.5; cursor: default; }
.net-panel ul { list-style: none; margin: 0.5rem 0; padding: 0; }
.net-panel li { display: flex; justify-content: space-between; padding: 0.3rem 0; border-bottom: 1px solid rgb(255 255 255 / 0.08); }
.net-panel li .mark { color: var(--muted); font-size: 0.85rem; }
.net-panel .error { color: var(--danger); }
.net-clock {
  position: fixed;
  top: max(0.75rem, env(safe-area-inset-top, 0px));
  left: 50%;
  transform: translateX(-50%);
  padding: 0.35rem 0.9rem;
  border-radius: 999px;
  background: var(--panel);
  color: var(--ink);
  font: 600 0.95rem/1.2 inherit;
  pointer-events: none;
  z-index: 15;
}
`;

export function addLobbyStyle(doc: Document = document): void {
  if (doc.getElementById('net-style')) return;
  const el = doc.createElement('style');
  el.id = 'net-style';
  el.textContent = CSS;
  doc.head.append(el);
}
