// Darts at the oche (DECISIONS A623; the rule is GDD 3.35 `darts`, `@wdi/shared` `rules/minigames/darts.ts`). The
// player stands at the oche facing the board. Arrows move the aim (X held: finely); A held steadies the hand, which
// shrinks the shake and spends breath; letting A go throws. Every move goes through the rule's own `dartsMove` at the
// board's tick and is written to the record only if the rule took it, as the 2.5D widget does.
import {
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  type Group,
} from 'three';
import {
  DARTS_OP as OP,
  DARTS_STEP,
  MAX_LIST,
  dartsAdvance,
  dartsLanding,
  dartsMove,
  dartsReady,
  dartsScoreAt,
  dartsStart,
  type DartsPublic,
  type DartsState,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import { PAL, RAMP, disposeGroup, hideWorldProp, ink, platePlane, surface } from './look';
import { wear } from './models';
import type { StationView, ViewCtx } from './registry';

/** The board's radius and its bull's height, in metres; the oche's distance. */
const R = 0.23;
const BULL_Y = 1.73;
export const stand = 2.37;
/** Aim speed in board radii a second, and with X held. */
const SPEED = 0.7;
const FINE = 0.2;
const FLIGHT_S = 0.22;

/** The rule's state run live, and the record of what the hand did. */
export class DartsHand {
  elapsed = 0;
  readonly state: DartsState;
  aim = { x: 0, y: 0 };
  readonly log: number[][] = [];

  constructor(readonly pub: DartsPublic) {
    this.state = dartsStart(pub);
  }

  private now(): number {
    return Math.floor(this.elapsed / DARTS_STEP + 1e-9);
  }

  tick(dt: number): void {
    if (this.state.outcome !== 'play') return;
    this.elapsed += dt;
    dartsAdvance(this.pub, this.state, this.now());
  }

  nudge(dx: number, dy: number): void {
    const lim = this.pub.reach;
    this.aim = {
      x: Math.max(-lim, Math.min(lim, this.aim.x + dx)),
      y: Math.max(-lim, Math.min(lim, this.aim.y + dy)),
    };
  }

  private move(op: number, x = 0, y = 0): boolean {
    if (this.state.outcome !== 'play' || this.log.length >= MAX_LIST - this.pub.throws - 2) return false;
    const tick = Math.max(this.state.tick, this.now());
    const rx = Math.round(x * 1000) / 1000;
    const ry = Math.round(y * 1000) / 1000;
    if (!dartsMove(this.pub, this.state, tick, op, rx, ry)) return false;
    this.log.push(op === OP.throw ? [tick, op, rx, ry] : [tick, op]);
    return true;
  }

  steady(on: boolean): boolean {
    return this.move(on ? OP.steady : OP.release);
  }

  /** Lets Steady go and throws at the aim; false while the arm is not back. */
  throw(): boolean {
    if (this.state.held) this.steady(false);
    return this.move(OP.throw, this.aim.x, this.aim.y);
  }

  get ready(): boolean {
    return dartsReady(this.pub, this.state);
  }
}

/** The scoring part of the tavern's own board, as a share of its plate (public/stations/darts_front.webp). */
const PLATE_SCORE = 0.73;

/** The rule's zones over the board: a tint per zone, a wire at each edge and the zone's value on a brass tag, as the
 * 2.5D widget marks them (a plain disc where there is no canvas, as in tests). */
function zonesOver(pub: DartsPublic): MeshBasicMaterial {
  if (typeof document === 'undefined') return ink(PAL.bone, 0.2);
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const zones: [number, string, number][] = [
    [1, PAL.fog, pub.boardScore],
    [pub.midFrac, PAL.bone, pub.midScore],
    [pub.ringFrac, PAL.mustard, pub.ringScore],
    [pub.bullFrac, PAL.blood, pub.bullScore],
  ];
  for (const [f, colour] of zones) {
    g.globalAlpha = 0.16;
    g.fillStyle = colour;
    g.beginPath();
    g.arc(256, 256, f * 254, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 0.9;
    g.strokeStyle = RAMP.bone[3]!;
    g.lineWidth = 3;
    g.stroke();
  }
  g.globalAlpha = 1;
  g.font = 'bold 26px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  zones.forEach(([f, , score], i) => {
    const inner = zones[i + 1]?.[0] ?? 0;
    const y = i === 3 ? 256 : 256 - ((f + inner) / 2) * 254;
    const w = g.measureText(String(score)).width + 14;
    g.fillStyle = RAMP.brass[0]!;
    g.fillRect(256 - w / 2, y - 15, w, 30);
    g.strokeStyle = RAMP.brass[2]!;
    g.lineWidth = 2;
    g.strokeRect(256 - w / 2, y - 15, w, 30);
    g.fillStyle = RAMP.bone[3]!;
    g.fillText(String(score), 256, y + 1);
  });
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return new MeshBasicMaterial({ map: tex, toneMapped: false, transparent: true });
}

/** A brass barrel with teal flights, as the widget's darts. */
function dartMesh(): Mesh {
  const m = new Mesh(new CylinderGeometry(0.004, 0.0015, 0.12, 8), ink(RAMP.brass[1]!));
  m.rotation.x = -Math.PI / 2; // the point toward -Z, into the board
  for (const turn of [0, Math.PI / 2]) {
    const f = new Mesh(new PlaneGeometry(0.028, 0.03), ink(PAL.teal));
    f.material.side = DoubleSide;
    f.position.y = 0.05;
    f.rotation.y = turn;
    m.add(f);
  }
  void wear(m, 'dart', { turn: [Math.PI / 2, 0, 0] }); // the 3D dart, once loaded (models.ts)
  return m;
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as DartsPublic;
  const hand = new DartsHand(pub);
  const held = new Set<Action>();
  const g: Group = ctx.group;
  const at = (x: number, y: number, z = 0.004) => [x * R, BULL_Y - y * R, z] as const;

  // The tavern's board on a plank surround, the rule's zones over its scoring part (look.ts).
  const unhide = hideWorldProp(g, ['dartboard']);
  const surround = new Mesh(new PlaneGeometry(0.86, 0.86), surface('wood', 23));
  surround.position.set(0, BULL_Y, -0.02);
  const board = platePlane('darts', 'front', (2 * R) / PLATE_SCORE, (2 * R) / PLATE_SCORE);
  board.position.set(0, BULL_Y, 0);
  const zones = new Mesh(new CircleGeometry(R, 64), zonesOver(pub));
  zones.position.set(0, BULL_Y, 0.002);
  const shake = new Mesh(new RingGeometry(0.92, 1, 48), ink(PAL.mustard));
  const cross = new Mesh(new CircleGeometry(0.006, 12), ink(RAMP.lantern[4]!));
  const flying = dartMesh();
  flying.visible = false;
  g.add(surround, board, zones, shake, cross, flying);
  const stuck: Mesh[] = [];
  let flight: { from: readonly number[]; to: readonly number[]; t: number } | null = null;

  return {
    pose: () => ({ eye: [0, 1.6, stand], look: [0, BULL_Y, 0], fov: 18 }),
    input(action, down) {
      if (down) held.add(action);
      else held.delete(action);
      if (action !== 'a') return;
      if (down) hand.steady(true);
      else if (hand.throw()) {
        const d = hand.state.landed[hand.state.landed.length - 1]!;
        const to = at(d.x, d.y, 0.06);
        const dart = dartMesh();
        dart.position.set(...to);
        dart.visible = false;
        stuck.push(dart);
        g.add(dart);
        flight = { from: [0.12, 1.45, stand - 0.4], to, t: ctx.still ? FLIGHT_S : 0 };
      } else hand.steady(false);
    },
    update(dt) {
      const k = (held.has('x') ? FINE : SPEED) * dt;
      hand.nudge(
        ((held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0)) * k,
        ((held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0)) * k,
      );
      hand.tick(dt);
      const s = hand.state;
      const live = s.outcome === 'play';
      shake.visible = cross.visible = live;
      shake.position.set(...at(hand.aim.x, hand.aim.y));
      shake.scale.setScalar(Math.max(0.004, s.tremor * R));
      const sure = dartsScoreAt(pub, Math.hypot(hand.aim.x, hand.aim.y) + s.tremor, 0);
      (shake.material as MeshBasicMaterial).color.set(
        sure >= pub.bullScore ? PAL.teal : sure >= pub.ringScore ? PAL.mustard : PAL.fog,
      );
      const c = dartsLanding(pub, s, hand.aim.x, hand.aim.y);
      cross.position.set(...at(c.x, c.y, 0.006));
      (cross.material as MeshBasicMaterial).color.set(hand.ready ? RAMP.lantern[4]! : PAL.fog);
      if (flight) {
        flight.t += dt;
        const u = Math.min(1, flight.t / FLIGHT_S);
        flying.visible = u < 1;
        for (let i = 0; i < 3; i++)
          flying.position.setComponent(i, flight.from[i]! + (flight.to[i]! - flight.from[i]!) * u);
        if (u >= 1) {
          stuck[stuck.length - 1]!.visible = true;
          flight = null;
        }
      }
    },
    record: () => ({ log: hand.log.map((l) => [...l]) }),
    over: () => hand.state.outcome !== 'play' && flight === null,
    hud() {
      const s = hand.state;
      const left = pub.throws - s.landed.length;
      const last = s.landed[s.landed.length - 1];
      const line =
        s.outcome === 'won'
          ? `${s.total}: the score is made.`
          : s.outcome !== 'play'
            ? `${s.total} of ${pub.targetScore}: ${s.outcome === 'late' ? 'out of time' : 'out of darts'}.`
            : !hand.ready
              ? 'The arm comes back...'
              : s.held && s.winded
                ? 'Out of breath: let go.'
                : s.held
                  ? 'Steadying. Let go to throw.'
                  : 'Hold A to steady, let go to throw.';
      return {
        goal: `Score ${pub.targetScore} or more with ${pub.throws} darts · ${s.total} so far, ${left} left${last ? ` · last +${last.score}` : ''}`,
        line,
        keys: 'Arrows aim · A (Space) · X fine',
        data: {
          total: s.total,
          left,
          outcome: s.outcome,
          ready: hand.ready,
          held: s.held,
          winded: s.winded,
          tremor: Number(s.tremor.toFixed(4)),
          breath: Number(s.breath.toFixed(4)),
          aimX: Number(hand.aim.x.toFixed(3)),
          aimY: Number(hand.aim.y.toFixed(3)),
          bull: pub.bullFrac,
        },
      };
    },
    destroy() {
      unhide();
      disposeGroup(g);
    },
  };
}
