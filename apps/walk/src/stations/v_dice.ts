// Tavern dice at the table (DECISIONS A623; the rule is GDD 3.35 `dice`, `@wdi/shared` `rules/minigames/dice.ts`).
// Seated, looking down at the board. Before the first throw left and right pick the stake and A throws. Then left and
// right move along the dice, up keeps the die under the mark and down lets it go (X turns it either way), A throws the
// dice not kept (all kept is a stand) and Y stands. The dice are the rule's: every record goes through `ctx.outcome`
// (`stationOutcome`) and the view shows only what it reveals, as the 2.5D widget shows only the server's word; the
// faces that flicker while a die tumbles are a clock's, for the eye only.
import {
  BoxGeometry,
  CylinderGeometry,
  Mesh,
  PlaneGeometry,
  RingGeometry,
  type MeshBasicMaterial,
} from 'three';
import type { DicePublic, DiceReveal, ServedStep } from '@wdi/shared/rules';
import type { StationView, ViewCtx } from './registry';
import { PAL, RAMP, hideWorldProp, platePlane, surface } from './look';
import { place } from './models';
import { drawn, flat, freeGroup } from './tavern_kit';

export const stand = 0.62;
/** The table top's height and a die's edge, in metres. */
const TOP = 0.78;
const SIZE = 0.05;
const GAP = 0.085;
const TUMBLE_S = 0.45;
/** How long each of the house's throws lies before the next is shown. */
const HOUSE_BEAT_S = 0.7;

const HAND: Record<string, string> = { set: 'a set', run: 'a run', pair: 'a pair', pips: 'pips' };
const RESULT: Record<string, string> = {
  big: 'a set pays: won',
  win: 'won',
  push: 'a tie: the stake comes back',
  loss: 'the house takes it',
};

/** The record so far and what the rule last revealed of it. */
export class DiceTable {
  moves: number[] = [];
  step: ServedStep | null = null;
  stake = 0;
  held = 0;
  cursor = 0;

  constructor(
    readonly pub: DicePublic,
    private readonly read: (moves: readonly number[]) => ServedStep | null,
  ) {}

  get full(): number {
    return (1 << this.pub.dice) - 1;
  }

  get reveal(): DiceReveal | null {
    return (this.step?.reveal as DiceReveal | undefined) ?? null;
  }

  get phase(): 'stake' | 'play' | 'done' {
    return this.step?.done ? 'done' : this.step ? 'play' : 'stake';
  }

  /** Sends a longer record to the rule; false when it refuses it. */
  private send(moves: number[]): boolean {
    const s = this.read(moves);
    if (!s) return false;
    this.moves = moves;
    this.step = s;
    return true;
  }

  /** A: the first throw, or the dice not kept thrown again (every die kept is a stand). */
  throw(): boolean {
    if (this.phase === 'stake') return this.send([this.stake]);
    return this.phase === 'play' && this.send([...this.moves, this.held]);
  }

  standNow(): boolean {
    return this.phase === 'play' && this.send([...this.moves, this.full]);
  }

  move(by: number): void {
    if (this.phase === 'stake')
      this.stake = Math.max(0, Math.min(this.pub.stakes.length - 1, this.stake + by));
    else this.cursor = (this.cursor + by + this.pub.dice) % this.pub.dice;
  }

  keep(on: boolean | null): void {
    if (this.phase !== 'play') return;
    const bit = 1 << this.cursor;
    const want = on ?? (this.held & bit) === 0;
    this.held = want ? this.held | bit : this.held & ~bit;
  }
}

/** One face of a die, 1 to 6, as dark pips on ivory. */
const PIPS: Record<number, [number, number][]> = {
  1: [[1, 1]],
  2: [
    [0, 0],
    [2, 2],
  ],
  3: [
    [0, 0],
    [1, 1],
    [2, 2],
  ],
  4: [
    [0, 0],
    [2, 0],
    [0, 2],
    [2, 2],
  ],
  5: [
    [0, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [2, 2],
  ],
  6: [
    [0, 0],
    [2, 0],
    [0, 1],
    [2, 1],
    [0, 2],
    [2, 2],
  ],
};
function faceMat(v: number): MeshBasicMaterial {
  return drawn(64, 64, (g) => {
    g.fillStyle = RAMP.bone[3]!;
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = v === 1 ? PAL.blood : PAL.ink;
    for (const [x, y] of PIPS[v] ?? []) {
      g.beginPath();
      g.arc(14 + x * 18, 14 + y * 18, v === 1 ? 9 : 6, 0, Math.PI * 2);
      g.fill();
    }
  });
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as DicePublic;
  const table = new DiceTable(pub, ctx.outcome ?? (() => null));
  const g = ctx.group;
  const faces = [1, 2, 3, 4, 5, 6].map(faceMat);
  const side = flat(RAMP.bone[2]!);
  const edge = flat(RAMP.bone[1]!);

  // The tavern's own table top (its plate, look.ts), its goblets off to the right, and a baize tray for the dice.
  const unhide = hideWorldProp(g, ['tavern_table']);
  const top = platePlane('dice', 'top', 1.134, 0.706);
  top.position.set(0.3, TOP, -0.08);
  const felt = new Mesh(new PlaneGeometry(0.5, 0.62), surface('felt', 5));
  felt.rotation.x = -Math.PI / 2;
  felt.position.set(0, TOP + 0.001, -0.08);
  g.add(top, felt);
  // The 3D cup and a coin stack beside the tray, once loaded (models.ts); the dice keep their faces to be read.
  void place(g, 'dice_cup', [-0.36, TOP, -0.22], 0.12);
  void place(g, 'coin_stack', [-0.36, TOP, 0.06], 0.035);

  const die = (x: number, z: number) => {
    const m = new Mesh(new BoxGeometry(SIZE, SIZE, SIZE), [edge, edge, faces[0]!, side, side, side]);
    m.position.set(x, TOP + SIZE / 2, z);
    g.add(m);
    return m;
  };
  const mine = Array.from({ length: pub.dice }, (_, i) => die((i - (pub.dice - 1) / 2) * GAP, 0.1));
  const theirs = Array.from({ length: pub.dice }, (_, i) => die((i - (pub.dice - 1) / 2) * GAP, -0.28));
  for (const d of theirs) d.visible = false;
  const show = (d: Mesh, v: number) => ((d.material as MeshBasicMaterial[])[2] = faces[v - 1]!);

  // The mark under the die in hand, and a teal square under each die kept.
  const mark = new Mesh(new RingGeometry(0.036, 0.042, 32), flat(PAL.mustard));
  mark.rotation.x = -Math.PI / 2;
  const kept = mine.map((d) => {
    const k = new Mesh(new PlaneGeometry(SIZE * 1.4, SIZE * 1.4), flat(PAL.teal));
    k.rotation.x = -Math.PI / 2;
    k.position.set(d.position.x, TOP + 0.002, d.position.z);
    g.add(k);
    return k;
  });
  // The stakes: a stack of coins for each, the one laid lit.
  const stacks = pub.stakes.map((n, i) => {
    const s = new Mesh(
      new CylinderGeometry(0.018, 0.018, 0.004 * Math.min(8, n + 1), 16),
      flat(RAMP.brass[1]!),
    );
    s.position.set(0.17, TOP + 0.002 * Math.min(8, n + 1), 0.2 - i * 0.05);
    g.add(s);
    return s;
  });
  g.add(mark);

  let clock = 0;
  let tumble: { dice: number[]; t: number } | null = null;
  let houseAt = -1;

  /** After a throw: the dice not kept tumble (all of them on the first), and a finished game hands over to the house. */
  const thrown = () => {
    const hold = table.moves.length > 1 ? table.moves[table.moves.length - 1]! : 0;
    const moving = mine.map((_, i) => i).filter((i) => (hold & (1 << i)) === 0);
    tumble = { dice: moving, t: ctx.still ? TUMBLE_S : 0 };
    if (table.phase === 'done') houseAt = ctx.still ? 1e9 : 0;
  };

  const houseThrows = () => table.reveal?.house ?? [];
  const houseShown = () => Math.min(houseThrows().length, Math.floor(houseAt / HOUSE_BEAT_S) + 1);

  return {
    pose: () => ({ eye: [0, 1.14, 0.5], look: [0, TOP, -0.08], fov: 46 }),
    input(action, down) {
      if (!down) return;
      if (action === 'left' || action === 'right') table.move(action === 'left' ? -1 : 1);
      else if (action === 'up') table.keep(true);
      else if (action === 'down') table.keep(false);
      else if (action === 'x') table.keep(null);
      else if (action === 'a' && !tumble && table.throw()) thrown();
      else if (action === 'y' && !tumble && table.standNow()) {
        tumble = { dice: [], t: TUMBLE_S };
        houseAt = ctx.still ? 1e9 : 0;
      }
    },
    update(dt) {
      clock += dt;
      const r = table.reveal;
      if (tumble) {
        tumble.t += dt;
        if (tumble.t >= TUMBLE_S) tumble = null;
      } else if (houseAt >= 0) houseAt += dt;
      mine.forEach((d, i) => {
        const rolling = tumble?.dice.includes(i) ?? false;
        const held = table.phase === 'play' && (table.held & (1 << i)) !== 0;
        show(d, rolling ? 1 + (Math.floor(clock * 20 + i * 3) % 6) : (r?.mine[i] ?? 1 + ((i * 2) % 6)));
        d.visible = r !== null || table.phase === 'stake';
        d.position.y =
          TOP + SIZE / 2 + (rolling ? 0.03 * Math.abs(Math.sin(clock * 18 + i)) : held ? 0.012 : 0);
        d.rotation.set(rolling ? clock * 9 + i : 0, rolling ? clock * 7 : 0, 0);
        kept[i]!.visible = held;
      });
      const h = houseThrows();
      const n = houseShown();
      theirs.forEach((d, i) => {
        d.visible = n > 0;
        if (n > 0) show(d, h[n - 1]![i]!);
      });
      const at = mine[table.cursor]!;
      mark.visible = table.phase === 'play';
      mark.position.set(at.position.x, TOP + 0.003, at.position.z);
      stacks.forEach((s, i) => {
        (s.material as MeshBasicMaterial).color.set(i === table.stake ? PAL.mustard : RAMP.brass[0]!);
      });
    },
    record: () => ({ moves: [...table.moves] }),
    over: () => table.phase === 'done' && !tumble && houseShown() >= houseThrows().length,
    hud() {
      const r = table.reveal;
      const stake = pub.stakes[table.stake] ?? 0;
      const ended = table.phase === 'done' && houseShown() >= houseThrows().length;
      const goal = ended
        ? `Your ${HAND[r!.hand]} against the house's ${HAND[r!.houseHand ?? 'pips']}: ${RESULT[r!.result ?? 'loss']}.`
        : `Beat the house's dice · stake ${stake} Scrip (practice)`;
      const line =
        table.phase === 'stake'
          ? 'Left or right: the stake. A throws.'
          : table.phase === 'done'
            ? 'The house throws...'
            : `${HAND[r!.hand]}, ${r!.left} throw${r!.left === 1 ? '' : 's'} left · stand now and the house throws ${r!.throws + pub.houseExtra} · arrows mark and keep · A throws the rest · Y stands`;
      return {
        goal,
        line,
        data: {
          phase: table.phase,
          stake: table.stake,
          mine: r ? r.mine.join(' ') : '',
          hand: r?.hand ?? '',
          left: r?.left ?? 0,
          held: table.held,
          cursor: table.cursor,
          result: r?.result ?? '',
          house: houseThrows()
            .slice(0, houseShown())
            .map((t) => t.join(''))
            .join(' '),
          tumbling: tumble !== null,
        },
      };
    },
    destroy() {
      unhide();
      freeGroup(g);
      for (const f of faces) {
        f.map?.dispose();
        f.dispose();
      }
    },
  };
}
