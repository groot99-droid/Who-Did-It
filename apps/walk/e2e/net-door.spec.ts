import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// R13.4 piece j (docs/round13/walk-match.md): a seat walks to the nearest open door and goes through it. The route
// is found on the scene's nav bitmap, the one the server's collision reads (`<scene>.nav.json`, gates included), the keys walk it, and the server moves the seat.
const FIXTURE = readFileSync(fileURLToPath(new URL('../test/fixtures/walk-fixture.gltf', import.meta.url)));
const FIXTURE_URL = 'http://localhost:4174/fixture/walk-fixture.gltf';
const TILE = 64;

interface Pose {
  sceneId: string;
  x: number;
  y: number;
}
interface NavJson {
  solid: string[];
  gates: Array<{ minProfile: string; x: number; y: number; w: number; h: number }>;
}
interface SceneJson {
  portals: Array<{ id: string; x: number; y: number; kind: string; minProfile: string }>;
}

// A walk left open on the worker's browser keeps drawing and keeps its seat in a match: close it after the test.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

const seatPose = (page: Page): Promise<Pose | null> =>
  page.evaluate(() => (window as unknown as { __walk: { seatPose: Pose | null } }).__walk.seatPose);

const readJson = <T>(file: string): T =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../packages/content/data/scenes/${file}`, import.meta.url)),
      'utf8',
    ),
  ) as T;

const sceneJson = (id: string): SceneJson => readJson<SceneJson>(`${id}.json`);
const navJson = (id: string): NavJson => readJson<NavJson>(`${id}.nav.json`);

/** The tiles from `from` to the nearest tile beside an open door, on the server's nav bitmap at the small profile. */
function routeToDoor(
  scene: SceneJson,
  nav: NavJson,
  from: [number, number],
): { path: Array<[number, number]>; door: string } {
  // A gate that needs a larger party than four stands closed (`NavGrid`).
  const gated = (x: number, y: number) =>
    nav.gates.some((g) => g.minProfile !== 'small' && x >= g.x && x < g.x + g.w && y >= g.y && y < g.y + g.h);
  const solid = (x: number, y: number) => nav.solid[y]?.[x] !== '0' || gated(x, y);
  // A party of four is the small profile: a door that needs more stays boarded.
  const doors = scene.portals.filter((p) => p.kind === 'door' && p.minProfile === 'small');
  const doorBeside = (x: number, y: number) => doors.find((d) => Math.abs(d.x - x) + Math.abs(d.y - y) === 1);
  const key = (t: [number, number]) => t.join(',');
  const prev = new Map<string, [number, number] | null>([[key(from), null]]);
  const queue: Array<[number, number]> = [from];
  while (queue.length > 0) {
    const at = queue.shift()!;
    const door = doorBeside(...at);
    if (door) {
      const path: Array<[number, number]> = [];
      for (let t: [number, number] | null = at; t; t = prev.get(key(t)) ?? null) path.unshift(t);
      return { path, door: door.id };
    }
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const n: [number, number] = [at[0] + dx, at[1] + dy];
      if (solid(...n) || prev.has(key(n))) continue;
      prev.set(key(n), at);
      queue.push(n);
    }
  }
  throw new Error(`no open door can be reached from ${from.join(',')} (visited ${prev.size})`);
}

/** Holds the key toward a point (at yaw 0: W north, D east) until the seat stands within `near` pixels of it. */
async function walkTo(page: Page, x: number, y: number, near: number): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const at = (await seatPose(page))!;
    const dx = x - at.x;
    const dy = y - at.y;
    if (Math.hypot(dx, dy) < near) return;
    const k = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'KeyD' : 'KeyA') : dy > 0 ? 'KeyS' : 'KeyW';
    await page.keyboard.down(k);
    await page.waitForTimeout(Math.min(400, 6 * Math.max(Math.abs(dx), Math.abs(dy))));
    await page.keyboard.up(k);
    await page.waitForTimeout(150);
  }
  throw new Error(`could not reach ${x},${y}`);
}

test('a seat walks through a door', async ({ browser }, info) => {
  test.skip(info.project.name !== 'laptop', 'desktop first (A631); one viewport is enough');
  test.setTimeout(180_000);

  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await page.route('**/fixture/walk-fixture.gltf', (route) =>
    route.fulfill({ body: FIXTURE, contentType: 'model/gltf+json' }),
  );
  await page.goto(`/Who-Did-It/walk/?glb=${encodeURIComponent(FIXTURE_URL)}&debug#/play`);
  await page.fill('.wdi-lobby__name', 'Ada');
  await page.click('text=Create a party');
  await expect(page.getByTestId('party-code')).toHaveText(/^Party /);
  const start = page.locator('.wdi-lobby__start');
  for (let i = 0; i < 8 && (await start.isDisabled()); i++) {
    const seats = await page.locator('.wdi-lobby__seats li').count();
    await page.click('text=Add NPC');
    await expect(page.locator('.wdi-lobby__seats li')).not.toHaveCount(seats);
  }
  await start.click();
  const card = page.getByTestId('role-card');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.locator('button').click();
  await expect(page.getByTestId('banner')).toHaveText(/^(Morning|Day 1) · /, { timeout: 60_000 });
  await expect.poll(() => seatPose(page), { timeout: 30_000 }).not.toBeNull();

  const from = (await seatPose(page))!;
  const { path, door } = routeToDoor(sceneJson(from.sceneId), navJson(from.sceneId), [
    Math.floor(from.x / TILE),
    Math.floor(from.y / TILE),
  ]);
  await page.locator('#view').focus();
  for (const [tx, ty] of path.slice(1)) await walkTo(page, (tx + 0.5) * TILE, (ty + 0.5) * TILE, 20);

  await expect(page.getByTestId('prompt')).toHaveText('E · Go through');
  await page.keyboard.press('KeyE');
  await expect.poll(async () => (await seatPose(page))?.sceneId, { timeout: 10_000 }).not.toBe(from.sceneId);
  expect(door).toMatch(/\./);
});
