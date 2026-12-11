// The well's luck meter (DECISIONS A623; the rule is GDD 3.35 `well`, A200, `@wdi/shared` `rules/minigames/well.ts`).
// The player leans over the well's mouth with a coin in hand; the meter stands on the far rim, its five bands as wide
// as their chances. A drops the coin. The band is the rule's: the one move goes through `ctx.outcome`
// (`stationOutcome`), and the needle sweeps for the board's `spinS` and settles on the band it reveals; the sweep tells
// nothing. Reduced motion: no fall and no sweep; the needle stands on its band after a beat.
import {
  BackSide,
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  TorusGeometry,
  type MeshBasicMaterial,
} from 'three';
import type { WellBand, WellPublic, WellReveal } from '@wdi/shared/rules';
import type { StationView, ViewCtx } from './registry';
import { drawn, ease, flat, freeGroup } from './tavern_kit';

export const stand = 0.85;
const RIM = 0.78;
const FALL_S = 0.6;
const SETTLE_S = 0.9;
const STILL_S = 0.4;
/** The meter's width, in metres. */
const MW = 0.66;

export const BAND_WORDS: Record<WellBand, string> = {
  luck: 'Luck',
  coinBack: 'Coin back',
  rareItem: 'A find',
  nothing: 'Nothing',
  loitering: 'Loitering',
};
const BAND_INK: Record<WellBand, string> = {
  luck: '#4fb3a6',
  coinBack: '#d9a63a',
  rareItem: '#e8e2c8',
  nothing: '#8c9bb5',
  loitering: '#b0457a',
};

/** Each band's arc on the meter, 0 the left end and 1 the right, as wide as its chance. */
export function arcs(pub: WellPublic): { band: WellBand; from: number; to: number }[] {
  const total = pub.bands.reduce((a, b) => a + b.chance, 0) || 1;
  let edge = 0;
  return pub.bands.map((b) => {
    const from = edge;
    edge += b.chance / total;
    return { band: b.band, from, to: edge };
  });
}

function meterFace(pub: WellPublic): MeshBasicMaterial {
  return drawn(512, 280, (g) => {
    g.fillStyle = '#2a2622';
    g.beginPath();
    g.roundRect(0, 0, 512, 280, 18);
    g.fill();
    for (const a of arcs(pub)) {
      g.fillStyle = BAND_INK[a.band];
      g.beginPath();
      g.moveTo(256, 250);
      g.arc(256, 250, 220, Math.PI * (1 + a.from), Math.PI * (1 + a.to));
      g.closePath();
      g.fill();
      g.strokeStyle = '#2a2622';
      g.lineWidth = 4;
      g.stroke();
      // Each band's name along its radius, so a narrow band keeps its word inside it.
      const mid = Math.PI * (1 + (a.from + a.to) / 2);
      const flip = Math.cos(mid) < 0;
      g.save();
      g.translate(256 + Math.cos(mid) * 148, 250 + Math.sin(mid) * 148);
      g.rotate(flip ? mid + Math.PI : mid);
      g.fillStyle = '#1b1a1f';
      g.font = 'bold 24px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(BAND_WORDS[a.band], 0, 0);
      g.restore();
    }
    g.fillStyle = '#2a2622';
    g.beginPath();
    g.arc(256, 250, 70, Math.PI, 0);
    g.fill();
  });
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as WellPublic;
  const read = ctx.outcome ?? (() => null);
  const g = ctx.group;
  const bands = arcs(pub);
  const stone = flat(0x77736b);

  const wall = new Mesh(new CylinderGeometry(0.42, 0.45, RIM, 28, 1, true), stone);
  wall.position.y = RIM / 2;
  const inner = new Mesh(new CylinderGeometry(0.36, 0.36, RIM, 28, 1, true), flat(0x2b2925));
  inner.position.y = RIM / 2;
  (inner.material as MeshBasicMaterial).side = BackSide;
  const rim = new Mesh(new TorusGeometry(0.39, 0.045, 8, 32), flat(0x8f8a80));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = RIM;
  const water = new Mesh(new CircleGeometry(0.36, 32), flat(0x1c2c3a));
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.15;
  const ripple = new Mesh(new TorusGeometry(0.03, 0.004, 6, 24), flat(0x8fb3c8));
  ripple.rotation.x = Math.PI / 2;
  ripple.position.y = 0.152;
  ripple.visible = false;
  // The meter on the far rim, facing the player.
  const meter = new Mesh(new PlaneGeometry(MW, MW * 0.547), meterFace(pub));
  meter.position.set(0, RIM + 0.22, -0.34);
  meter.rotation.x = -0.25;
  // The needle turns on the meter's own face, about the centre of its arc.
  const needle = new Mesh(new BoxGeometry(0.008, MW * 0.4, 0.004), flat(0xfffaf0));
  needle.geometry.translate(0, MW * 0.2, 0);
  const hub = new Mesh(new CircleGeometry(0.018, 20), flat(0x1b1a1f));
  const pivot = new Group();
  pivot.position.set(0, -MW * 0.547 * 0.5 + MW * 0.547 * (30 / 280), 0.004);
  pivot.add(needle, hub);
  meter.add(pivot);
  const coin = new Mesh(new CylinderGeometry(0.014, 0.014, 0.003, 16), flat(0xd9a63a));
  coin.rotation.x = Math.PI / 2;
  g.add(wall, inner, rim, water, ripple, meter, coin);

  let band: WellBand | null = null;
  let t = -1;
  const spin = ctx.still ? STILL_S : pub.spinS;
  const rest = () => {
    const a = bands.find((b) => b.band === band);
    return a ? (a.from + a.to) / 2 : 0;
  };
  /** The needle on the meter, 0 to 1: still at the left end, then sweeping, then easing onto the band. */
  const needleAt = (): number => {
    if (t < 0) return 0;
    if (ctx.still) return t >= spin ? rest() : 0;
    const sweep = 0.5 - 0.5 * Math.cos(t * 4.2);
    const settleFrom = spin - SETTLE_S;
    if (t < settleFrom) return sweep;
    const from = 0.5 - 0.5 * Math.cos(settleFrom * 4.2);
    return from + (rest() - from) * ease((t - settleFrom) / SETTLE_S);
  };

  return {
    pose: () => ({ eye: [0, 1.4, stand - 0.25], look: [0, RIM + 0.08, -0.2], fov: 55 }),
    input(action, down) {
      if (!down || action !== 'a' || band) return;
      const step = read([0]);
      const r = step?.reveal as WellReveal | undefined;
      if (!step?.done || !r) return;
      band = r.band;
      t = 0;
    },
    update(dt) {
      if (t >= 0) t += dt;
      const f = needleAt();
      needle.rotation.z = Math.PI / 2 - Math.PI * f;
      const u = t < 0 ? 0 : ctx.still ? 1 : Math.min(1, t / FALL_S);
      coin.visible = u < 1;
      coin.position.set(0.12 * (1 - u), 1.2 - (1.2 - 0.16) * u * u, 0.32 - 0.32 * u);
      coin.rotation.z = u * 9;
      ripple.visible = u >= 1 && t < FALL_S + 1.2 && !ctx.still;
      ripple.scale.setScalar(1 + Math.min(1.2, t - FALL_S) * 4);
    },
    record: () => ({ moves: band ? [0] : [] }),
    over: () => band !== null && t >= spin,
    hud() {
      const settled = band !== null && t >= spin;
      return {
        goal: settled
          ? `The needle settles on ${BAND_WORDS[band!]}.`
          : `Drop a coin and watch the meter · in the 2.5D game it costs ${pub.price} Scrip`,
        line: band ? 'The needle swings...' : 'A drops the coin.',
        data: {
          dropped: band !== null,
          settled,
          band: settled ? band! : '',
          needle: Number(needleAt().toFixed(3)),
        },
      };
    },
    destroy: () => freeGroup(g),
  };
}
