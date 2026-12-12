// Measuring at the apothecary's bench (DECISIONS A623; the rule is GDD 3.35 `measure`, `@wdi/shared`
// `rules/minigames/measure.ts`). The player stands at the bench: the shelf of vessels behind, the pan balance, the
// weights, the mortar and the recipe card. Up and down choose the shelf, the weights or the pan; left and right choose
// in that row. A takes a vessel down, moves a weight on (bench, left pan, right pan beside the powder), or, held on the
// pan, pours until let go. X tips a level pan into the mortar; Y empties it back. Every move goes through the rule's
// own `measureMove` at the view's clock, as the 2.5D widget does. The remedies and vessels are invented.
import { ConeGeometry, CylinderGeometry, Group, type Material, type Mesh } from 'three';
import {
  MAX_LIST,
  MEASURE_OP as OP,
  measureLevel,
  measureMove,
  measureNet,
  measurePoured,
  measureStart,
  type MeasurePublic,
} from '@wdi/shared/rules';
import type { Action } from './actions';
import { box, dispose, label, mesh, tint } from './kit_bakery';
import { hideWorldProp, surface } from './look';
import { wear } from './models';
import type { StationView, ViewCtx } from './registry';

export const stand = 0.95;
const TOP = 0.9;
const BEAM_Y = 1.3;
const ARM = 0.26;
const POST_X = 0.05;
const FULL_TILT_DRAMS = 3;
const ROWS = ['shelf', 'weights', 'pan'] as const;
const JAR_COLORS = [0x5f8a4a, 0x8c8c8c, 0x4a7fa8, 0x9a6a3a, 0xe6e1d3, 0xd8c27a, 0xc46a3a, 0x3a3a3a];
const PLACE = ['on the bench', 'on the left pan', 'on the right pan, beside the powder'];

/** The bench as the hands work it: the record, and each move through `measureMove`. */
export class Bench {
  readonly log: number[][] = [];
  readonly state;
  elapsed = 0;

  constructor(readonly pub: MeasurePublic) {
    this.state = measureStart(pub);
  }
  get pouring(): boolean {
    return this.state.pouringSince >= 0;
  }
  get poured(): number {
    return measurePoured(this.pub, this.state, this.elapsed);
  }
  get net(): number {
    return measureNet(this.pub, this.state.places);
  }
  get off(): number {
    return this.poured - this.net / this.pub.capacity;
  }
  get level(): boolean {
    return measureLevel(this.pub, this.state, this.poured);
  }
  move(op: number, a = 0, b = 0): boolean {
    if (this.state.outcome !== 'play' || this.log.length >= MAX_LIST) return false;
    const t = this.elapsed;
    if (!measureMove(this.pub, this.state, t, op, a, b)) return false;
    this.log.push(op === OP.jar ? [t, op, a] : op === OP.weight ? [t, op, a, b] : [t, op]);
    return true;
  }
  tick(dt: number): void {
    if (this.state.outcome !== 'play') return;
    this.elapsed += dt;
    if (this.elapsed > this.pub.timeLimitS) this.state.outcome = 'late';
    else if (this.pouring && this.poured >= 1) this.move(OP.stop);
  }
}

/** The apothecary's bench boards (look.ts): a box's flat paint swapped for a wood surface. */
function planks(m: Mesh, seed: number): Mesh {
  (m.material as Material).dispose();
  m.material = surface('wood', seed);
  return m;
}

export function build(ctx: ViewCtx): StationView {
  const pub = ctx.pub as MeasurePublic;
  const bench = new Bench(pub);
  const g: Group = ctx.group;
  const unhide = hideWorldProp(g, ['mortar_table']);
  const st = bench.state;
  let row = 0;
  const idx = [0, 0, 0];
  const count = () => [pub.jars.length, pub.weights.length, 1][row]!;

  g.add(
    planks(box(1.5, 0.06, 0.62, 0x6b4a2e, 0, TOP - 0.03, 0), 7),
    planks(box(1.5, TOP - 0.06, 0.5, 0x4f3520, 0, (TOP - 0.06) / 2, -0.04), 8),
    box(1.5, 0.03, 0.2, 0x5a3c24, 0, 1.42, -0.32),
    planks(box(1.5, 1.0, 0.03, 0x3e2a1a, 0, 1.4, -0.43), 9),
  );
  // The shelf of vessels, each with its name on it.
  const shelfX = (i: number) => -0.62 + (1.24 * i) / Math.max(1, pub.jars.length - 1);
  const jars = pub.jars.map((name, i) => {
    const j = new Group();
    j.add(mesh(new CylinderGeometry(0.05, 0.05, 0.14, 14), JAR_COLORS[i % JAR_COLORS.length]!));
    const tag = label([name], 0.1, 0.04);
    tag.position.set(0, 0, 0.051);
    j.add(tag);
    g.add(j);
    return j;
  });
  // The balance: post, beam, and a pan hanging at each end (left for the weights, right for the powder).
  g.add(box(0.03, BEAM_Y - TOP, 0.03, 0x8a7a50, POST_X, (BEAM_Y + TOP) / 2, -0.05));
  const beam = box(ARM * 2 + 0.04, 0.02, 0.02, 0xb8a46a);
  beam.position.set(POST_X, BEAM_Y, -0.05);
  const pans = [0, 1].map(() => mesh(new CylinderGeometry(0.1, 0.07, 0.025, 20), 0xc8b27a));
  const powder = mesh(new ConeGeometry(0.075, 0.06, 16), 0xe6e1d3);
  g.add(beam, ...pans, powder);
  // The weights, one of each, sized by what they weigh.
  const weights = pub.weights.map((w) => {
    const r = 0.016 + 0.006 * Math.sqrt(w);
    const m = mesh(new CylinderGeometry(r, r, 0.02 + 0.006 * Math.sqrt(w), 12), 0x9a8f80);
    g.add(m);
    return m;
  });
  const mortar = mesh(new CylinderGeometry(0.08, 0.06, 0.09, 16), 0x9a9488);
  mortar.position.set(0.64, TOP + 0.045, -0.02);
  const fill = mesh(new CylinderGeometry(0.07, 0.07, 0.01, 16), 0xd8d0b8);
  const card = label(
    [pub.remedy, ...pub.doses.map((d, i) => `${i + 1}. ${d.drams} dr ${pub.jars[d.jar]}`)],
    0.3,
    0.06 * (pub.doses.length + 1),
  );
  card.position.set(-0.52, TOP + 0.003, 0.12);
  card.rotation.x = -Math.PI / 2 + 0.5;
  const cursor = mesh(new ConeGeometry(0.018, 0.045, 10), 0xffd23a);
  cursor.rotation.x = Math.PI;
  g.add(mortar, fill, card, cursor);
  // The 3D apothecary's things ride the drawn ones, so the beam tips and the pans swing as before (models.ts).
  void wear(beam, 'balance_beam');
  for (const p of pans) void wear(p, 'balance_pan');
  for (const w of weights) void wear(w, 'brass_weight');
  for (const j of jars) void wear(j.children[0]!, 'apothecary_jar');
  void wear(mortar, 'mortar_pestle', { fit: 'height', scale: 1.4 });

  const benchSpot = (i: number) => [-0.35 + i * 0.07, TOP + 0.02, 0.2] as const;
  const panAt = (side: number, tilt: number) => {
    const s = side === 0 ? -1 : 1;
    return [POST_X + s * ARM * Math.cos(tilt), BEAM_Y - 0.16 - s * ARM * Math.sin(tilt), -0.05] as const;
  };

  const pick = () => {
    if (row === 0) {
      // A vessel taken down: the hand goes on to the weights.
      if (bench.move(OP.jar, idx[0]!)) row = 1;
    } else if (row === 1) bench.move(OP.weight, idx[1]!, ((st.places[idx[1]!] ?? 0) + 1) % 3);
    else bench.move(OP.pour);
  };

  return {
    pose: () => ({ eye: [0, 1.55, stand], look: [0, 1.1, -0.1], fov: 62 }),
    input(action: Action, down: boolean) {
      if (action === 'a') {
        if (down) pick();
        else if (bench.pouring) bench.move(OP.stop);
        return;
      }
      if (!down || bench.pouring) return;
      if (action === 'up' || action === 'down')
        row = Math.max(0, Math.min(2, row + (action === 'up' ? -1 : 1)));
      else if (action === 'left' || action === 'right')
        idx[row] = Math.max(0, Math.min(count() - 1, idx[row]! + (action === 'left' ? -1 : 1)));
      else if (action === 'x') bench.move(OP.tip);
      else if (action === 'y') bench.move(OP.empty);
    },
    update(dt) {
      bench.tick(dt);
      const tilt = Math.max(-1, Math.min(1, (bench.off * pub.capacity) / FULL_TILT_DRAMS)) * 0.25;
      beam.rotation.z = -tilt;
      const [lp, rp] = [panAt(0, tilt), panAt(1, tilt)];
      pans[0]!.position.set(...lp);
      pans[1]!.position.set(...rp);
      const p = bench.poured;
      powder.visible = p > 0;
      powder.scale.setScalar(Math.max(0.05, Math.cbrt(p)));
      powder.position.set(rp[0] + 0.02, rp[1] + 0.012 + 0.03 * Math.cbrt(p), rp[2]);
      if (st.jar >= 0) tint(powder, JAR_COLORS[st.jar % JAR_COLORS.length]!);
      jars.forEach((j, i) =>
        i === st.jar ? j.position.set(0.42, TOP + 0.07, 0.2) : j.position.set(shelfX(i), 1.505, -0.32),
      );
      const onPan = [0, 0];
      weights.forEach((w, i) => {
        const place = st.places[i] ?? 0;
        if (place === 0) w.position.set(...benchSpot(i));
        else {
          const at = place === 1 ? lp : rp;
          const k = onPan[place - 1]!++;
          w.position.set(at[0] + (place === 1 ? -0.04 : -0.05) + k * 0.035, at[1] + 0.025, at[2] + 0.03);
        }
      });
      fill.visible = st.dose > 0;
      fill.position.set(0.64, TOP + 0.02 + 0.01 * st.dose, -0.02);
      const target: readonly number[] =
        row === 0
          ? [shelfX(idx[0]!), 1.62, -0.32]
          : row === 1
            ? [
                weights[idx[1]!]!.position.x,
                weights[idx[1]!]!.position.y + 0.06,
                weights[idx[1]!]!.position.z,
              ]
            : [rp[0], rp[1] + 0.14, rp[2]];
      cursor.position.set(target[0]!, target[1]!, target[2]!);
      tint(cursor, bench.level ? 0x7ee08f : 0xffd23a);
    },
    record: () => ({ log: bench.log.map((m) => [...m]) }),
    over: () => st.outcome !== 'play',
    hud() {
      const o = st.outcome;
      const d = pub.doses[Math.min(st.dose, pub.doses.length - 1)]!;
      const tol = pub.toleranceFrac;
      const what =
        st.jar < 0
          ? `Take the ${pub.jars[d.jar]} down from the shelf (A).`
          : bench.pouring
            ? 'Pouring... let go of A when the beam stands level.'
            : bench.poured <= 0
              ? `Set ${d.drams} drams of weights on the left pan, then hold A on the pan to pour.`
              : bench.off > tol
                ? 'Too much: Y empties the pan back.'
                : bench.off < -tol
                  ? 'Short: hold A on the pan to pour more.'
                  : 'Level: X tips it into the mortar.';
      const at =
        row === 0
          ? `the ${pub.jars[idx[0]!]}`
          : row === 1
            ? `the ${pub.weights[idx[1]!]}-dram weight, ${PLACE[st.places[idx[1]!] ?? 0]}`
            : 'the pan';
      const line =
        o === 'mixed'
          ? `${pub.remedy} is mixed.`
          : o === 'spoiled'
            ? 'The wrong measure went in: the remedy is spoiled.'
            : o === 'late'
              ? 'Out of time.'
              : `${what} Pointing at ${at}.`;
      return {
        goal: `${pub.remedy}: line ${Math.min(st.dose + 1, pub.doses.length)} of ${pub.doses.length}, ${d.drams} drams of ${pub.jars[d.jar]} · weights ${bench.net} dr`,
        line,
        data: {
          outcome: o,
          dose: st.dose,
          needJar: d.jar,
          needDrams: d.drams,
          jar: st.jar,
          row: ROWS[row]!,
          idx: idx[row]!,
          places: st.places.join(','),
          net: bench.net,
          poured: Number(bench.poured.toFixed(4)),
          level: bench.level,
          pouring: bench.pouring,
          elapsed: Number(bench.elapsed.toFixed(2)),
        },
      };
    },
    destroy() {
      unhide();
      dispose(g);
    },
  };
}
