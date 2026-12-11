// Tavern cards at the baize (DECISIONS A623; the rule is GDD 3.35 `cards`, `@wdi/shared` `rules/minigames/cards.ts`):
// twenty-one against the house. Seated, looking down at the baize. Before the deal left and right pick the stake and A
// deals. Then left and right choose "another card" or "stand", and A does it. The deck is the rule's: every record
// goes through `ctx.outcome` (`stationOutcome`) and the view shows only what it reveals: the seat's cards, the house's
// open card, and the house's whole hand once the hand is over, turned one card at a time.
import { CylinderGeometry, Mesh, PlaneGeometry, type MeshBasicMaterial } from 'three';
import type { CardsPublic, CardsReveal, ServedStep } from '@wdi/shared/rules';
import type { StationView, ViewCtx } from './registry';
import { PAL, RAMP, hideWorldProp, platePlane, surface } from './look';
import { place } from './models';
import { drawn, flat, freeGroup } from './tavern_kit';

export const stand = 0.62;
const TOP = 0.78;
const CW = 0.063;
const CH = 0.088;
/** How long each of the house's cards lies before the next is turned. */
const HOUSE_BEAT_S = 0.6;

const RESULT: Record<string, string> = {
  big: 'a natural: won',
  win: 'won',
  push: 'a tie: the stake comes back',
  loss: 'the house takes it',
};

/** The record so far and what the rule last revealed of it. */
export class CardsTable {
  moves: number[] = [];
  step: ServedStep | null = null;
  stake = 0;
  /** 1: another card; 0: stand. */
  choice: 0 | 1 = 1;

  constructor(
    readonly pub: CardsPublic,
    private readonly read: (moves: readonly number[]) => ServedStep | null,
  ) {}

  get reveal(): CardsReveal | null {
    return (this.step?.reveal as CardsReveal | undefined) ?? null;
  }

  get phase(): 'stake' | 'play' | 'done' {
    return this.step?.done ? 'done' : this.step ? 'play' : 'stake';
  }

  private send(moves: number[]): boolean {
    const s = this.read(moves);
    if (!s) return false;
    this.moves = moves;
    this.step = s;
    // A natural is never hit: the only choice left is to stand.
    if (this.reveal?.natural) this.choice = 0;
    return true;
  }

  move(by: number): void {
    if (this.phase === 'stake')
      this.stake = Math.max(0, Math.min(this.pub.stakes.length - 1, this.stake + by));
    else if (this.phase === 'play' && !this.reveal?.natural) this.choice = this.choice ? 0 : 1;
  }

  act(): boolean {
    if (this.phase === 'stake') return this.send([this.stake]);
    return this.phase === 'play' && this.send([...this.moves, this.choice]);
  }
}

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** A suit drawn as a path (no font is trusted with the suit signs), centred on (x, y), `r` across. */
function suit(g: CanvasRenderingContext2D, s: number, x: number, y: number, r: number): void {
  g.beginPath();
  if (s === 1) {
    // A diamond.
    g.moveTo(x, y - r);
    g.lineTo(x + r * 0.7, y);
    g.lineTo(x, y + r);
    g.lineTo(x - r * 0.7, y);
  } else if (s === 2 || s === 0) {
    // A heart (2); a spade (0) is the heart upside down with a stem.
    const k = s === 2 ? 1 : -1;
    g.arc(x - r * 0.45, y - k * r * 0.25, r * 0.48, 0, Math.PI * 2);
    g.arc(x + r * 0.45, y - k * r * 0.25, r * 0.48, 0, Math.PI * 2);
    g.moveTo(x - r * 0.92, y - k * r * 0.1);
    g.lineTo(x, y + k * r);
    g.lineTo(x + r * 0.92, y - k * r * 0.1);
    if (s === 0) g.rect(x - r * 0.1, y, r * 0.2, r);
  } else {
    // A club: three leaves and a stem.
    for (const [dx, dy] of [
      [0, -0.45],
      [-0.45, 0.15],
      [0.45, 0.15],
    ] as const) {
      g.moveTo(x + dx * r + r * 0.4, y + dy * r);
      g.arc(x + dx * r, y + dy * r, r * 0.4, 0, Math.PI * 2);
    }
    g.rect(x - r * 0.1, y, r * 0.2, r);
  }
  g.fill();
}

function faceOf(card: number): MeshBasicMaterial {
  const rank = RANKS[card % 13]!;
  const s = Math.floor(card / 13) % 4;
  const ink = s === 1 || s === 2 ? PAL.blood : PAL.ink;
  return drawn(128, 180, (g) => {
    g.fillStyle = RAMP.bone[3]!;
    g.beginPath();
    g.roundRect(2, 2, 124, 176, 12);
    g.fill();
    g.fillStyle = ink;
    g.font = 'bold 40px sans-serif';
    g.textBaseline = 'top';
    g.fillText(rank, 12, 10);
    suit(g, s, 30, 74, 14);
    suit(g, s, 76, 118, 34);
  });
}
const backOf = (): MeshBasicMaterial =>
  drawn(128, 180, (g) => {
    g.fillStyle = RAMP.bone[3]!;
    g.fillRect(0, 0, 128, 180);
    g.fillStyle = RAMP.blood[1]!;
    g.fillRect(10, 10, 108, 160);
    g.strokeStyle = RAMP.brass[2]!;
    g.lineWidth = 3;
    for (let i = -180; i < 180; i += 18) {
      g.beginPath();
      g.moveTo(10, 10 + i + 108);
      g.lineTo(118, 10 + i);
      g.stroke();
    }
  });

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as CardsPublic;
  const table = new CardsTable(pub, ctx.outcome ?? (() => null));
  const g = ctx.group;
  const faces = new Map<number, MeshBasicMaterial>();
  const face = (c: number) => faces.get(c) ?? faces.set(c, faceOf(c)).get(c)!;
  const back = backOf();

  // The back room's own card table (its plate, look.ts), its goblets off to the right, a baize oval laid on it.
  const unhide = hideWorldProp(g, ['card_table']);
  const wood = platePlane('cards', 'top', 1.134, 0.706);
  wood.position.set(0.3, TOP, -0.1);
  const baize = new Mesh(new CylinderGeometry(0.5, 0.5, 0.005, 40), surface('felt', 9));
  baize.scale.z = 0.68;
  baize.position.set(0, TOP + 0.0025, -0.1);
  g.add(wood, baize);
  const deck = new Mesh(new PlaneGeometry(CW, CH), back);
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(0.22, TOP + 0.008, -0.3);
  g.add(deck);
  void place(g, 'coin_stack', [-0.42, TOP, -0.3], 0.035); // 3D dressing, once loaded (models.ts)

  const laid: Mesh[] = [];
  /** Lays the cards of one hand in a row at `z`, faces from `cards` (null: face down). */
  const row = (cards: (number | null)[], z: number, from: number) =>
    cards.forEach((c, i) => {
      let m = laid[from + i];
      if (!m) {
        m = new Mesh(new PlaneGeometry(CW, CH), back);
        m.rotation.x = -Math.PI / 2;
        g.add(m);
        laid[from + i] = m;
      }
      m.visible = true;
      m.material = c === null ? back : face(c);
      m.position.set((i - (cards.length - 1) / 2) * (CW + 0.012), TOP + 0.006 + i * 0.0005, z);
      m.rotation.z = (i - (cards.length - 1) / 2) * -0.04;
    });
  const stacks = pub.stakes.map((n, i) => {
    const s = new Mesh(
      new CylinderGeometry(0.018, 0.018, 0.004 * Math.min(8, n + 1), 16),
      flat(RAMP.brass[1]!),
    );
    s.position.set(-0.24, TOP + 0.002 * Math.min(8, n + 1), 0.12 - i * 0.06);
    g.add(s);
    return s;
  });

  let houseAt = -1;
  const houseShown = () => {
    const r = table.reveal;
    if (!r) return 0;
    if (table.phase !== 'done') return 1;
    // The hidden card turns first, then each card the house draws.
    return Math.min(r.house.length, 1 + Math.floor(houseAt / HOUSE_BEAT_S));
  };

  return {
    pose: () => ({ eye: [0, 1.12, 0.5], look: [0, TOP, -0.1], fov: 44 }),
    input(action, down) {
      if (!down) return;
      if (action === 'left' || action === 'right') table.move(action === 'left' ? -1 : 1);
      else if (action === 'a' && table.act() && table.phase === 'done') houseAt = ctx.still ? 1e9 : 0;
    },
    update(dt) {
      if (houseAt >= 0) houseAt += dt;
      laid.forEach((m) => (m.visible = false));
      const r = table.reveal;
      if (r) {
        row(r.mine, 0.08, 0);
        const n = houseShown();
        const house: (number | null)[] = r.house.slice(0, n);
        if (table.phase !== 'done' || n < 2) house.push(null);
        row(house, -0.26, 10);
      }
      stacks.forEach((s, i) =>
        (s.material as MeshBasicMaterial).color.set(i === table.stake ? PAL.mustard : RAMP.brass[0]!),
      );
    },
    record: () => ({ moves: [...table.moves] }),
    over: () => table.phase === 'done' && houseShown() >= (table.reveal?.house.length ?? 0),
    hud() {
      const r = table.reveal;
      const stake = pub.stakes[table.stake] ?? 0;
      const ended = table.phase === 'done' && houseShown() >= (r?.house.length ?? 0);
      const bust = r?.bust === 'mine' ? 'over 21' : r?.bust === 'house' ? 'the house goes over' : '';
      const goal = ended
        ? `Your ${r!.total} against the house's ${r!.houseTotal}${bust ? `, ${bust}` : ''}: ${RESULT[r!.result ?? 'loss']}.`
        : `Come nearer ${pub.target} than the house without going over · stake ${stake} Scrip (practice)`;
      const what = table.choice ? 'another card' : 'stand';
      const line =
        table.phase === 'stake'
          ? 'Left or right: the stake. A deals.'
          : table.phase === 'done'
            ? 'The house turns its cards...'
            : `You hold ${r!.soft ? 'a soft ' : ''}${r!.total}${r!.natural ? ' (a natural)' : ''}, the house shows ${r!.houseTotal} · left or right: ${what} · A does it`;
      return {
        goal,
        line,
        data: {
          phase: table.phase,
          stake: table.stake,
          choice: table.choice,
          total: r?.total ?? 0,
          soft: r?.soft ?? false,
          natural: r?.natural ?? false,
          shows: r ? r.house[0]! : -1,
          houseTotal: r?.houseTotal ?? 0,
          cards: r ? r.mine.length : 0,
          houseCards: houseShown(),
          result: r?.result ?? '',
        },
      };
    },
    destroy() {
      unhide();
      freeGroup(g);
      for (const f of faces.values()) {
        f.map?.dispose();
        f.dispose();
      }
    },
  };
}
