import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// The gathering games (DECISIONS A624, GDD 3.36, approved A625): `?gather=<interaction or resource id>` sets the game
// beside the fixture's spawn and plays it at once, with real keys, to a result card. The fixture's URL is taken from
// the page's own origin, so the spec runs on whichever port the server is given.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const SHOTS = process.env.WDI_SHOTS;

interface Station {
  phase: 'idle' | 'play' | 'result';
  id: string | null;
  kind: string | null;
  won: boolean | null;
  data?: Record<string, number | string | boolean>;
}
const station = (page: Page): Promise<Station> =>
  page.evaluate(() => (window as unknown as { __walk: { station: Station } }).__walk.station);

async function open(page: Page, id: string, baseURL: string | undefined): Promise<void> {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  const origin = new URL(baseURL ?? 'http://localhost:4174').origin;
  await page.goto(
    `/Who-Did-It/walk/?glb=${origin}/fixture/walk-fixture.gltf&gather=${id}&level=1&seed=7&debug`,
  );
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  expect((await station(page)).id).toBe(id);
}

/** One picture mid-play, when the run asks for them (`WDI_SHOTS`), from the laptop project. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS || test.info().project.name !== 'laptop') return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function result(page: Page): Promise<Station> {
  await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
  await expect(page.locator('.st-card')).toContainText('Practice: nothing is paid here.');
  await expect(page.locator('.st-card')).toContainText('In the 2.5D game this is a');
  return station(page);
}

/**
 * Plays the open game from inside the page, frame by frame, as a player at the keys would: each animation frame it
 * reads `__walk.station.data` and presses or lets go of keys with `KeyboardEvent`s on the window, the walk's own input.
 * A tap waits until the game has taken it (its figures change) before the next. A round trip from the test per key would
 * let slow frames run past a band. Resolves when the board is no longer in play.
 */
function play(page: Page, kind: string): Promise<void> {
  return page.evaluate(
    (kind) =>
      new Promise<void>((done) => {
        type D = Record<string, number | string | boolean>;
        const w = window as unknown as { __walk: { station: { phase: string; data?: D } } };
        const held = new Set<string>();
        const key = (code: string, down: boolean) =>
          window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
        const n = (d: D, k: string) => Number(d[k]);
        let waitSig: string | null = null;
        let waited = 0;
        const sigOf = (d: D): string =>
          ({
            chop: [d.cut, d.glances, d.side, d.swinging],
            forage: [d.cursor, d.picked],
            break: [d.hit, d.misses, d.swinging],
            saw: [d.cut, d.jams, d.lastSide],
          })[kind]?.join() ?? '';
        const want = (d: D): { hold: string[]; tap?: string | undefined } => {
          switch (kind) {
            case 'chop':
              if (d.swinging) return { hold: n(d, 'meter') >= 1 - n(d, 'band') * 0.85 ? [] : ['Space'] };
              if (d.side !== d.notch)
                return { hold: [], tap: n(d, 'notch') < 0 ? 'ArrowLeft' : 'ArrowRight' };
              return { hold: ['Space'] };
            case 'forage': {
              const picked = String(d.picked);
              const next = [...String(d.plants)].findIndex((x, i) => x === '1' && picked[i] === '0');
              const c = n(d, 'cursor');
              return { hold: [], tap: next === c ? 'Space' : next > c ? 'ArrowRight' : 'ArrowLeft' };
            }
            case 'pry':
            case 'dig': {
              const v = n(d, kind === 'pry' ? 'gauge' : 'depth');
              const lo = n(d, 'lo');
              return { hold: d.holding && v >= lo + (n(d, 'hi') - lo) * 0.3 ? [] : ['Space'] };
            }
            case 'break': {
              const dx = n(d, 'cx') - n(d, 'rx');
              const dy = n(d, 'cy') - n(d, 'ry');
              const hold = [
                ...(dx > 0.03 ? ['ArrowRight'] : dx < -0.03 ? ['ArrowLeft'] : []),
                ...(dy > 0.03 ? ['ArrowUp'] : dy < -0.03 ? ['ArrowDown'] : []),
              ];
              return {
                hold,
                tap: Math.hypot(dx, dy) < n(d, 'radius') * 0.5 && !d.swinging ? 'Space' : undefined,
              };
            }
            case 'saw':
              if (n(d, 'lastSide') === 0) return { hold: [], tap: 'ArrowLeft' };
              return {
                hold: [],
                tap:
                  n(d, 'sinceS') >= n(d, 'strokeS') * 0.97
                    ? n(d, 'lastSide') < 0
                      ? 'ArrowRight'
                      : 'ArrowLeft'
                    : undefined,
              };
            case 'sharpen': {
              const a = n(d, 'angle');
              const b = n(d, 'band') * 0.3;
              return { hold: a > b ? ['ArrowLeft'] : a < -b ? ['ArrowRight'] : [] };
            }
          }
          return { hold: [] };
        };
        const frame = () => {
          const s = w.__walk.station;
          if (s.phase !== 'play' || !s.data) {
            for (const k of held) key(k, false);
            return done();
          }
          const d = s.data;
          const { hold, tap } = want(d);
          for (const k of [...held])
            if (!hold.includes(k)) {
              key(k, false);
              held.delete(k);
            }
          for (const k of hold)
            if (!held.has(k)) {
              key(k, true);
              held.add(k);
            }
          if (waitSig !== null && (sigOf(d) !== waitSig || ++waited > 30)) waitSig = null;
          if (tap && waitSig === null) {
            key(tap, true);
            key(tap, false);
            [waitSig, waited] = [sigOf(d), 0];
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    kind,
  );
}

/** Plays a game to its card, with a picture once `ready` says the play is under way. */
async function playOut(
  page: Page,
  kind: string,
  ready: (d: Record<string, unknown>) => boolean,
): Promise<Station> {
  const run = play(page, kind);
  // Ready, or already over: a board a fast player finishes is not waited on.
  const under = async () => {
    const s = await station(page);
    return s.phase !== 'play' || ready(s.data ?? {});
  };
  await expect.poll(under, { timeout: 60_000 }).toBe(true);
  if ((await station(page)).phase === 'play') await shot(page, kind);
  await run;
  return result(page);
}

test.use({ deviceScaleFactor: 1 });
test.describe.configure({ timeout: 120_000 });

test('chop: pick the glowing side and let go at the top, until it comes apart', async ({ page, baseURL }) => {
  await open(page, 'chopLumber', baseURL);
  await expect(page.locator('.st-goal')).toContainText('Clean cuts 0 of 4');
  const done = await playOut(page, 'chop', (d) => Number(d.cut) >= 2);
  expect(done.won).toBe(true);
});

test('forage: walk the patch and pick the true herbs', async ({ page, baseURL }) => {
  await open(page, 'herb', baseURL);
  const done = await playOut(page, 'forage', (d) => Number(d.cursor) > 0 || Number(d.gathered) > 0);
  expect(done.won).toBe(true);
});

test('pry: lean on the bar and let go in the give band, nail by nail', async ({ page, baseURL }) => {
  await open(page, 'pryCrate', baseURL);
  await playOut(page, 'pry', (d) => Number(d.nail) >= 1 || Number(d.gauge) > 0.2);
});

test('dig: dig down and let go in the ore band', async ({ page, baseURL }) => {
  await open(page, 'tinOre', baseURL);
  await playOut(page, 'dig', (d) => Number(d.got) >= 1 || Number(d.depth) > 0.25);
});

test('break: steer the ring onto the crack and swing', async ({ page, baseURL }) => {
  await open(page, 'breakBoulder', baseURL);
  await playOut(page, 'break', (d) => Number(d.hit) + Number(d.misses) >= 1);
});

test('saw: Left and Right in turn on the beat', async ({ page, baseURL }) => {
  await open(page, 'sawLogs', baseURL);
  await playOut(page, 'saw', (d) => Number(d.cut) >= 2);
});

test('sharpen: keep the needle in the green', async ({ page, baseURL }) => {
  await open(page, 'sharpenTools', baseURL);
  await playOut(page, 'sharpen', (d) => Number(d.inS) > 1);
});
