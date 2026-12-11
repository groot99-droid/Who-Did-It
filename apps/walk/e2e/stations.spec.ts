import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// A station game opened by the dev hook (`?station=`) on the fixture, played with real key presses (DECISIONS A623).
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';

interface Station {
  phase: 'idle' | 'play' | 'result';
  kind: string | null;
  won: boolean | null;
  source: string | null;
  data?: { outcome: string; total: number; left: number; ready: boolean; held: boolean };
}
interface WalkState {
  ready: boolean;
  position: [number, number, number] | null;
  station: Station;
}
const state = (page: Page): Promise<WalkState> =>
  page.evaluate(() => (window as unknown as { __walk: WalkState }).__walk);

test('darts by the dev hook: thrown with keys to a result, then Esc leaves and walking works again', async ({
  page,
}) => {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${FIXTURE_URL}&station=darts&level=1&seed=7&debug`);
  await expect.poll(async () => (await state(page)).station.phase).toBe('play');
  const s = await state(page);
  expect(s.station).toMatchObject({ kind: 'darts', source: 'spawn' });
  await expect(page.locator('.st-goal')).toContainText('Score 100 or more with 5 darts');
  const start = s.position!;

  // Arrows and WASD aim here: the walker must not move.
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(150);
  await page.keyboard.up('ArrowLeft');
  // Each dart: hold Space to steady, let go to throw, until the board is over.
  for (let i = 0; i < 12 && (await state(page)).station.phase === 'play'; i++) {
    await expect
      .poll(
        async () => {
          const d = (await state(page)).station.data;
          return !d || d.ready || d.outcome !== 'play';
        },
        { timeout: 5000 },
      )
      .toBe(true);
    if ((await state(page)).station.data?.outcome !== 'play') break;
    await page.keyboard.down('Space');
    await page.waitForTimeout(300);
    await page.keyboard.up('Space');
    await page.waitForTimeout(200);
  }
  await expect.poll(async () => (await state(page)).station.phase, { timeout: 15_000 }).toBe('result');
  const done = (await state(page)).station;
  expect(done.won).toBe(done.data!.outcome === 'won');
  await expect(page.locator('.st-card')).toContainText('Practice: nothing is paid here.');
  await expect(page.locator('.st-card')).toContainText('In the 2.5D game a 1 Scrip stake pays 2 Scrip.');
  expect((await state(page)).position).toEqual(start);

  await page.keyboard.press('Escape');
  await expect.poll(async () => (await state(page)).station.phase).toBe('idle');
  await expect(page.locator('.st-card')).toBeHidden();
  await page.keyboard.down('KeyW');
  await expect
    .poll(async () => {
      const p = (await state(page)).position!;
      return Math.hypot(p[0] - start[0], p[2] - start[2]);
    })
    .toBeGreaterThan(0.5);
  await page.keyboard.up('KeyW');
});
