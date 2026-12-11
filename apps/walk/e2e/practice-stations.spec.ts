import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// The six stations not in 3D before, the jail's games, the lock pick and the search (DECISIONS A624, GDD 3.36), each
// opened by a dev hook on the fixture and played with real key events to a result. A watcher inside the page presses on
// the frame the board's figures say so, and the test waits until the game has taken each press: nothing here depends
// on how fast the frames come.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';

interface Station {
  phase: 'idle' | 'play' | 'result';
  id: string | null;
  kind: string | null;
  won: boolean | null;
  placed: { id: string }[];
  data?: Record<string, number | string | boolean>;
}
const station = (page: Page): Promise<Station> =>
  page.evaluate(() => (window as unknown as { __walk: { station: Station } }).__walk.station);

async function open(page: Page, query: string): Promise<void> {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&${query}&debug`);
}

/** Presses A (Space) on the frame the tap, crates or stoke board is ready; false when the board is over. */
const pressWhenReady = (page: Page, kind: string): Promise<boolean> =>
  page.evaluate(
    (k) =>
      new Promise<boolean>((done) => {
        const look = () => {
          const s = (window as unknown as { __walk: { station: Station } }).__walk.station;
          const d = s.data as Record<string, number | boolean>;
          if (s.phase !== 'play') return done(false);
          const mid = (x: number) =>
            x >= (d.band as number) + (d.bandFrac as number) * 0.3 &&
            x <= (d.band as number) + (d.bandFrac as number) * 0.7;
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

async function drive(page: Page, kind: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    const before = Number((await station(page)).data?.presses);
    if (!(await pressWhenReady(page, kind))) return;
    await expect
      .poll(async () => {
        const s = await station(page);
        return s.phase !== 'play' || Number(s.data?.presses) > before;
      })
      .toBe(true);
  }
}

/** Pours: hold Space and let go from inside the page once the level is in the band's middle. */
async function pour(page: Page): Promise<void> {
  const left = async () => {
    const s = await station(page);
    return s.phase === 'play' && Number(s.data?.step) < Number(s.data?.steps);
  };
  for (let i = 0; i < 16 && (await left()); i++) {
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
            if (poured && (d.level >= d.band + d.bandFrac * 0.4 || !d.holding)) {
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

/**
 * Picks the selected pin from inside the page: holds up or down until the lift is near the pin's set point, then a
 * short press of A once an attempt may count; again after a miss. True once the pin is set, false if the board ends.
 */
const pickPin = (page: Page): Promise<boolean> =>
  page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        const key = (code: string, down: boolean) =>
          window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
        let held: string | null = null;
        let stage: 'lift' | 'press' | 'let' = 'lift';
        const look = () => {
          const s = (window as unknown as { __walk: { station: Station } }).__walk.station;
          const d = s.data as Record<string, number | boolean | string>;
          if (s.phase !== 'play') return done(false);
          if (d.pinSet && !d.pressed) return done(true);
          const off = (d.setPoint as number) - (d.lift as number);
          if (stage === 'lift') {
            const want =
              Math.abs(off) > (d.band as number) * 0.4 ? (off > 0 ? 'ArrowUp' : 'ArrowDown') : null;
            if (want !== held) {
              if (held) key(held, false);
              if (want) key(want, true);
              held = want;
            }
            if (!want && d.ready) {
              key('Space', true);
              stage = 'press';
            }
          } else if (stage === 'press' && d.pressed) {
            key('Space', false);
            stage = 'let';
          } else if (stage === 'let' && !d.pressed && d.last === 'miss') stage = 'lift';
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );

async function pickTheLock(page: Page): Promise<void> {
  const pins = Number((await station(page)).data?.pins);
  for (let i = 0; i < pins; i++) {
    if (!(await pickPin(page))) break;
    if (i < pins - 1) {
      await page.keyboard.press('ArrowRight');
      await expect.poll(async () => (await station(page)).data?.selected).toBe(i + 1);
    }
  }
}

for (const [row, kind] of [
  ['armWrestle', 'tap'],
  ['haggle', 'tap'],
  ['altarOffering', 'pour'],
  ['temper', 'stoke'],
  ['butcher', 'crates'],
  ['fireKiln', 'stoke'],
  ['jailGym', 'tap'],
  ['jailYard', 'crates'],
  ['jailScrub', 'pour'],
] as const)
  test(`?board=${row}: the ${kind} board is played to a result`, async ({ page }) => {
    await open(page, `board=${row}&level=1&seed=5`);
    await expect.poll(async () => (await station(page)).phase).toBe('play');
    expect(await station(page)).toMatchObject({ id: row, kind });
    if (kind === 'pour') await pour(page);
    else await drive(page, kind);
    await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
    await expect(page.locator('.st-card')).toContainText('In the 2.5D game');
    if (row.startsWith('jail')) await expect(page.locator('.st-card')).toContainText('county jail');
  });

test('?board=lockpick: the pins are lifted and set with keys, and the lock opens', async ({ page }) => {
  await open(page, 'board=lockpick&level=1&seed=5');
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  expect(await station(page)).toMatchObject({ id: 'pickLock', kind: 'lockpick' });
  await pickTheLock(page);
  await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
  expect((await station(page)).won).toBe(true);
  await expect(page.locator('.st-card h2')).toHaveText('Opened');
});

test('?board=searchContainer: held to the end of the ring, nothing taken', async ({ page }) => {
  await open(page, 'board=searchContainer');
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  await page.keyboard.down('Space');
  await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
  await page.keyboard.up('Space');
  await expect(page.locator('.st-card h2')).toHaveText('Searched');
  await expect(page.locator('.st-card')).toContainText('taken, nothing');
});

test('a locked door: walked up to, picked open with keys', async ({ page }) => {
  await open(page, 'prop=mu.study_door');
  await expect.poll(async () => (await station(page)).placed.length).toBe(1);
  expect((await station(page)).phase).toBe('idle');
  await page.keyboard.down('KeyD');
  await expect(page.locator('.st-prompt')).toContainText('Pick the lock', { timeout: 5000 });
  await page.keyboard.up('KeyD');
  await page.keyboard.press('KeyE');
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  expect((await station(page)).id).toBe('pickLock');
  await pickTheLock(page);
  await expect.poll(async () => (await station(page)).phase, { timeout: 30_000 }).toBe('result');
  await expect(page.locator('.st-card h2')).toHaveText('Opened');
  await expect(page.locator('.st-card')).toContainText('Scratches clue');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await station(page)).phase).toBe('idle');
});
