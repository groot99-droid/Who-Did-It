import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { generateStation, mulberry32 } from '@wdi/shared/rules';

// The village's station games (fishing, bell, cipher) opened by the dev hook (`?station=`) on the fixture and played
// with real key presses to a result card; Esc leaves (DECISIONS A623).
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const SHOTS = process.env.WDI_WALK_SHOTS;
const BALANCE = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../packages/content/data/balance.json', import.meta.url)),
    'utf8',
  ),
) as { minigames: Record<string, unknown> };

type Data = Record<string, string | number | boolean>;
interface Station {
  phase: 'idle' | 'play' | 'result';
  kind: string | null;
  won: boolean | null;
  source: string | null;
  data?: Data;
}
interface WalkState {
  position: [number, number, number] | null;
  station: Station;
}
const state = (page: Page): Promise<WalkState> =>
  page.evaluate(() => (window as unknown as { __walk: WalkState }).__walk);
const data = async (page: Page): Promise<Data> => (await state(page)).station.data ?? {};

async function open(
  page: Page,
  kind: string,
  baseURL: string | undefined,
): Promise<[number, number, number]> {
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  const fixture = new URL('/fixture/walk-fixture.gltf', baseURL ?? 'http://localhost:4174').href;
  await page.goto(`/Who-Did-It/walk/?glb=${fixture}&station=${kind}&level=1&seed=7&debug`);
  await expect.poll(async () => (await state(page)).station.phase).toBe('play');
  const s = await state(page);
  expect(s.station).toMatchObject({ kind, source: 'spawn' });
  return s.position!;
}

/** Waits (polling the page as fast as it answers) until `ok` holds of the view's data, or `ms` pass. */
async function until(page: Page, ok: (d: Data) => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await state(page);
    if (s.station.phase !== 'play') return false;
    if (ok(s.station.data ?? {})) return true;
  }
  return false;
}

const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}_${page.viewportSize()!.width}.png` });
};

/** The card is up, it says practice, the walker has not moved; Esc leaves and walking works again. */
async function finish(page: Page, start: [number, number, number], won: (d: Data) => boolean): Promise<void> {
  await expect.poll(async () => (await state(page)).station.phase, { timeout: 30_000 }).toBe('result');
  const done = (await state(page)).station;
  expect(done.won).toBe(won(done.data!));
  await expect(page.locator('.st-card')).toContainText('Practice: nothing is paid here.');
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
}

test('fishing: Space held to swing, let go over the shoal, strike and reel to a result', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const start = await open(page, 'fishing', baseURL);
  await expect(page.locator('.st-goal')).toContainText('Land a fish');
  const num = (d: Data, k: string): number => d[k] as number;
  const shots = new Set<string>();
  const snap = async (name: string) => {
    if (!shots.has(name)) await shot(page, name);
    shots.add(name);
  };
  while ((await state(page)).station.phase === 'play') {
    const d = await data(page);
    if (d.phase === 'idle') {
      await page.keyboard.down('Space');
      // The picture of the swing is taken at once: the release below waits for the ring to come round again.
      await snap('fishing_swing');
      let prev = 0;
      await until(
        page,
        (e) => {
          const mid = (num(e, 'shoalLo') + num(e, 'shoalHi')) / 2;
          const rising = num(e, 'power') > prev;
          prev = num(e, 'power');
          return (
            e.phase === 'swing' &&
            rising &&
            Math.abs(prev - mid) < (num(e, 'shoalHi') - num(e, 'shoalLo')) / 4
          );
        },
        6000,
      );
      await page.keyboard.up('Space');
    } else if (d.phase === 'wait' && !d.inShoal) {
      await page.keyboard.press('Space'); // dead water: pull the line in
    } else if (d.phase === 'wait') {
      if (await until(page, (e) => e.biting === true || e.phase !== 'wait', 12_000)) {
        if ((await data(page)).biting) await page.keyboard.press('Space');
      }
    } else if (d.phase === 'reel') {
      const ok = await until(
        page,
        (e) =>
          e.phase !== 'reel' ||
          (num(e, 'tension') >= num(e, 'bandLo') &&
            num(e, 'tension') <= num(e, 'bandLo') + 0.12 &&
            !e.running),
        5000,
      );
      if (ok && (await data(page)).phase === 'reel') {
        await page.keyboard.press('Space');
        if ((await data(page)).good === 2) await snap('fishing_reel');
        await page.waitForTimeout(80);
      }
    }
  }
  await finish(page, start, (d) => d.outcome === 'landed');
});

test('bell: Space pulled when the lit end turns teal rings the hour', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const start = await open(page, 'bell', baseURL);
  await expect(page.locator('.st-goal')).toContainText('Ring 6 strokes on the swing');
  let shotDone = false;
  while ((await state(page)).station.phase === 'play') {
    if (!(await until(page, (d) => d.onSwing === true, 8000))) break;
    await page.keyboard.press('Space');
    if (!shotDone) await shot(page, 'bell_pull');
    shotDone = true;
    await until(page, (d) => d.onSwing === false, 3000);
  }
  await finish(page, start, (d) => d.state === 'rung');
});

test('cipher: arrows turn the wheels to the word and Space sends it', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const start = await open(page, 'cipher', baseURL);
  await expect(page.locator('.st-goal')).toContainText('Send the word in clear');
  // The page deals the board from the same seed and level; the test reads the key from the same rule.
  const board = generateStation('cipher', 1, mulberry32(7), BALANCE.minigames.cipher as never);
  const key = (board.solution as { key: number[] }).key;
  // One wrong send first, to see the lamps go down.
  await page.keyboard.press('ArrowUp');
  if (key[0] === 1) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await data(page)).sends).toBe(1);
  await expect(page.locator('.st-line')).toContainText('Wrong');
  for (let w = 0; w < key.length; w++) {
    if (w > 0) await page.keyboard.press('ArrowRight');
    const at = Number(String((await data(page)).positions).split(',')[w]);
    const up = (((key[w]! - at) % 26) + 26) % 26;
    for (let i = 0; i < (up <= 13 ? up : 26 - up); i++)
      await page.keyboard.press(up <= 13 ? 'ArrowUp' : 'ArrowDown');
  }
  await expect.poll(async () => (await data(page)).positions).toBe(key.join(','));
  await shot(page, 'cipher_wheels');
  await page.keyboard.press('Space');
  await finish(page, start, (d) => d.solved === true);
});
