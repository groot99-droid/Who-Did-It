import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';

// R13.4 piece g (docs/round13/walk-match.md): two browsers play one match on the real server
// (playwright.config.ts starts it). The host creates a party, a guest joins by its code, both are dealt
// a role, the day starts, and each sees the other walk where the server puts them.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';

type Vec = [number, number, number];
interface NetState {
  ready: boolean;
  position: Vec | null;
  figureAt: Array<[string, number, number, number]>;
}

const state = (page: Page): Promise<NetState> =>
  page.evaluate(() => (window as unknown as { __walk: NetState }).__walk);

// The contexts a test opens on the worker's browser outlive it unless closed: a walk left open keeps drawing and
// keeps its seat in a match, and slows every spec after it.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

async function open(browser: Browser, hash: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  // `debug` before the hash: the fixture route's glob would otherwise match the page itself.
  await page.goto(`/Who-Did-It/walk/?glb=${encodeURIComponent(FIXTURE_URL)}&debug${hash}`);
  await expect.poll(async () => (await state(page)).ready).toBe(true);
  return page;
}

/** The figure nearest a point on the ground plane, and how far it is. */
function nearest(figures: NetState['figureAt'], at: Vec): number {
  return Math.min(...figures.map(([, x, , z]) => Math.hypot(x - at[0], z - at[2])));
}

test('two browsers play one match', async ({ browser }, info) => {
  test.skip(info.project.name !== 'laptop', 'desktop first (A631); one viewport is enough');
  test.setTimeout(180_000);

  const host = await open(browser, '#/play');
  await host.fill('.wdi-lobby__name', 'Ada');
  await host.click('text=Create a party');
  const codeLine = host.getByTestId('party-code');
  await expect(codeLine).toHaveText(/^Party [A-Z0-9]{5}$/);
  const code = (await codeLine.textContent())!.slice(-5);

  const guest = await open(browser, `#/join/${code}`);
  await expect(guest.locator('.wdi-lobby__code')).toHaveValue(code);
  await guest.fill('.wdi-lobby__name', 'Bram');
  await guest.click('text=Join');
  await expect(guest.getByTestId('party-code')).toHaveText(`Party ${code}`);
  await expect(host.locator('.wdi-lobby__seats li')).toHaveCount(2);

  // NPC seats fill the party up to the smallest match.
  const start = host.locator('.wdi-lobby__start');
  for (let i = 0; i < 8 && (await start.isDisabled()); i++) {
    const seats = await host.locator('.wdi-lobby__seats li').count();
    await host.click('text=Add NPC');
    await expect(host.locator('.wdi-lobby__seats li')).not.toHaveCount(seats);
  }
  await start.click();

  for (const page of [host, guest]) {
    const card = page.getByTestId('role-card');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('button').click();
  }

  // The day starts after the role reveal; the banner counts it down.
  for (const page of [host, guest]) {
    await expect(page.getByTestId('banner')).toHaveText(/^(Morning|Day 1) · \d+:\d\d$/, { timeout: 60_000 });
    // Placed by the server: the other seats stand around this one.
    await expect
      .poll(async () => (await state(page)).figureAt.length, { timeout: 30_000 })
      .toBeGreaterThan(0);
  }

  // The guest walks; the host sees the guest's figure arrive where the guest stands.
  const from = (await state(guest)).position!;
  await guest.locator('#view').focus();
  await guest.keyboard.down('KeyW');
  await guest.waitForTimeout(1500);
  await guest.keyboard.up('KeyW');
  await expect
    .poll(async () => {
      const to = (await state(guest)).position!;
      return Math.hypot(to[0] - from[0], to[2] - from[2]);
    })
    .toBeGreaterThan(1);
  const to = (await state(guest)).position!;
  await expect
    .poll(async () => nearest((await state(host)).figureAt, to), { timeout: 10_000 })
    .toBeLessThan(0.75);
});
