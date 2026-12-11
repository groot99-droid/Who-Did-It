import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// The tavern's station games (dice, cards, the well, the safe) opened by the dev hook (`?station=`) on the fixture and
// played with real key presses to the result card (DECISIONS A623). `WALK_SHOTS=<dir>` also saves a picture of each
// game mid-play.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';
const SHOTS = process.env.WALK_SHOTS;

interface Station {
  phase: 'idle' | 'play' | 'result';
  kind: string | null;
  won: boolean | null;
  source: string | null;
  goal?: string;
  data?: Record<string, string | number | boolean>;
}
interface WalkState {
  position: [number, number, number] | null;
  station: Station;
}
const state = (page: Page): Promise<WalkState> =>
  page.evaluate(() => (window as unknown as { __walk: WalkState }).__walk);
const data = async (page: Page) => (await state(page)).station.data ?? {};

async function open(page: Page, kind: string, goal: string): Promise<[number, number, number]> {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&station=${kind}&level=1&seed=7&debug`);
  await expect.poll(async () => (await state(page)).station.phase).toBe('play');
  expect((await state(page)).station).toMatchObject({ kind, source: 'spawn' });
  await expect(page.locator('.st-goal')).toContainText(goal);
  return (await state(page)).position!;
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}_${page.viewportSize()!.width}.png` });
}

/** The result card is up and says it is practice; the walker never moved; Esc leaves. */
async function finish(page: Page, start: [number, number, number], pay: string): Promise<Station> {
  await expect.poll(async () => (await state(page)).station.phase, { timeout: 20_000 }).toBe('result');
  const done = (await state(page)).station;
  await expect(page.locator('.st-card')).toContainText('Practice: nothing is paid here.');
  await expect(page.locator('.st-card')).toContainText(pay);
  await expect(page.locator('.st-card')).toContainText(done.goal!);
  expect((await state(page)).position).toEqual(start);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await state(page)).station.phase).toBe('idle');
  await expect(page.locator('.st-card')).toBeHidden();
  return done;
}

test('dice: a stake, a throw and a stand with keys, to the house and the card', async ({ page }) => {
  const start = await open(page, 'dice', "Beat the house's dice");
  await page.keyboard.press('ArrowRight'); // the 2 Scrip stake
  await page.keyboard.press('Space');
  await expect.poll(async () => (await data(page)).phase).toBe('play');
  expect((await data(page)).stake).toBe(1);
  await page.keyboard.press('ArrowUp'); // keep the first die
  await expect.poll(async () => (await data(page)).held).toBe(1);
  await expect.poll(async () => (await data(page)).tumbling).toBe(false);
  await shot(page, 'dice');
  await page.keyboard.press('KeyY');
  const done = await finish(page, start, 'In the 2.5D game a win pays 2 times the stake.');
  expect(done.won).toBe(['win', 'big'].includes(String(done.data!.result)));
  // Walking works again.
  await page.keyboard.down('KeyW');
  await expect
    .poll(async () => {
      const p = (await state(page)).position!;
      return Math.hypot(p[0] - start[0], p[2] - start[2]);
    })
    .toBeGreaterThan(0.5);
  await page.keyboard.up('KeyW');
});

test('cards: dealt and stood on with keys, the house turns its hand, to the card', async ({ page }) => {
  const start = await open(page, 'cards', 'Come nearer 21 than the house');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await data(page)).phase).toBe('play');
  await shot(page, 'cards');
  if ((await data(page)).choice === 1) await page.keyboard.press('ArrowLeft'); // "stand"
  await expect.poll(async () => (await data(page)).choice).toBe(0);
  await page.keyboard.press('Space');
  const done = await finish(page, start, 'In the 2.5D game a win pays 2 times the stake.');
  expect(done.won).toBe(['win', 'big'].includes(String(done.data!.result)));
  expect(Number(done.data!.houseCards)).toBeGreaterThanOrEqual(2);
});

test('the well: a coin dropped with a key, the needle settles on a band', async ({ page }) => {
  const start = await open(page, 'well', 'Drop a coin and watch the meter');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await data(page)).dropped).toBe(true);
  await page.waitForTimeout(1500);
  await shot(page, 'well');
  const done = await finish(page, start, 'In the 2.5D game this is played for Scrip.');
  expect(done.goal).toMatch(/^The needle settles on (Luck|Coin back|A find|Nothing|Loitering)\.$/);
  expect(done.data!.band).not.toBe('');
});

test('the safe: the dial turned mark by mark with keys, by feel, until the door gives', async ({ page }) => {
  test.setTimeout(150_000);
  const start = await open(page, 'safe', 'Set 3 wheels and open the door');
  let key = 'ArrowRight';
  for (let i = 0; i < 400; i++) {
    const before = await data(page);
    if (before.state !== 'play') break;
    if (i === 12) await shot(page, 'safe');
    await page.keyboard.press(key);
    await expect
      .poll(async () => {
        const d = await data(page);
        return d.pos !== before.pos || d.stops !== before.stops || d.state !== 'play';
      })
      .toBe(true);
    const d = await data(page);
    // The gate sits deep: turn back, which is the stop, no sooner than `minTurnS` after the last one.
    if (d.feel === 2 && d.stops === before.stops) {
      key = key === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
      await page.waitForTimeout(350);
    }
  }
  const done = await finish(page, start, 'In the 2.5D game a win gives a draw from the valuables loot.');
  expect(done).toMatchObject({ won: true, data: { state: 'open', set: 3 } });
});
