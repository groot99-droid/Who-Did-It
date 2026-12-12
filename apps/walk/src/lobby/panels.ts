// R13.4f (docs/round13/walk-match.md): the match's panels over the walk. The role card (Tab opens it again), the
// banner with the phase and its time, the meeting's vote, the vote's result and the game over. They read the same
// public state and private messages the 2.5D client read (`net/match.ts`), so they can reveal no more.
import type { RoleRevealPayload } from '@wdi/shared/protocol';
import type { Connection } from '../net/connection';
import {
  bannerWords,
  inMeeting,
  isVoting,
  roleName,
  voteTargets,
  voteWords,
  winnerWords,
  type Clock,
} from '../net/match';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

function names(state: unknown): Map<string, string> {
  const m = new Map<string, string>();
  (
    state as { players?: { forEach(cb: (p: { id: string; name: string }) => void): void } } | undefined
  )?.players?.forEach((p) => m.set(p.id, p.name));
  return m;
}

export interface MatchPanels {
  /** Call once a frame: the banner and the vote follow the room's state. */
  frame(): void;
  destroy(): void;
}

export function mountPanels(parent: HTMLElement, net: Connection): MatchPanels {
  const banner = el('div', 'wdi-match__banner');
  banner.dataset.testid = 'banner';
  banner.hidden = true;

  const card = el('div', 'wdi-match__card');
  card.dataset.testid = 'role-card';
  card.setAttribute('role', 'dialog');
  card.hidden = true;

  const vote = el('div', 'wdi-match__vote');
  vote.dataset.testid = 'vote';
  vote.hidden = true;
  const voteTitle = el('h3', '', 'Vote');
  const voteList = el('div', 'wdi-match__votelist');
  const voteNote = el('p', 'wdi-match__note');
  vote.append(voteTitle, voteList, voteNote);

  const over = el('div', 'wdi-match__over');
  over.dataset.testid = 'game-over';
  over.hidden = true;

  parent.append(banner, card, vote, over);

  let roleCard: RoleRevealPayload | null = null;
  let voted = '';
  let voteKey = '';
  const drawCard = (c: RoleRevealPayload) => {
    const ready = el('button', 'wdi-lobby__btn', 'Ready');
    ready.addEventListener('click', () => {
      net.send('lobby.ready', { ready: true });
      card.hidden = true;
    });
    card.replaceChildren(
      el('h2', 'wdi-match__role', roleName(c.roleId)),
      el(
        'p',
        'wdi-match__team',
        c.team === 'cabal' ? 'The Cabal' : c.team === 'neutral' ? 'On your own' : 'The village',
      ),
      el('p', '', c.goal),
      el('p', 'wdi-match__note', c.cardText),
      ...(c.abilities.length ? [el('p', '', `Abilities: ${c.abilities.map((a) => a.name).join(', ')}`)] : []),
      ...(c.teammates.length ? [el('p', '', `With you: ${c.teammates.map((t) => t.name).join(', ')}`)] : []),
      ...(c.beware ? [el('p', 'wdi-match__note', c.beware)] : []),
      el('p', 'wdi-match__note', 'Tab shows this card again.'),
      ready,
    );
    card.hidden = false;
  };

  const castVote = (id: string) => {
    net.send('meeting.vote', { targetId: id });
    voted = id;
    voteKey = '';
  };

  const disposers = [
    net.on('role', (c) => {
      roleCard = c;
      drawCard(c);
    }),
    net.message<{ ejectedId?: string; role?: string }>('voteResult', (r) => {
      voteNote.textContent = voteWords(r, names(net.room?.state));
    }),
    net.message<{ winner: number; roles: Record<string, string>; summary: string }>('gameOver', (g) => {
      const who = names(net.room?.state);
      over.replaceChildren(el('h2', '', winnerWords(g.winner)), el('p', '', g.summary), el('ul', '', ''));
      over
        .querySelector('ul')!
        .append(
          ...Object.entries(g.roles).map(([id, role]) =>
            el('li', '', `${who.get(id) ?? id}: ${roleName(role)}`),
          ),
        );
      over.hidden = false;
      vote.hidden = true;
    }),
  ];

  const tab = (ev: KeyboardEvent) => {
    if (ev.code !== 'Tab' || !roleCard) return;
    ev.preventDefault();
    if (card.hidden) drawCard(roleCard);
    else card.hidden = true;
  };
  window.addEventListener('keydown', tab);

  return {
    frame() {
      const s = net.room?.state as Partial<Clock> | undefined;
      if (!s || typeof s.phase !== 'number') return;
      const clock: Clock = {
        phase: s.phase,
        phaseEndsTick: s.phaseEndsTick ?? 0,
        tick: s.tick ?? 0,
        round: s.round ?? 0,
      };
      banner.hidden = false;
      banner.textContent = bannerWords(clock);
      vote.hidden = !inMeeting(clock.phase) || !over.hidden;
      if (!inMeeting(clock.phase)) {
        voted = '';
        voteNote.textContent = '';
      }
      // The list is drawn again only when what it shows changes: a button under the pointer must stay put.
      const targets = isVoting(clock.phase) ? voteTargets(net.room?.state) : [];
      const key = `${isVoting(clock.phase)}|${voted}|${targets.map((t) => t.id).join(',')}`;
      if (key === voteKey) return;
      voteKey = key;
      voteTitle.textContent = isVoting(clock.phase) ? 'Vote' : 'Meeting: talk it over';
      voteList.replaceChildren(
        ...[...targets, { id: 'skip', name: 'Skip' }]
          .filter(() => isVoting(clock.phase))
          .map((t) => {
            const b = el('button', 'wdi-lobby__btn', t.id === voted ? `${t.name} (your vote)` : t.name);
            b.disabled = voted !== '';
            b.addEventListener('click', () => castVote(t.id));
            return b;
          }),
      );
    },
    destroy() {
      for (const d of disposers) d();
      window.removeEventListener('keydown', tab);
      banner.remove();
      card.remove();
      vote.remove();
      over.remove();
    },
  };
}
