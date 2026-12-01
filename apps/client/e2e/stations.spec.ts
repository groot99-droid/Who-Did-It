import { expect, test, type Page } from '@playwright/test';
import { createParty } from './fixtures/party';

// GDD 3.35 (A620) on the ?mock=1 world feed: `?minigame=<kind>` opens a station kind's board without a server and
// judges the answer in place (a served kind is read by its own `outcome`, as the server would). Phase 1 ships each
// kind as its title and one control; a kind's builder hands the coordinator the steps that replace the one click.
// SHARED FILE (docs/minigames/README.md 5).

const SKILL = ['darts', 'knead', 'rake', 'peel', 'fishing', 'measure', 'bell', 'safe', 'cipher'] as const;
const SERVED = ['dice', 'cards', 'well'] as const;

async function toWorld(page: Page, query: string) {
  await page.goto(`/Who-Did-It/?mock=1${query}`);
  await createParty(page, 'Hana');
  await expect(page.getByTestId('player-list')).toContainText('Hana');
  await page.getByTestId('start').click();
  await page.getByTestId('confirm-start').click();
  await page.getByTestId('ready').click();
  await expect(page.getByTestId('hud-clock')).toBeVisible();
}

for (const kind of SKILL)
  test(`${kind}: the board opens, its one control answers it and the rule accepts the record`, async ({
    page,
  }) => {
    await toWorld(page, `&minigame=${kind}`);
    const board = page.getByTestId('minigame');
    await expect(board).toHaveAttribute('data-kind', kind);
    await expect(page.getByTestId('minigame-task')).not.toBeEmpty();
    await expect(page.getByTestId(`minigame-${kind}-hint`)).toBeVisible();
    await page.getByTestId(`minigame-${kind}-act`).click();
    await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
    await expect(board).toHaveCount(0);
  });

for (const kind of SERVED)
  test(`${kind}: the record is read to its end and the board closes on the last word`, async ({ page }) => {
    await toWorld(page, `&minigame=${kind}`);
    const board = page.getByTestId('minigame');
    await expect(board).toHaveAttribute('data-kind', kind);
    // A wager and the well have no Done control.
    await expect(page.getByTestId('minigame-assist')).toBeHidden();
    await page.getByTestId(`minigame-${kind}-act`).click();
    await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
    await expect(board).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId(`minigame-${kind}-told`)).not.toBeEmpty();
    await expect(board).toHaveCount(0);
  });

test('a station board fits a phone held upright', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toWorld(page, '&minigame=dice');
  const box = await page.getByTestId('minigame-dice-act').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
});
