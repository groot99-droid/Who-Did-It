import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// The bakery row's station games (knead, rake, peel, measure) opened by the dev hook on the fixture and played with
// real key presses to a result card; Esc leaves (DECISIONS A623). `WALK_SHOTS=<dir>` also saves a picture mid-play.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';
const FAST = { intervals: [30], timeout: 15_000 };

type Data = Record<string, string | number | boolean>;
interface Station {
  phase: 'idle' | 'play' | 'result';
  kind: string | null;
  won: boolean | null;
  data?: Data;
}
const station = (page: Page): Promise<Station> =>
  page.evaluate(() => (window as unknown as { __walk: { station: Station } }).__walk.station);
const data = async (page: Page): Promise<Data> => (await station(page)).data ?? {};

async function open(page: Page, kind: string, goal: string): Promise<void> {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&station=${kind}&level=1&seed=7&debug`);
  await expect.poll(async () => (await station(page)).phase).toBe('play');
  expect((await station(page)).kind).toBe(kind);
  await expect(page.locator('.st-goal')).toContainText(goal);
}

async function shot(page: Page, kind: string): Promise<void> {
  const dir = process.env.WALK_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${kind}_${page.viewportSize()!.width}.png` });
}

/** The result card shows, says it is practice and what the 2.5D game would give; Esc leaves. */
async function finish(page: Page, pays: string): Promise<void> {
  await expect.poll(async () => (await station(page)).phase, { timeout: 20_000 }).toBe('result');
  const s = await station(page);
  await expect(page.locator('.st-card')).toContainText(s.won ? 'Won' : 'Lost');
  await expect(page.locator('.st-card')).toContainText('Practice: nothing is paid here.');
  await expect(page.locator('.st-card')).toContainText(pays);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await station(page)).phase).toBe('idle');
  await expect(page.locator('.st-card')).toBeHidden();
}

/** A key pressed, then two frames' grace so the HUD the next step reads has seen it. */
async function key(page: Page, k: string): Promise<void> {
  await page.keyboard.press(k);
  await page.waitForTimeout(120);
}

const FOLD_KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];

test('knead: hold Space to the green, fold with the arrow shown, to a result', async ({ page }) => {
  await open(page, 'knead', 'Knead the dough smooth: 0 of 100');
  for (let i = 0; i < 20 && (await station(page)).phase === 'play'; i++) {
    if ((await data(page)).outcome !== 'play') break;
    await page.keyboard.down('Space');
    await expect.poll(async () => (await data(page)).phase, FAST).not.toBe('push');
    await expect
      .poll(async () => (await data(page)).ready || (await data(page)).phase !== 'hold', FAST)
      .toBe(true);
    if (i === 1) await shot(page, 'knead');
    await page.keyboard.up('Space');
    const d = await data(page);
    if (d.phase === 'fold') await key(page, FOLD_KEYS[d.fold as number]!);
    await page.waitForTimeout(100);
  }
  expect((await data(page)).smooth).toBeGreaterThan(0);
  await finish(page, 'In the 2.5D game a win gives 2 Scrip.');
});

test('rake: rake with arrows, X and Space, then let billets go, to a result', async ({ page }) => {
  await open(page, 'rake', 'Level the coals to the line');
  for (let i = 0; i < 120 && (await station(page)).phase === 'play'; i++) {
    const d = await data(page);
    if (d.outcome !== 'play') break;
    if (i === 2) await shot(page, 'rake');
    if (d.phase === 'set') await key(page, 'Space');
    else if ((d.moves as number) > 0) {
      await key(page, 'Space');
      if ((await data(page)).note !== 'ok') await key(page, 'KeyX');
    } else if ((d.leave as number) > 0) await key(page, 'ArrowDown');
    else await key(page, i % 2 ? 'ArrowRight' : 'ArrowLeft');
    await page.waitForTimeout(40);
  }
  await finish(page, 'In the 2.5D game a win gives 2 Scrip.');
});

test('peel: set the loaf with Space and pull it at the line, to a win', async ({ page }) => {
  await open(page, 'peel', 'Bake 1 loaf');
  await key(page, 'Space');
  await expect.poll(async () => (await data(page)).set).toBe(1);
  await shot(page, 'peel');
  await expect.poll(async () => (await data(page)).here, { timeout: 10_000 }).toBe('baked');
  await expect.poll(async () => (await data(page)).untilMid as number, FAST).toBeLessThan(0.25);
  await key(page, 'Space');
  await expect.poll(async () => (await station(page)).won, { timeout: 5000 }).toBe(true);
  await finish(page, 'In the 2.5D game a win gives a wake loaf.');
});

/** Where each weight goes for `drams`: 0 the bench, 1 the left pan, 2 beside the powder. */
function placesFor(weights: readonly number[], drams: number): number[] {
  for (let code = 0; code < 3 ** weights.length; code++) {
    const p = weights.map((_, i) => Math.floor(code / 3 ** i) % 3);
    if (p.reduce((a, x, i) => a + (x === 1 ? weights[i]! : x === 2 ? -weights[i]! : 0), 0) === drams)
      return p;
  }
  return weights.map(() => 0);
}

test('measure: take, weigh, pour and tip with the keys, to a result', async ({ page }) => {
  await open(page, 'measure', 'line 1 of 3');
  const ROWS = ['shelf', 'weights', 'pan'];
  /** Presses `k` and waits until the HUD shows `field` changed: a slow frame never lets a stale read through. */
  const step = async (k: string, field: string) => {
    const was = (await data(page))[field];
    await page.keyboard.press(k);
    await expect.poll(async () => (await data(page))[field], FAST).not.toBe(was);
  };
  const goTo = async (row: number, idx: number) => {
    for (let r = ROWS.indexOf((await data(page)).row as string); r !== row; r += r < row ? 1 : -1)
      await step(r < row ? 'ArrowDown' : 'ArrowUp', 'row');
    for (let x = (await data(page)).idx as number; x !== idx; x += x < idx ? 1 : -1)
      await step(x < idx ? 'ArrowRight' : 'ArrowLeft', 'idx');
  };
  for (let line = 0; line < 3 && (await data(page)).outcome === 'play'; line++) {
    const d = await data(page);
    await goTo(0, d.needJar as number);
    await step('Space', 'jar');
    const want = placesFor([1, 2, 5, 10], d.needDrams as number);
    for (const [i, place] of want.entries()) {
      await goTo(1, i);
      while (Number(String((await data(page)).places).split(',')[i]) !== place) await step('Space', 'places');
    }
    await goTo(2, 0);
    const mark = (d.needDrams as number) / 18;
    // Hold Space to pour toward the mark; a pan that runs over is emptied (Y) and poured again.
    for (let k = 0; k < 3 && !(await data(page)).level; k++) {
      if (((await data(page)).poured as number) > 0) await key(page, 'KeyY');
      await page.keyboard.down('Space');
      await expect.poll(async () => (await data(page)).poured as number, FAST).toBeGreaterThan(mark - 0.02);
      await page.keyboard.up('Space');
      await page.waitForTimeout(120);
    }
    if (line === 0) await shot(page, 'measure');
    await key(page, 'KeyX');
    await expect
      .poll(async () => (await data(page)).dose !== line || (await data(page)).outcome !== 'play')
      .toBe(true);
  }
  await finish(page, 'In the 2.5D game a win gives a salts.');
});
