import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';

// R13.4 (A629, ROADMAP R13.4 done test): two walk browsers join one room and see each other. The spec boots the game
// server itself (apps/server `serve`, on a free port) and opens the walk with ?play on the contract's test world.

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const AREAS = new URL('../test/fixtures/areas/', import.meta.url);
const AREAS_URL = 'http://localhost:4174/areas/walk-index.json';

interface NetState {
  ready: boolean;
  position: number[] | null;
  net: {
    code: string;
    phase: number;
    sceneId: string | null;
    seats: number;
    figures: { handle: string; look: string; at: number[] }[];
  } | null;
}

let server: ChildProcess | null = null;
let url = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

test.beforeAll(async () => {
  const port = await freePort();
  url = `http://localhost:${port}`;
  server = spawn('pnpm', ['--filter', '@wdi/server', 'serve'], {
    cwd: REPO,
    env: { ...process.env, PORT: String(port), WDI_DEBUG: '' },
    stdio: 'ignore',
    detached: true,
  });
  await expect
    .poll(
      async () =>
        (await fetch(url)
          .then((r) => r.status)
          .catch(() => 0)) > 0,
      { timeout: 60_000 },
    )
    .toBe(true);
});

test.afterAll(() => {
  if (server?.pid) process.kill(-server.pid, 'SIGTERM');
  server = null;
});

const state = (page: Page): Promise<NetState> =>
  page.evaluate(() => (window as unknown as { __walk: NetState }).__walk);

/** A walk page in its own context (its own device id), on the test world, in a match on the spec's server. */
async function walker(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route('**/areas/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    route.fulfill({
      body: readFileSync(new URL(name, AREAS)),
      contentType: name.endsWith('.json') ? 'application/json' : 'model/gltf+json',
    });
  });
  await page.goto(
    `/Who-Did-It/walk/?${new URLSearchParams({ play: '', server: url, index: AREAS_URL, debug: '' })}`,
  );
  return page;
}

test('two walk browsers join one room and see each other', async ({ browser }) => {
  const a = await walker(browser);
  const b = await walker(browser);

  await a.fill('.net-panel input[name=name]', 'Ann');
  await a.getByRole('button', { name: 'Create a party' }).click();
  const code = (await a.locator('[data-net=code]').textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{5}$/);

  await b.fill('.net-panel input[name=name]', 'Bo');
  await b.fill('.net-panel input[name=code]', code);
  await b.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(b.locator('[data-net=code]')).toHaveText(code);
  await expect(a.locator('.net-panel li')).toHaveCount(2);

  await a.getByRole('button', { name: 'Start' }).click();
  for (const p of [a, b]) {
    await expect(p.locator('[data-net=role]')).toBeVisible();
    await p.getByRole('button', { name: 'Ready' }).click();
  }
  for (const p of [a, b]) await expect(p.locator('.net-panel')).toBeHidden({ timeout: 30_000 });

  // Each is set down in its seat's scene and draws the others: the other walker among them.
  for (const p of [a, b]) {
    await expect
      .poll(async () => (await state(p)).net?.figures.length ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(0);
    expect((await state(p)).net).toMatchObject({ code, sceneId: 'overworld' });
  }
  await expect.poll(async () => (await state(a)).position !== null).toBe(true);

  // A walks; B sees one of its figures go the same way.
  const before = (await state(b)).net!.figures;
  const from = (await state(a)).position!;
  await a.locator('#view').focus();
  await a.keyboard.down('w');
  await a.waitForTimeout(1200);
  await a.keyboard.up('w');
  const to = (await state(a)).position!;
  const walked = Math.hypot(to[0]! - from[0]!, to[2]! - from[2]!);
  expect(walked).toBeGreaterThan(2);
  await expect
    .poll(
      async () => {
        const now = (await state(b)).net!.figures;
        return now.some((f) => {
          const was = before.find((g) => g.handle === f.handle);
          return (
            was &&
            Math.hypot(f.at[0]! - to[0]!, f.at[2]! - to[2]!) < 1 &&
            Math.hypot(was.at[0]! - from[0]!, was.at[2]! - from[2]!) < 1
          );
        });
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});
