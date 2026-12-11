import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// Crafting as practice (DECISIONS A624, GDD 3.36): `?craft=<recipe id>` plays a station recipe's board at once beside
// the fixture's spawn, one recipe for each station class, driven with real keys to a result.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4176/fixture/walk-fixture.gltf';
/** Where a mid-play picture of each station's board is saved, when asked. */
const SHOTS = process.env.WDI_CRAFT_SHOTS;

interface Station {
  phase: 'idle' | 'play' | 'result';
  id: string | null;
  kind: string | null;
  won: boolean | null;
  level: number;
  data?: Record<string, number | string | boolean>;
}
const station = (page: Page): Promise<Station> =>
  page.evaluate(() => (window as unknown as { __walk: { station: Station } }).__walk.station);

/** Watches the board in the page and presses A (Space) on the frame its figures say so; false once it is over. */
const pressWhenReady = (page: Page, kind: string): Promise<boolean> =>
  page.evaluate(
    (k) =>
      new Promise<boolean>((done) => {
        const look = () => {
          const s = (window as unknown as { __walk: { station: Station } }).__walk.station;
          const d = s.data as Record<string, number | boolean>;
          const mid = (x: number) =>
            x >= (d.band as number) + (d.bandFrac as number) * 0.3 &&
            x <= (d.band as number) + (d.bandFrac as number) * 0.7;
          if (s.phase !== 'play') return done(false);
          const ready =
            k === 'tap'
              ? mid(d.marker as number)
              : k === 'crates'
                ? !d.live || mid(d.needle as number)
                : (d.heat as number) < (d.band as number) + 0.02;
          if (!ready) return void requestAnimationFrame(look);
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
          window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
          done(true);
        };
        requestAnimationFrame(look);
      }),
    kind,
  );

/** Waits until the board has taken a press (its count is past `before`), or is over. */
async function taken(page: Page, before: number): Promise<void> {
  await expect
    .poll(async () => {
      const s = await station(page);
      return s.phase !== 'play' || Number(s.data?.presses) > before;
    })
    .toBe(true);
}

async function drivePresses(page: Page, kind: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    const before = Number((await station(page)).data?.presses);
    if (!(await pressWhenReady(page, kind))) return;
    await taken(page, before);
  }
}

/** Each pour: hold Space, and let go from inside the page once the level is in the band (or it spilled). */
async function drivePour(page: Page): Promise<void> {
  for (let i = 0; i < 16; i++) {
    const s = await station(page);
    if (s.phase !== 'play' || Number(s.data?.step) >= Number(s.data?.steps)) return;
    await page.keyboard.down('Space');
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          let poured = false;
          const look = () => {
            const d = (window as unknown as { __walk: { station: Station } }).__walk.station.data as {
              level: number;
              band: number;
              bandFrac: number;
              holding: boolean;
            };
            poured ||= d.holding;
            if (poured && (d.level >= d.band + d.bandFrac * 0.25 || !d.holding)) {
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
              done();
            } else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
    );
    await page.keyboard.up('Space');
    await expect.poll(async () => (await station(page)).data?.holding).toBe(false);
  }
}

async function driveSlide(page: Page): Promise<void> {
  for (let i = 0; i < 60 && (await station(page)).phase === 'play'; i++) {
    const d = (await station(page)).data!;
    if (d.glowing === -1) break;
    await page.keyboard.press(
      d.sel === d.glowing ? 'Space' : Number(d.sel) < Number(d.glowing) ? 'ArrowDown' : 'ArrowUp',
    );
    await taken(page, Number(d.presses));
  }
}

// One recipe for each station class: the class, its board, the goal its dress shows, and the output.
for (const [recipe, cls, kind, goal, out] of [
  ['axe', 'basin', 'pour', 'Work it at the basin', 'Axe'],
  ['dough', 'doughMixer', 'pour', 'Mix at the dough mixer', 'Dough'],
  ['lantern', 'oven', 'stoke', 'Bake it in the oven', 'Lantern'],
  ['wakeLoaf', 'brickOven', 'stoke', 'Bake it in the brick oven', 'Wake Loaf'],
  ['tinIngot', 'kiln', 'stoke', 'Fire the kiln', 'Tin Ingot'],
  ['finePick', 'forge', 'stoke', 'Heat the forge', 'Fine Pick'],
  ['proofedDough', 'proofingCabinet', 'slide', 'Proof the dough', 'Proofed dough'],
  ['herbFilling', 'coldShelves', 'crates', 'Make up the filling', 'Herb filling'],
  ['tinHelm', 'anvil', 'tap', 'Hammer it on the anvil', 'Tin Helm'],
] as const)
  test(`?craft=${recipe}: the ${cls}'s ${kind} board is played to a won result`, async ({ page }, info) => {
    await page.route('**/fixture/walk-fixture.gltf', (route) =>
      route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
    );
    await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&craft=${recipe}&seed=5&debug`);
    await expect.poll(async () => (await station(page)).phase).toBe('play');
    const s = await station(page);
    expect(s).toMatchObject({ id: recipe, kind });
    expect(s.level).toBeGreaterThanOrEqual(1);
    expect(s.level).toBeLessThanOrEqual(3);
    await expect(page.locator('.st-goal')).toContainText(goal);
    if (SHOTS && info.project.name === 'laptop') {
      mkdirSync(SHOTS, { recursive: true });
      await page.waitForTimeout(600); // the camera's glide, for the picture only
      await page.screenshot({ path: `${SHOTS}/${cls}.png` });
    }
    if (kind === 'pour') await drivePour(page);
    else if (kind === 'slide') await driveSlide(page);
    else await drivePresses(page, kind);
    await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
    expect((await station(page)).won).toBe(true);
    await expect(page.locator('.st-card')).toContainText(`that makes ${out}`);
  });

test('?craft= of a hand recipe opens nothing', async ({ page }) => {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  const warned = page.waitForEvent('console', (m) => m.text().includes('?craft=torch'));
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&craft=torch&debug`);
  await warned;
  expect((await station(page)).phase).toBe('idle');
});
