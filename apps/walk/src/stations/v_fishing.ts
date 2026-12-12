// Fishing off the jetty (DECISIONS A623; the rule is GDD 3.35 `fishing`, `@wdi/shared` `rules/minigames/fishing.ts`).
// The player stands at the end of the planks with the rod, the water ahead. One control plays it all, as in 2.5D: hold
// A to swing (a ring on the water shows where the float would land) and let go over the ripples; press A when the
// float goes under; then press A to reel while the needle stands in the band, let the fish run, and never let the
// line go slack. The record is the time of every press and of the letting go, played through `fishingAct` exactly as
// the 2.5D widget's model does; `checkStation` replays it.
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  SphereGeometry,
  type Group,
  type Material,
  CanvasTexture,
  RepeatWrapping,
} from 'three';
import {
  MAX_LIST,
  fishingAct,
  fishingAdvance,
  fishingPower,
  fishingRunning,
  fishingStart,
  type FishingPublic,
  type FishingState,
} from '@wdi/shared/rules';
import type { StationView, ViewCtx } from './registry';
import { RAMP, nearest, surface } from './look';
import { place, wear } from './models';

export const stand = 0.6;
/** Where a cast of power 0 and of power 1 lands, metres out along -Z from the jetty's end. */
const NEAR = 1.2;
const REACH = 6.5;
const WATER_Y = 0.03;
/** The rod's tip, in the frame. */
const TIP = [0.4, 1.83, -0.3] as const;
/** The tension gauge: its foot and height, in the frame (beside the rod, in the lower right of the view). */
const GAUGE = { x: 0.42, y: 0.95, z: -0.2, h: 0.36 };

const out = (power: number): number => -(NEAR + power * REACH);

/** The rule's state run live: `sure` moves only by presses at their recorded times; `view` lets the time since pass. */
export class FishingHand {
  readonly acts: number[] = [];
  elapsed = 0;
  view: FishingState;
  private readonly sure: FishingState = fishingStart();

  constructor(readonly pub: FishingPublic) {
    this.view = { ...this.sure };
  }

  get done(): boolean {
    return this.view.outcome !== 'play';
  }

  private look(): void {
    this.view = { ...this.sure };
    fishingAdvance(this.pub, this.view, this.elapsed);
  }

  private act(): void {
    if (this.acts.length >= MAX_LIST) return;
    // The time goes in as it stands: rounding it could put a strike on the far side of the bite.
    this.acts.push(this.elapsed);
    fishingAct(this.pub, this.sure, this.elapsed);
    this.look();
  }

  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    this.look();
  }

  /** A goes down: the swing starts, a dead line comes in, the strike, a turn of the reel. */
  press(): void {
    if (!this.done && this.view.phase !== 'swing') this.act();
  }

  /** A comes up: only in the swing, where it is the cast. */
  release(): void {
    if (!this.done && this.sure.phase === 'swing') this.act();
  }

  get power(): number {
    const v = this.view;
    return v.phase === 'swing' ? fishingPower(this.elapsed - v.swingT, this.pub.castPeriodS) : v.power;
  }

  get biting(): boolean {
    const v = this.view;
    return v.phase === 'wait' && v.inShoal && this.elapsed >= v.castT + this.pub.bites[v.cast]!;
  }

  get nibbling(): boolean {
    const v = this.view;
    if (v.phase !== 'wait' || !v.inShoal || this.biting) return false;
    const lain = this.elapsed - v.castT;
    return (this.pub.nibbles[v.cast] ?? []).some((n) => lain >= n && lain < n + 0.3);
  }

  get running(): boolean {
    const v = this.view;
    return v.phase === 'reel' && fishingRunning(this.pub, v.hookT, this.elapsed);
  }

  get pull(): 'slack' | 'band' | 'tight' {
    const t = this.view.tension;
    if (t < this.pub.bandLo) return 'slack';
    return t <= this.pub.bandLo + this.pub.bandFrac ? 'band' : 'tight';
  }
}

const basic = (color: number, opacity = 1): MeshBasicMaterial =>
  new MeshBasicMaterial({ toneMapped: false, color: nearest(color), transparent: opacity < 1, opacity });

/** Night water painted once (the palette's moon ramp, wave streaks; look.ts, A632): the open sea, or the shoal with
 * its edges fading out so it reads as a lighter stretch, not a board (a plain colour where there is no canvas). */
function waterPaint(shoal: boolean): MeshBasicMaterial {
  if (typeof document === 'undefined') return basic(shoal ? 0x3f6f82 : 0x1f3a4d, shoal ? 0.85 : 1);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = shoal ? RAMP.moon[2]! : RAMP.moon[0]!;
  x.fillRect(0, 0, 256, 256);
  let k = shoal ? 7 : 3;
  const rnd = () => (k = (k * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  x.strokeStyle = shoal ? RAMP.moon[4]! : RAMP.moon[1]!;
  for (let i = 0; i < 70; i++) {
    const y = rnd() * 256;
    const x0 = rnd() * 256;
    x.globalAlpha = 0.15 + rnd() * 0.35;
    x.lineWidth = 1 + rnd() * 1.5;
    x.beginPath();
    x.moveTo(x0, y);
    x.quadraticCurveTo(x0 + 12, y - 2, x0 + 20 + rnd() * 30, y);
    x.stroke();
  }
  x.globalAlpha = 1;
  if (shoal) {
    // Fade the band's edges to nothing.
    x.globalCompositeOperation = 'destination-in';
    const v = x.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(0.2, 'rgba(0,0,0,0.85)');
    v.addColorStop(0.8, 'rgba(0,0,0,0.85)');
    v.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = v;
    x.fillRect(0, 0, 256, 256);
    const h = x.createLinearGradient(0, 0, 256, 0);
    h.addColorStop(0, 'rgba(0,0,0,0)');
    h.addColorStop(0.15, 'rgba(0,0,0,1)');
    h.addColorStop(0.85, 'rgba(0,0,0,1)');
    h.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = h;
    x.fillRect(0, 0, 256, 256);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  if (!shoal) {
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.repeat.set(3, 3);
  }
  return new MeshBasicMaterial({ map: tex, toneMapped: false, transparent: shoal, depthWrite: !shoal });
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as FishingPublic;
  const hand = new FishingHand(pub);
  const g: Group = ctx.group;

  // The jetty's last planks under the player, and the water ahead.
  const planks = new Mesh(new BoxGeometry(1.3, 0.12, 1.8), surface('wood', 41));
  planks.position.set(0, 0.06, 0.6);
  const water = new Mesh(new PlaneGeometry(9, 9), waterPaint(false));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, WATER_Y, -0.3 - 4.5);
  // The shoal: the stretch of water where a float gets a bite, a lighter band with ripples.
  const z0 = out(pub.shoal);
  const z1 = out(pub.shoal + pub.shoalFrac);
  const shoal = new Mesh(new PlaneGeometry(5, z0 - z1), waterPaint(true));
  shoal.rotation.x = -Math.PI / 2;
  shoal.position.set(0, WATER_Y + 0.005, (z0 + z1) / 2);
  const ripples: Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const r = new Mesh(new RingGeometry(0.16, 0.2, 32), basic(0xbfd8de, 0.6));
    r.rotation.x = -Math.PI / 2;
    r.position.set(-1.2 + i * 1.2, WATER_Y + 0.01, (z0 + z1) / 2 + (i - 1) * 0.15);
    ripples.push(r);
  }
  // The rod in the right hand, the line to the float, the float, and where a cast would land.
  const rod = new Mesh(new CylinderGeometry(0.008, 0.016, 1.6, 6), basic(0x3b2a1c));
  rod.position.set(0.4, 1.25, 0.25);
  rod.rotation.x = -0.75;
  const float = new Mesh(new SphereGeometry(0.06, 12, 8), basic(0xd8452f));
  float.visible = false;
  const aim = new Mesh(new RingGeometry(0.18, 0.26, 32), basic(0xf0c75e));
  aim.rotation.x = -Math.PI / 2;
  aim.visible = false;
  const lineGeo = new BufferGeometry();
  lineGeo.setAttribute('position', new Float32BufferAttribute([...TIP, ...TIP], 3));
  const line = new Line(lineGeo, new LineBasicMaterial({ toneMapped: false, color: nearest(0xe8e2d0) }));
  line.visible = false;
  // The tension gauge: a dark slot, the band, the needle.
  const slot = new Mesh(new BoxGeometry(0.05, GAUGE.h, 0.01), basic(0x14161c));
  slot.position.set(GAUGE.x, GAUGE.y + GAUGE.h / 2, GAUGE.z);
  const band = new Mesh(new BoxGeometry(0.052, GAUGE.h * pub.bandFrac, 0.012), basic(0x4fb3a6));
  band.position.set(GAUGE.x, GAUGE.y + GAUGE.h * (pub.bandLo + pub.bandFrac / 2), GAUGE.z);
  const snap = new Mesh(new BoxGeometry(0.056, 0.006, 0.014), basic(0xa3242d));
  snap.position.set(GAUGE.x, GAUGE.y + GAUGE.h * pub.snapAt, GAUGE.z);
  const needle = new Mesh(new BoxGeometry(0.07, 0.008, 0.016), basic(0xf4ecd8));
  const gauge = [slot, band, snap, needle];
  for (const m of gauge) m.visible = false;
  g.add(planks, water, shoal, ...ripples, rod, float, aim, line, ...gauge);
  // The 3D rod and float ride the drawn ones; a mackerel lies on the boards (models.ts, once loaded).
  void wear(rod, 'fishing_rod', { turn: [Math.PI / 2, 0, 0] });
  void wear(float, 'cork_float');
  void place(g, 'mackerel', [-0.35, 0.12, 0.9], 0.3, 0.8);

  let clock = 0;
  const setLine = (x: number, y: number, z: number) => {
    const p = lineGeo.getAttribute('position') as Float32BufferAttribute;
    p.setXYZ(1, x, y, z);
    p.needsUpdate = true;
  };

  return {
    pose: () => ({ eye: [0, 1.55, stand], look: [0, 0.2, -4], fov: 55 }),
    input(action, down) {
      if (action !== 'a') return;
      if (down) hand.press();
      else hand.release();
    },
    update(dt) {
      hand.tick(dt);
      clock += dt;
      const v = hand.view;
      const live = v.outcome === 'play';
      // Where the cast would land, while the swing runs.
      aim.visible = live && v.phase === 'swing';
      if (aim.visible) {
        aim.position.set(0, WATER_Y + 0.012, out(hand.power));
        const over = Math.abs(hand.power - (pub.shoal + pub.shoalFrac / 2)) <= pub.shoalFrac / 2;
        (aim.material as MeshBasicMaterial).color.set(nearest(over ? 0x4fb3a6 : 0xf0c75e));
      }
      for (const [i, r] of ripples.entries())
        r.scale.setScalar(ctx.still ? 1 : 1 + 0.25 * Math.sin(clock * 1.7 + i * 2.1));
      // The float lies where it landed; it trembles at a nibble, goes under at the bite, is dragged on the line.
      const cast = v.phase === 'wait' || v.phase === 'reel' || (v.outcome !== 'play' && v.castT > 0);
      float.visible = line.visible = cast;
      if (cast) {
        let z = out(v.power);
        if (v.phase === 'reel') z += (hand.view.good / pub.reelTaps) * (-z - 0.6);
        const bob = ctx.still ? 0 : Math.sin(clock * 3) * 0.01;
        const tremble = hand.nibbling && !ctx.still ? Math.sin(clock * 40) * 0.015 : 0;
        const under = hand.biting ? -0.07 : 0;
        const jerk = hand.running && !ctx.still ? Math.sin(clock * 30) * 0.05 : 0;
        float.position.set(jerk, WATER_Y + 0.03 + bob + tremble + under, z);
        // In reduced motion the float's colour carries the news: pale at a nibble, bright at the bite.
        (float.material as MeshBasicMaterial).color.set(
          nearest(hand.biting ? 0xffe9a8 : hand.nibbling ? 0xf09a8a : hand.running ? 0xa3242d : 0xd8452f),
        );
        setLine(float.position.x, float.position.y, z);
        (line.material as LineBasicMaterial).color.set(
          nearest(
            v.phase !== 'reel'
              ? 0xe8e2d0
              : hand.pull === 'band'
                ? 0x4fb3a6
                : hand.pull === 'tight'
                  ? 0xa3242d
                  : 0x8c9bb5,
          ),
        );
      }
      for (const m of gauge) m.visible = v.phase === 'reel';
      needle.position.set(GAUGE.x, GAUGE.y + GAUGE.h * Math.min(1, v.tension), GAUGE.z);
      (needle.material as MeshBasicMaterial).color.set(
        nearest(hand.pull === 'band' ? 0x4fb3a6 : hand.pull === 'tight' ? 0xa3242d : 0x8c9bb5),
      );
      rod.rotation.x = -0.75 + (v.phase === 'swing' && !ctx.still ? -0.4 * hand.power : 0);
    },
    record: () => ({ acts: [...hand.acts] }),
    over: () => hand.done,
    hud() {
      const v = hand.view;
      const left = pub.casts - v.cast;
      const turns = `${v.good} of ${pub.reelTaps}`;
      const line =
        v.outcome === 'landed'
          ? 'Landed.'
          : v.outcome === 'snapped'
            ? 'The line snaps.'
            : v.outcome === 'slipped'
              ? 'The line went slack. It is off.'
              : v.outcome === 'spent'
                ? 'No bait left.'
                : v.outcome === 'late'
                  ? 'The light has gone.'
                  : v.phase === 'swing'
                    ? 'Let go of A over the ripples.'
                    : v.phase === 'reel'
                      ? hand.running
                        ? `It runs. Let it. ${turns}.`
                        : hand.pull === 'band'
                          ? `Reel: press A. ${turns}.`
                          : hand.pull === 'tight'
                            ? `Too tight. Wait. ${turns}.`
                            : `Going slack. Reel it up. ${turns}.`
                      : v.phase === 'wait'
                        ? !v.inShoal
                          ? 'Dead water. Press A to pull the line in.'
                          : hand.biting
                            ? 'It is under. Strike: press A!'
                            : 'Watch the float...'
                        : v.last === 'early'
                          ? `Too soon: it is gone. Hold A to cast again. ${left} left.`
                          : v.last === 'missed'
                            ? `It took the bait and went. Hold A to cast again. ${left} left.`
                            : `Hold A to swing, let go over the ripples. ${left} left.`;
      return {
        goal: `Land a fish · ${left} of ${pub.casts} casts · ${Math.max(0, Math.ceil(pub.timeLimitS - hand.elapsed))} s of light`,
        line,
        data: {
          phase: v.phase,
          outcome: v.outcome,
          power: Number(hand.power.toFixed(3)),
          shoalLo: pub.shoal,
          shoalHi: Number((pub.shoal + pub.shoalFrac).toFixed(3)),
          inShoal: v.inShoal,
          biting: hand.biting,
          nibbling: hand.nibbling,
          running: hand.running,
          tension: Number(v.tension.toFixed(3)),
          bandLo: pub.bandLo,
          bandHi: Number((pub.bandLo + pub.bandFrac).toFixed(3)),
          good: v.good,
          turns: pub.reelTaps,
          casts: left,
          acts: hand.acts.length,
        },
      };
    },
    destroy() {
      g.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh && !(o as Line).isLine) return;
        m.geometry.dispose();
        (m.material as Material).dispose();
      });
    },
  };
}
