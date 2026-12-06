import {
  balance,
  economy,
  interactions,
  items,
  minigames,
  scenes,
  propStem,
  type Mode,
  type SceneId,
  type StationGame,
  type StationReward,
} from '@wdi/content';
import {
  PropState,
  S2C,
  TICK_RATE,
  TILE_PX,
  checkMinigame,
  generateMinigame,
  isServedKind,
  isStationKind,
  stationOutcome,
  type MinigameKind,
  type MinigamePuzzle,
  type PlayerState,
  type S2CPayloads,
  type WellReveal,
  type WellSolution,
} from '@wdi/shared';
import type { PartyRoom } from '../../rooms/PartyRoom';
import { grantCharm } from '../body/charm';
import { movePurse, balanceOf, TOWN } from '../economy/purse';
import { addStack, canAdd, take } from '../Inventory';
import { emitNoise } from '../Noise';
import { npcMemory } from '../npc/memory';
import { type PlayerSim, simOf } from '../RoomSim';
import { canSee } from '../Sight';
import { isVerbPhase, reject, sceneIndex, tileCentre } from '../World';
import { refusal, type Refusal } from '../refusal';
import { clientOf } from '../seatIds';
import { restoreTools } from '../interact/resolve';
import { spentByWrong, tooFast } from '../anticheat';

/**
 * The station games (GDD 3.35, A620; docs/round8/stations.md 2): a mode of the logic table whose `minigame` is a row
 * of `minigames.json` `stations` opens a board at a prop, through the same `minigameStart` and `minigame.result` the
 * task mini-games use, so every action is a queued command consumed in `step()`. One generic path serves every row:
 *
 * - a SKILL game's answer is a record `checkMinigame` replays; a right answer gives the row's `reward`, the Done
 *   control its `base`, and a wrong answer leaves the board open unless the row is `oneRound` or it is the
 *   `minigames.anticheat.maxRetries`-th (A630);
 * - a WAGER (dice, cards) takes its stake from the purse when the record's first move arrives, before anything is
 *   shown, and pays `payoutMult` times the stake back at the end, so a seat never loses more than it laid;
 * - the WELL is the owner's luck meter (A200): one coin, one roll, five bands.
 *
 * Every draw is the server's, on a stream of its own keyed by seat (`stations`, `wager`, `well`), made when the board
 * opens and kept here. What a game gives goes to the seat's private view and to `minigameEnd`, which only that seat
 * receives; nothing public changes with the result, and the only thing read from a card is the well's one extra
 * find, which lands in the private inventory like any other item.
 */

interface OpenStation {
  propId: string;
  sceneId: SceneId;
  gameId: string;
  interactionId: string;
  puzzle: MinigamePuzzle;
  startTick: number;
  /** A served game's record as far as the server has accepted it. */
  moves: number[];
  /** Scrip taken from the purse for this board. */
  staked: number;
  /** R13.1 (A630): wrong answers so far; the board is lost at `minigames.anticheat.maxRetries`. */
  wrong?: number;
}

interface Tally {
  /** Plays by `<round>|<gameId>`. */
  today: Map<string, number>;
  /** Plays of the match, by game id (the well's price grows with them). */
  total: Map<string, number>;
  /** The seat's price multiplier and the round it was won or lost in. */
  haggle?: { round: number; mult: number };
}

interface Memory {
  opens: Map<string, OpenStation>;
  tallies: Map<string, Tally>;
}

/** Room memory keyed by the match's `MatchSeeds` (a new object at every Start), as the purse ledger is. */
const memories = new WeakMap<object, Memory>();

function memOf(room: PartyRoom): Memory {
  let m = memories.get(room.seeds);
  if (!m) memories.set(room.seeds, (m = { opens: new Map(), tallies: new Map() }));
  return m;
}

function tallyOf(room: PartyRoom, seat: string): Tally {
  const { tallies } = memOf(room);
  let t = tallies.get(seat);
  if (!t) tallies.set(seat, (t = { today: new Map(), total: new Map() }));
  return t;
}

const dayKey = (room: PartyRoom, gameId: string): string => `${room.state.round}|${gameId}`;

/** How many times the seat may play `game` in a day, or undefined for no limit. */
function perDayOf(game: StationGame): number | undefined {
  const b = balance.minigames;
  if (game.kind === 'dice') return b.dice.playsPerDay;
  if (game.kind === 'cards') return b.cards.playsPerDay;
  if (game.kind === 'well') return b.well.playsPerDay;
  return game.perDay;
}

/** The seconds a board may stay open, or undefined for no limit. */
function boardSOf(game: StationGame): number | undefined {
  if (game.kind === 'dice') return balance.minigames.dice.boardS;
  if (game.kind === 'cards') return balance.minigames.cards.boardS;
  return game.boardS;
}

function countPlay(room: PartyRoom, seat: string, gameId: string): void {
  const t = tallyOf(room, seat);
  const key = dayKey(room, gameId);
  t.today.set(key, (t.today.get(key) ?? 0) + 1);
  t.total.set(gameId, (t.total.get(gameId) ?? 0) + 1);
}

/** The plays the seat has made of `gameId` today and in the match (tests). */
export const stationPlays = (
  room: PartyRoom,
  seat: string,
  gameId: string,
): { today: number; total: number } => {
  const t = tallyOf(room, seat);
  return { today: t.today.get(dayKey(room, gameId)) ?? 0, total: t.total.get(gameId) ?? 0 };
};

/** The board the seat has open, as the server keeps it (tests read the solution to answer it). */
export const openStation = (room: PartyRoom, seat: string): OpenStation | undefined =>
  memOf(room).opens.get(seat);

/**
 * What a shop asks this seat for something it asks `ask` for (the hook in `economy/shops.ts`): a haggle won or lost
 * today moves it by `haggleWinMult` or `haggleLoseMult`, never under 1 Scrip.
 */
export function haggled(room: PartyRoom, seat: string, ask: number): number {
  const h = tallyOf(room, seat).haggle;
  if (!h || h.round !== room.state.round) return ask;
  return Math.max(1, Math.round(ask * h.mult));
}

const streamOf = (kind: MinigameKind): 'wager' | 'well' | 'stations' =>
  kind === 'well' ? 'well' : isServedKind(kind) ? 'wager' : 'stations';

/**
 * Opens the station game `gameId` on a prop (called by the resolver's `handleInteract` after its own checks: the
 * phase, the reach, the prop's state, the mode's inputs). Returns null when `gameId` is no station game, a refusal
 * for the resolver to send in the interaction's own words, or `'opened'`.
 */
export function startStation(
  room: PartyRoom,
  sessionId: string,
  gameId: string,
  t: { sceneId: SceneId; id: string; x: number; y: number },
  interactionId: string,
  mode: Mode,
): Refusal | 'opened' | null {
  const game = minigames.stations[gameId];
  if (!game) return null;
  const player = room.state.players.get(sessionId);
  const p = simOf(room).players.get(sessionId);
  if (!player || !p) return refusal('NOT_IN_PLAY');
  const tally = tallyOf(room, sessionId);
  const limit = perDayOf(game);
  if (limit !== undefined && (tally.today.get(dayKey(room, gameId)) ?? 0) >= limit)
    return refusal('NOTHING_THERE');
  const plays = tally.total.get(gameId) ?? 0;
  const puzzle = generateMinigame(
    game.kind,
    game.difficulty,
    room.seeds.get(streamOf(game.kind), sessionId),
    balance.minigames,
    { plays },
  );
  // No coin, no spin: the least a seat can lay must be in its purse before a board is dealt.
  const least =
    game.kind === 'well'
      ? (puzzle.solution as WellSolution).price
      : game.kind === 'dice' || game.kind === 'cards'
        ? Math.min(...balance.minigames[game.kind].stakes)
        : (game.stake ?? 0);
  if (balanceOf(room, sessionId) < least) return refusal('NEED_SCRIP');
  const open: OpenStation = {
    propId: t.id,
    sceneId: t.sceneId,
    gameId,
    interactionId,
    puzzle,
    startTick: room.state.tick,
    moves: [],
    staked: 0,
  };
  // A skill game played for Scrip takes its stake at the door, and a limited one is spent when it opens, so a hard
  // draw cannot be looked at and dropped. A served game is counted when its stake is laid.
  if (!isServedKind(game.kind)) {
    if (game.stake !== undefined) open.staked = movePurse(room, sessionId, TOWN, game.stake, 'wager');
    countPlay(room, sessionId, gameId);
  }
  memOf(room).opens.set(sessionId, open);
  if (mode.noise) emitNoise(room, t.sceneId, t.x, t.y, balance.noise[mode.noise], mode.noise, sessionId);
  clientOf(room, sessionId)?.send(S2C.minigameStart, {
    taskId: t.id,
    kind: game.kind,
    public: puzzle.public,
  });
  return 'opened';
}

/** Why this seat cannot work its open board now, or null. */
function stationProblem(room: PartyRoom, p: PlayerSim, open: OpenStation): Refusal | null {
  if (!isVerbPhase(room.state.phase)) return refusal('PHASE_CLOSED');
  if (p.dead || !p.placed) return refusal('NOT_IN_PLAY');
  const prop = scenes[open.sceneId].props.find((q) => q.id === open.propId);
  if (!prop || p.sceneIdx !== sceneIndex(open.sceneId)) return refusal('NO_TARGET');
  const x = tileCentre(prop.x, TILE_PX);
  const y = tileCentre(prop.y, TILE_PX);
  if (Math.hypot(p.x - x, p.y - y) > balance.doors.reachTiles * TILE_PX) return refusal('TOO_FAR');
  return null;
}

type End = S2CPayloads['minigameEnd'];
type Given = { scrip: number; items: Array<{ item: string; qty: number }> };

function send(room: PartyRoom, seat: string, open: OpenStation, end: Omit<End, 'taskId' | 'kind'>): void {
  clientOf(room, seat)?.send(S2C.minigameEnd, { taskId: open.propId, kind: open.puzzle.kind, ...end });
}

/** One draw from a loot table of the logic table at `tier`, into the pockets; what does not fit is left behind. */
export function rollLoot(room: PartyRoom, player: PlayerState, tableId: string, given: Given): void {
  const table = interactions.lootTables[tableId];
  if (!table) return;
  const rng = room.seeds.get('loot');
  const tier = balance.minigames.stations.lootTier;
  const entries = table.entries.filter((e) => (e.tier ?? 1) <= tier);
  const total = entries.reduce((a, e) => a + e.w, 0);
  const rolls = table.rolls[0] + Math.floor(rng() * (table.rolls[1] - table.rolls[0] + 1));
  for (let i = 0; i < rolls; i++) {
    let u = rng() * total;
    const hit = entries.find((e) => (u -= e.w) < 0) ?? entries[entries.length - 1];
    if (!hit || hit.item === null) continue;
    const [lo, hi] = hit.qty ?? [1, 1];
    give(player, hit.item, lo + Math.floor(rng() * (hi - lo + 1)), given);
  }
}

/** The loot table a container prop draws from: its stem's, else its scene's (`interactions.json` `containers`). */
export function containerTable(sceneId: SceneId, propId: string): string | undefined {
  const { stems, themes } = interactions.containers;
  const stem = propStem(propId);
  const named = (lists: Record<string, string>, name: string) =>
    Object.entries(lists).find(([, names]) => names.split(' ').includes(name))?.[0];
  return named(stems, stem) ?? named(themes, sceneId);
}

function give(player: PlayerState, item: string, qty: number, given: Given): void {
  if (qty <= 0 || !canAdd(player, item, qty)) return;
  addStack(player, item, qty);
  given.items.push({ item, qty });
}

/** Gives a row's reward to the seat. Nothing here reads the seat's card. */
function applyReward(
  room: PartyRoom,
  seat: string,
  player: PlayerState,
  reward: StationReward | undefined,
  given: Given,
): void {
  if (!reward) return;
  if (reward.scrip) given.scrip += movePurse(room, TOWN, seat, reward.scrip, 'wage');
  if (reward.drops) {
    const rng = room.seeds.get('loot');
    for (const d of reward.drops) {
      if (d.chance !== undefined && rng() >= d.chance) continue;
      give(player, d.item, d.qty[0] + Math.floor(rng() * (d.qty[1] - d.qty[0] + 1)), given);
    }
  }
  if (reward.loot) rollLoot(room, player, reward.loot, given);
  if (reward.faith && player.priv)
    player.priv.faith = Math.min(economy.faith.max, player.priv.faith + reward.faith);
  const s = balance.minigames.stations;
  if (reward.effect === 'restoreTools') restoreTools(room, seat, player, 0);
  if (reward.effect === 'temperTools') restoreTools(room, seat, player, s.temperBonusUses);
  if (reward.effect === 'haggleDown' || reward.effect === 'haggleUp')
    tallyOf(room, seat).haggle = {
      round: room.state.round,
      mult: reward.effect === 'haggleDown' ? s.haggleWinMult : s.haggleLoseMult,
    };
}

/**
 * The well's band, on the seat (A200, stations.md 4). Luck is 8A's silent charm; the coin back is the payout; the
 * rare band draws one find from the role-neutral list plus the one entry of the seat's own card, into the private
 * inventory; loitering adds suspicion with every NPC seat that sees the figure at the well, and a line only the seat
 * reads. Nothing public tells one band from another.
 */
function wellBand(
  room: PartyRoom,
  seat: string,
  player: PlayerState,
  p: PlayerSim,
  s: WellSolution,
  given: Given,
) {
  const b = balance.minigames.well;
  if (s.band === 'luck') grantCharm(room, seat);
  if (s.band === 'rareItem') {
    const own = b.cardFinds[player.priv?.role.roleId ?? ''];
    const finds = own !== undefined && items.items[own] ? [...b.finds, own] : b.finds;
    give(player, finds[Math.min(finds.length - 1, Math.floor(s.findDraw * finds.length))]!, 1, given);
  }
  if (s.band === 'loitering') {
    const mem = npcMemory(room);
    for (const id of mem.ids) {
      const npc = simOf(room).players.get(id);
      if (!npc || id === seat || npc.dead || !npc.placed || npc.sceneIdx !== p.sceneIdx) continue;
      if (!canSee(room, npc, p)) continue;
      const brain = mem.brain(id);
      brain.suspicion.set(seat, (brain.suspicion.get(seat) ?? 0) + b.loiterSuspicion);
    }
  }
  return `well.${s.band}`;
}

/** The answer to a served board (a wager or the well): the record so far, read by the kind's `outcome`. */
function servedResult(
  room: PartyRoom,
  seat: string,
  player: PlayerState,
  p: PlayerSim,
  open: OpenStation,
  answer: unknown,
): void {
  const kind = open.puzzle.kind;
  const raw = typeof answer === 'object' && answer !== null ? (answer as { moves?: unknown }).moves : null;
  const moves =
    Array.isArray(raw) && raw.length <= 64 && raw.every((m) => Number.isInteger(m) && m >= 0)
      ? (raw as number[])
      : null;
  // A record only ever grows: what the server has read cannot be taken back and played again.
  const extends_ =
    moves !== null && moves.length > open.moves.length && open.moves.every((m, i) => moves[i] === m);
  const step = extends_ && isStationKind(kind) ? stationOutcome(kind, open.puzzle.solution, moves) : null;
  if (!moves || !step) return reject(room, seat, 'BAD_REQUEST');
  if (open.staked === 0) {
    const stake =
      kind === 'well'
        ? (open.puzzle.solution as WellSolution).price
        : (balance.minigames[kind as 'dice' | 'cards'].stakes[moves[0]!] ?? 0);
    if (stake <= 0) return reject(room, seat, 'BAD_REQUEST');
    if (balanceOf(room, seat) < stake) return reject(room, seat, 'NEED_SCRIP');
    open.staked = movePurse(room, seat, TOWN, stake, 'wager');
    countPlay(room, seat, open.gameId);
  }
  open.moves = moves;
  if (!step.done) return send(room, seat, open, { done: false, won: false, reveal: step.reveal });
  memOf(room).opens.delete(seat);
  const cap = kind === 'well' ? 1 : balance.minigames[kind as 'dice' | 'cards'].maxPayoutMult;
  const mult = Math.max(0, Math.min(step.payoutMult, cap));
  const given: Given = {
    scrip: movePurse(room, TOWN, seat, Math.floor(open.staked * mult), 'wager'),
    items: [],
  };
  let line: string | undefined;
  let won = given.scrip > 0;
  if (kind === 'well') {
    const s = open.puzzle.solution as WellSolution;
    line = wellBand(room, seat, player, p, s, given);
    won = s.band === 'luck' || s.band === 'coinBack' || s.band === 'rareItem';
    return send(room, seat, open, {
      done: true,
      won,
      reveal: { band: s.band } satisfies WellReveal,
      ...out(given),
      line,
    });
  }
  send(room, seat, open, { done: true, won, reveal: step.reveal, ...out(given) });
}

const out = (given: Given): Pick<End, 'scrip' | 'items'> => ({
  ...(given.scrip > 0 && { scrip: given.scrip }),
  ...(given.items.length > 0 && { items: given.items }),
});

/** Closes a board the seat lost: nothing is paid, the row's `miss` lands. */
function lose(room: PartyRoom, seat: string, open: OpenStation, game: StationGame, line: string): void {
  memOf(room).opens.delete(seat);
  const player = room.state.players.get(seat);
  const given: Given = { scrip: 0, items: [] };
  if (player) applyReward(room, seat, player, game.miss, given);
  send(room, seat, open, { done: true, won: false, line });
}

/**
 * `minigame.result {taskId, answer}` for a station board (called first by `handleMinigameResult`). Returns false when
 * the seat has no station board open under that id, so a task's, a lock's or a jail game's answer goes on its way.
 */
export function handleStationResult(
  room: PartyRoom,
  sessionId: string,
  payload: Record<string, unknown>,
): boolean {
  const open = memOf(room).opens.get(sessionId);
  if (!open || payload.taskId !== open.propId) return false;
  const player = room.state.players.get(sessionId);
  const p = simOf(room).players.get(sessionId);
  const game = minigames.stations[open.gameId];
  if (!player || !p || !game) return true;
  const problem = stationProblem(room, p, open);
  if (problem) {
    // Walking away from a round is losing it: a one-round board cannot be looked at and dodged from out of reach.
    if (game.oneRound) lose(room, sessionId, open, game, 'station.lost');
    else memOf(room).opens.delete(sessionId);
    reject(room, sessionId, problem);
    return true;
  }
  const { answer } = payload;
  const elapsed = room.state.tick - open.startTick;
  const boardS = boardSOf(game);
  if (boardS !== undefined && elapsed > Math.round(boardS * TICK_RATE)) {
    lose(room, sessionId, open, game, 'station.late');
    return true;
  }
  if (isServedKind(open.puzzle.kind)) {
    servedResult(room, sessionId, player, p, open, answer);
    return true;
  }
  const assisted =
    typeof answer === 'object' &&
    answer !== null &&
    (answer as { assist?: unknown }).assist === true &&
    game.assistS > 0 &&
    elapsed >= Math.round(game.assistS * TICK_RATE);
  const right = !assisted && !tooFast(room, open, answer) && checkMinigame(open.puzzle, answer);
  if (!right && !assisted) {
    if (game.oneRound || spentByWrong(open)) lose(room, sessionId, open, game, 'station.lost');
    else reject(room, sessionId, 'BAD_REQUEST');
    return true;
  }
  memOf(room).opens.delete(sessionId);
  const it = interactions.interactions[open.interactionId];
  const mode = it?.modes.find((m) => m.minigame === open.gameId);
  // The inputs are taken when the work is done; a seat that dropped them while the board was open gets nothing.
  if (mode?.consumes?.some((c) => !take(player, c.item, c.qty))) {
    send(room, sessionId, open, { done: true, won: false, line: 'station.lost' });
    return true;
  }
  const given: Given = { scrip: 0, items: [] };
  if (right && open.staked > 0 && game.payoutMult !== undefined)
    given.scrip += movePurse(room, TOWN, sessionId, Math.floor(open.staked * game.payoutMult), 'wager');
  applyReward(room, sessionId, player, right ? game.reward : game.base, given);
  if (it?.after) {
    const state = new PropState();
    state.id = open.propId;
    state.state = it.after.state;
    state.untilTick =
      it.after.respawnS === null ? 0 : room.state.tick + Math.round(it.after.respawnS * TICK_RATE);
    room.state.scenes.get(open.sceneId)?.propStates.set(open.propId, state);
  }
  send(room, sessionId, open, {
    done: true,
    won: right,
    ...out(given),
    line: right ? 'station.clean' : 'station.base',
  });
  return true;
}

/**
 * Step stage (from `runInteract`): a board still open after its `boardS` is lost, as a slow answer is, so a round
 * cannot be opened, looked at and dropped for free. A board with no limit closes when its seat leaves play.
 */
export function runStations(room: PartyRoom): void {
  const { opens } = memOf(room);
  if (opens.size === 0) return;
  for (const [seat, open] of [...opens]) {
    const game = minigames.stations[open.gameId];
    const p = simOf(room).players.get(seat);
    if (!game || !p || p.dead || !room.state.players.has(seat)) {
      opens.delete(seat);
      continue;
    }
    const boardS = boardSOf(game);
    // One second of grace past the limit, so an answer sent at the last moment is judged before the sweep.
    if (boardS !== undefined && room.state.tick - open.startTick > Math.round((boardS + 1) * TICK_RATE))
      lose(room, seat, open, game, 'station.late');
  }
}
