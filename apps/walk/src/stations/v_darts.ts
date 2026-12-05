// Darts at the oche (DECISIONS A623; the rule is GDD 3.35 `darts`, `@wdi/shared` `rules/minigames/darts.ts`). The
// player stands at the oche facing the board. Arrows move the aim (X held: finely); A held steadies the hand, which
// shrinks the shake and spends breath; letting A go throws. Every move goes through the rule's own `dartsMove` at the
// board's tick and is written to the record only if the rule took it, as the 2.5D widget does.
import {
  CanvasTexture,
  CircleGeometry,
  ConeGeometry,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  type Group,
  type Material,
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

/** The board's face, drawn once: the rings and their values (a plain disc where there is no canvas, as in tests). */
function face(pub: DartsPublic): MeshBasicMaterial {
  if (typeof document === 'undefined') return new MeshBasicMaterial({ color: 0xd9cfb8 });
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const zones: [number, string, number, string][] = [
    [1, '#cfc6b0', pub.boardScore, '#1b1a1f'],
    [pub.midFrac, '#ece3cc', pub.midScore, '#1b1a1f'],
    [pub.ringFrac, '#d9a63a', pub.ringScore, '#1b1a1f'],
    [pub.bullFrac, '#a3242d', pub.bullScore, '#f4ecd8'],
  ];
  g.fillStyle = '#1b1a1f';
  g.fillRect(0, 0, 512, 512);
  g.font = 'bold 30px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [f, colour] of zones) {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(256, 256, f * 250, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#1b1a1f';
    g.lineWidth = 3;
    g.stroke();
  }
  zones.forEach(([f, , score, ink], i) => {
    const inner = zones[i + 1]?.[0] ?? 0;
    g.fillStyle = ink;
    g.fillText(String(score), 256, i === 3 ? 256 : 256 - ((f + inner) / 2) * 250);
  });
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return new MeshBasicMaterial({ map: tex });
}

function dartMesh(): Mesh {
  const m = new Mesh(new ConeGeometry(0.008, 0.12, 6), new MeshBasicMaterial({ color: 0x2f6f6a }));
  m.rotation.x = Math.PI / 2; // the point toward -Z, into the board
  return m;
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as DartsPublic;
  const hand = new DartsHand(pub);
  const held = new Set<Action>();
  const g: Group = ctx.group;
  const at = (x: number, y: number, z = 0.004) => [x * R, BULL_Y - y * R, z] as const;

  const board = new Mesh(new CircleGeometry(R * 1.05, 64), face(pub));
  board.position.set(0, BULL_Y, 0);
  const shake = new Mesh(new RingGeometry(0.92, 1, 48), new MeshBasicMaterial({ color: 0xf0c75e }));
  const cross = new Mesh(new CircleGeometry(0.006, 12), new MeshBasicMaterial({ color: 0xffe9a8 }));
  const flying = dartMesh();
  flying.visible = false;
  g.add(board, shake, cross, flying);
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
        sure >= pub.bullScore ? 0x4fb3a6 : sure >= pub.ringScore ? 0xf0c75e : 0x8c9bb5,
      );
      const c = dartsLanding(pub, s, hand.aim.x, hand.aim.y);
      cross.position.set(...at(c.x, c.y, 0.006));
      (cross.material as MeshBasicMaterial).color.set(hand.ready ? 0xffe9a8 : 0x777777);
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
      g.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as Material & { map?: { dispose(): void } | null };
        mat.map?.dispose();
        mat.dispose();
      });
    },
  };
}
