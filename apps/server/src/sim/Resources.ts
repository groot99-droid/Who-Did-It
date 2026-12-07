import { balance, items, resources, scenes } from '@wdi/content';
import type { Resource, SceneId } from '@wdi/content';
import { Node, Phase, TICK_RATE, TILE_PX, type PlayerState, type Rng } from '@wdi/shared';
import type { PartyRoom } from '../rooms/PartyRoom';
import { mapScenesOf } from './MapSites';
import { addStack, canAdd, count } from './Inventory';
import { isVerbPhase, profileOpen, reject, sceneKey, tileCentre } from './World';
import { type PlayerSim, simOf } from './RoomSim';
import type { MatchSeeds } from './seeds';
import { coinsProblem, isCoins, tickCoins } from './economy/coins';
import { refusal, type Refusal } from './refusal';
import { boardOpen, dealsBoard, openGatherBoard, type Paid } from './interact/boards';
import { rowOfResource } from './interact/gatherRows';

/**
 * Resource nodes and gathering (round 6, M5b, GDD 3.14; docs/round6/m5b-data.md 2.1): the node pool per match from
 * `seeds.get('nodes')`, the respawn timers and the `gather` hold. Room memory, never on the wire beyond
 * `SceneState.nodes`; nothing secret shares this stream, which only picks which spots of a forest bear.
 */

/** A wire `Node` instance; `Node` alone is the DOM type wherever the DOM lib is on (tools/auto). */
type NodeState = InstanceType<typeof Node>;

interface Spot {
  sceneId: SceneId;
  id: string;
  node: NodeState;
}

interface NodeMemory {
  /** The match this pool was drawn for; a new `MatchSeeds` (every Start) draws a new pool. */
  seeds: MatchSeeds;
  spots: Map<string, Spot>;
}

const MEMORY = new WeakMap<PartyRoom, NodeMemory>();

/** Fisher-Yates over a copy, so the pool's content order stays the input of the draw. */
function shuffled<T>(list: readonly T[], rng: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** How many of a pool's `n` spots are active: `poolActiveFrac` of them, rounded up so a pool is never empty. */
export const activeInPool = (n: number): number =>
  Math.min(n, Math.max(1, Math.ceil(n * balance.resources.poolActiveFrac)));

interface Candidate {
  sceneId: SceneId;
  id: string;
  resource: string;
  x: number;
  y: number;
}

/** Draws the match's nodes: pooled spots activate in part, unpooled ones always; the rest never appear. */
function drawPool(room: PartyRoom): NodeMemory {
  const mem: NodeMemory = { seeds: room.seeds, spots: new Map() };
  const rng = room.seeds.get('nodes');
  const profile = simOf(room).profile;
  const pools = new Map<string, Candidate[]>();
  const chosen: Candidate[] = [];
  for (const sceneId of mapScenesOf(room)) {
    const scene = scenes[sceneId];
    if (!profileOpen(scene.profile, profile)) continue;
    for (const spot of scene.nodes ?? []) {
      const c: Candidate = { sceneId, id: spot.id, resource: spot.resource, x: spot.x, y: spot.y };
      if (spot.pool === undefined) chosen.push(c);
      else pools.set(spot.pool, [...(pools.get(spot.pool) ?? []), c]);
    }
  }
  // Pools draw in id order so the stream is consumed the same way whatever order the scenes list them in.
  for (const pool of [...pools.keys()].sort()) {
    const list = pools.get(pool) ?? [];
    chosen.push(...shuffled(list, rng).slice(0, activeInPool(list.length)));
  }
  for (const c of chosen) {
    const node = new Node();
    node.id = c.id;
    node.resource = c.resource;
    node.x = Math.round(tileCentre(c.x, TILE_PX));
    node.y = Math.round(tileCentre(c.y, TILE_PX));
    node.active = true;
    node.respawnTick = 0;
    room.state.scenes.get(c.sceneId)?.nodes.set(c.id, node);
    mem.spots.set(c.id, { sceneId: c.sceneId, id: c.id, node });
  }
  return mem;
}

/** Empties every scene's nodes; the lobby and a new draw start from nothing. */
function clearNodes(room: PartyRoom): void {
  room.state.scenes.forEach((scene) => scene.nodes.clear());
  MEMORY.delete(room);
}

/** Whether a main-mode match is on and placed: from grace to the final night. */
function matchOn(room: PartyRoom): boolean {
  const { phase } = room.state;
  return phase >= Phase.grace && phase <= Phase.finalNight && simOf(room).profileFixed;
}

/** The room's node memory, drawn on the first placed tick of a match; null in the lobby. */
function memoryOf(room: PartyRoom): NodeMemory | null {
  const mem = MEMORY.get(room);
  if (!matchOn(room)) {
    const { phase } = room.state;
    if (mem && (phase === Phase.lobby || phase === Phase.roleReveal)) clearNodes(room);
    return mem ?? null; // game over keeps the last nodes in view; the lobby has cleared them
  }
  if (mem && mem.seeds === room.seeds) return mem;
  clearNodes(room);
  const fresh = drawPool(room);
  MEMORY.set(room, fresh);
  return fresh;
}

/** Step stage after `runDecay` (locked call site in `sim/Step.ts`): draws the pool once, then ticks the respawns. */
export function runResources(room: PartyRoom): void {
  const mem = memoryOf(room);
  if (!mem) return;
  const tick = room.state.tick;
  for (const { node } of mem.spots.values()) {
    if (!node.active && tick >= node.respawnTick) {
      node.active = true;
      node.respawnTick = 0;
    }
  }
}

/** The highest tier of the resource's `fastTool` tag the seat holds, or 0 for none. */
function fastTier(player: PlayerState, resource: Resource): number {
  const fast = resource.fastTool;
  if (!fast) return 0;
  let tier = 0;
  for (const it of Object.values(items.items))
    if (count(player, it.id) > 0) tier = Math.max(tier, it.tool?.[fast.tag] ?? 0);
  return tier;
}

/** The gather hold in seconds: a held tool of the resource's `fastTool` tag shortens it, bare hands still gather. */
function gatherSeconds(player: PlayerState, resource: Resource): number {
  const fast = resource.fastTool;
  return fast !== undefined && fastTier(player, resource) >= 1 ? fast.gatherS : resource.gatherS;
}

/** Ticks a resource takes to respawn after a gather. */
export const respawnTicks = (resourceId: string): number =>
  Math.round((resources.resources[resourceId]?.respawnS ?? 0) * TICK_RATE);

function nodeFor(room: PartyRoom, p: PlayerSim, nodeId: string): NodeState | undefined {
  return room.state.scenes.get(sceneKey(p.sceneIdx))?.nodes.get(nodeId);
}

/** Why a gather hold cannot run this tick, or null (also the check that starts it). */
function gatherProblem(room: PartyRoom, player: PlayerState, p: PlayerSim, nodeId: string): Refusal | null {
  if (isCoins(room, p, nodeId)) return coinsProblem(room, p, nodeId); // round 8, 8C (locked): a pickup, economy/coins.ts
  if (!isVerbPhase(room.state.phase)) return refusal('PHASE_CLOSED');
  if (p.dead || !p.placed) return refusal('NOT_IN_PLAY');
  if (room.state.tick < p.busyUntilTick) return refusal('BUSY');
  const node = nodeFor(room, p, nodeId);
  const resource = node ? resources.resources[node.resource] : undefined;
  if (!node || !resource) return refusal('NOTHING_THERE');
  if (!node.active) return refusal('SPENT', { what: 'stock' });
  // A node is a herb patch, a tree or a vein as often as a pile, so the line names no target (A233).
  if (Math.hypot(p.x - node.x, p.y - node.y) > balance.doors.reachTiles * TILE_PX) return refusal('TOO_FAR');
  if (resource.tool !== undefined && count(player, resource.tool) === 0) {
    return refusal('NEED_TOOL', { need: resource.tool });
  }
  if (!canAdd(player, resource.id, resource.yield)) return refusal('PACK_FULL');
  return null;
}

/** `act.hold {action: 'gather', targetId}` (locked call site in `sim/Hold.ts`): starts the hold if it can run. */
export function handleGather(room: PartyRoom, sessionId: string, nodeId: string): void {
  const player = room.state.players.get(sessionId);
  const p = simOf(room).players.get(sessionId);
  if (!player || !p) return;
  const problem = gatherProblem(room, player, p, nodeId);
  if (problem) {
    reject(room, sessionId, problem);
    return;
  }
  // Pressing again on the same node keeps the original start; another target restarts.
  if (p.hold?.action === 'gather' && p.hold.targetId === nodeId) return;
  p.hold = { action: 'gather', targetId: nodeId, startTick: room.state.tick };
  // R13.3 (A629, GDD 3.36): a human seat plays the node's gathering board in place of the wait; coins stay a pickup.
  const row = nodeRow(room, player, p, nodeId);
  if (row && dealsBoard(room, sessionId))
    openGatherBoard(room, sessionId, 'gather', nodeId, row, () => settleNode(room, sessionId, p, nodeId));
}

/** The gathering board of a node hold, or null for a timed one (coins, a node of logs). */
function nodeRow(room: PartyRoom, player: PlayerState, p: PlayerSim, nodeId: string) {
  if (isCoins(room, p, nodeId)) return null;
  const resource = resources.resources[nodeFor(room, p, nodeId)?.resource ?? ''];
  if (!resource) return null;
  return rowOfResource(resource, gatherSeconds(player, resource), Math.max(1, fastTier(player, resource)));
}

/** A solved node board's work (R13.3): checked again as the hold would be, then the yield goes in. */
function settleNode(room: PartyRoom, sessionId: string, p: PlayerSim, nodeId: string): Paid {
  const player = room.state.players.get(sessionId);
  if (!player) return null;
  const problem = gatherProblem(room, player, p, nodeId);
  if (problem) {
    reject(room, sessionId, problem);
    return null;
  }
  return takeNode(room, player, p, nodeId);
}

/** The yield goes into the pockets and the node empties until its respawn. */
function takeNode(room: PartyRoom, player: PlayerState, p: PlayerSim, nodeId: string): Paid {
  const node = nodeFor(room, p, nodeId) as NodeState;
  const resource = resources.resources[node.resource] as Resource;
  addStack(player, resource.id, resource.yield); // `gatherProblem` just proved it fits
  node.active = false;
  node.respawnTick = room.state.tick + respawnTicks(resource.id);
  return [{ item: resource.id, qty: resource.yield }];
}

/**
 * One tick of a gather hold (called by `runHolds`): moving, a crossing, a phase change, a node another seat emptied or
 * a full inventory cancel it and yield nothing; at the end of the cast the yield goes in and the node empties. A human
 * seat's hold on a node with a board waits for the board instead (R13.3, `interact/boards.ts`).
 */
export function tickGather(room: PartyRoom, sessionId: string, p: PlayerSim): void {
  if (p.hold && isCoins(room, p, p.hold.targetId)) return tickCoins(room, sessionId, p); // round 8, 8C (locked)
  const hold = p.hold;
  const player = room.state.players.get(sessionId);
  if (!hold || !player) return;
  if (gatherProblem(room, player, p, hold.targetId) || p.vx !== 0 || p.vy !== 0) {
    p.hold = null;
    return;
  }
  if (boardOpen(room, sessionId, 'gather', hold.targetId)) return;
  if (dealsBoard(room, sessionId) && nodeRow(room, player, p, hold.targetId)) return void (p.hold = null);
  const node = nodeFor(room, p, hold.targetId) as NodeState;
  const resource = resources.resources[node.resource] as Resource;
  if (room.state.tick - hold.startTick < Math.round(gatherSeconds(player, resource) * TICK_RATE)) return;
  p.hold = null;
  takeNode(room, player, p, hold.targetId);
}
