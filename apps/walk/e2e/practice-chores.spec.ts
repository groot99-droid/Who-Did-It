import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// A chore walked through (DECISIONS A624): the dev hook `?chore=` sets the task's source and its target beside the
// fixture's spawn; the tool is taken at one, carried, and the board is played at the other with real keys.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';

interface Station {
  phase: 'idle' | 'play' | 'result';
  id: string | null;
  won: boolean | null;
  pocket: string | null;
  placed: { id: string }[];
  data?: Record<string, number | string | boolean>;
}
const station = (page: Page): Promise<Station> =>
  page.evaluate(() => (window as unknown as { __walk: { station: Station } }).__walk.station);

/** Walks sideways (KeyA or KeyD) until the prompt says `label`. */
async function sidle(page: Page, key: 'KeyA' | 'KeyD', label: string): Promise<void> {
  await page.keyboard.down(key);
  await expect(page.locator('.st-prompt')).toContainText(label, { timeout: 5000 });
  await page.keyboard.up(key);
  await expect(page.locator('.st-prompt')).toContainText(label);
}

test('light the lanterns: the target refuses without oil, oil is taken and carried, the lantern is filled', async ({
  page,
}) => {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&chore=lightLanterns&level=1&seed=7&debug`);
  await expect.poll(async () => (await station(page)).placed.length).toBe(2);
  expect((await station(page)).placed.map((p) => p.id)).toEqual(['lanternPour', 'take:oil']);

  await sidle(page, 'KeyD', 'Light the lanterns');
  await page.keyboard.press('KeyE');
  await expect(page.locator('.st-note')).toContainText('You need Oil');
  expect((await station(page)).phase).toBe('idle');

  await sidle(page, 'KeyA', 'Take Oil');
  await page.keyboard.press('KeyE');
  await expect.poll(async () => (await station(page)).pocket).toBe('oil');
  await expect(page.locator('.st-carry')).toContainText('Carrying: Oil');

  await sidle(page, 'KeyD', 'Light the lanterns');
  await page.keyboard.press('KeyE');
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  await expect(page.locator('.st-goal')).toContainText('Fill the lantern');

  // Each pour: hold Space, and let go from inside the page as soon as the level is in the band (a round trip from
  // the test would let slow CI frames run past it). A spill lets go too, and the loop pours again.
  const left = async () => {
    const s = await station(page);
    return s.phase === 'play' && Number(s.data?.step) < Number(s.data?.steps);
  };
  for (let i = 0; i < 12 && (await left()); i++) {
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
    // Slow frames: count the pours left only once the game has taken the release.
    await expect.poll(async () => (await station(page)).data?.holding).toBe(false);
  }
  await expect.poll(async () => (await station(page)).phase, { timeout: 10_000 }).toBe('result');
  const done = await station(page);
  expect(done.won).toBe(true);
  await expect(page.locator('.st-card')).toContainText('Oil used.');
  await expect(page.locator('.st-card')).toContainText('In the 2.5D game this is a village task');
  expect(done.pocket).toBeNull();

  await page.keyboard.press('Escape');
  await expect.poll(async () => (await station(page)).phase).toBe('idle');
});

test('a board by the dev hook: ?board= plays the pour alone, no tool asked', async ({ page }) => {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&board=lanternPour&level=2&seed=3&debug`);
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  expect((await station(page)).id).toBe('lanternPour');
  // Held past the rim, however slow the frames: the vessel empties by itself.
  await page.keyboard.down('Space');
  await expect.poll(async () => (await station(page)).data?.last, { timeout: 30_000 }).toBe('spilled');
  await page.keyboard.up('Space');
});
