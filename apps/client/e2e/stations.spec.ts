import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createParty } from './fixtures/party';

// GDD 3.35 (A620) on the ?mock=1 world feed: `?minigame=<kind>` opens a station kind's board without a server and
// judges the answer in place (a served kind is read by its own `outcome`, as the server would). Every kind is a game
// of its own, so nothing here assumes what a widget's controls are: a board is checked for what the dialog and the
// contract promise (its kind, its task line, its hint, a first control, a phone's width), then finished through the
// hook's `window.__wdiMinigame.solve()`, which answers it with the rule module's own `solve(solution)` record. One
// kind, the cipher, is also played by hand through its real controls. SHARED FILE (docs/minigames/README.md 5).

const SKILL = ['darts', 'knead', 'rake', 'peel', 'fishing', 'measure', 'bell', 'safe', 'cipher'] as const;
const SERVED = ['dice', 'cards', 'well'] as const;
const PHONE = { width: 390, height: 844 };

async function toWorld(page: Page, query: string) {
  await page.goto(`/Who-Did-It/?mock=1${query}`);
  await createParty(page, 'Hana');
  await expect(page.getByTestId('player-list')).toContainText('Hana');
  await page.getByTestId('start').click();
  await page.getByTestId('confirm-start').click();
  await page.getByTestId('ready').click();
  await expect(page.getByTestId('hud-clock')).toBeVisible();
}

/** The kind's board, open: its kind on the dialog, the task line and the widget's hint to read. */
async function openBoard(page: Page, kind: string) {
  await toWorld(page, `&minigame=${kind}`);
  const board = page.getByTestId('minigame');
  await expect(board).toHaveAttribute('data-kind', kind);
  await expect(page.getByTestId('minigame-task')).toBeVisible();
  await expect(page.getByTestId('minigame-task')).not.toBeEmpty();
  await expect(page.getByTestId(`minigame-${kind}-hint`)).toBeVisible();
  await expect(page.getByTestId(`minigame-${kind}-hint`)).not.toBeEmpty();
  return board;
}

/** Answers the open board with the rule's own right record (the dev hook, M5bLayer.ts); false when none was open. */
const solve = (page: Page) =>
  page.evaluate(() => (window as unknown as { __wdiMinigame: { solve(): boolean } }).__wdiMinigame.solve());

for (const kind of SKILL)
  test(`${kind}: the board opens and the rule accepts its own record`, async ({ page }) => {
    const board = await openBoard(page, kind);
    expect(await solve(page)).toBe(true);
    await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
    await expect(board).toHaveCount(0);
  });

for (const kind of SERVED)
  test(`${kind}: the record is read to its end and the board closes on the last word`, async ({ page }) => {
    const board = await openBoard(page, kind);
    // A wager and the well have no Done control.
    await expect(page.getByTestId('minigame-assist')).toBeHidden();
    expect(await solve(page)).toBe(true);
    await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
    await expect(board).toHaveAttribute('data-state', 'done');
    await expect(board).toHaveCount(0);
  });

for (const kind of [...SERVED, ...SKILL])
  test(`${kind}: the board fits a phone held upright`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openBoard(page, kind);
    // The page does not scroll sideways, and the widget's slot and its first control sit inside the phone's width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
    for (const id of ['minigame-stage', `minigame-${kind}-hint`, `minigame-${kind}-act`]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box!.x, id).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, id).toBeLessThanOrEqual(PHONE.width);
    }
    // Step away is always in reach: the dialog's head is on the screen whatever the widget's height.
    await expect(page.getByTestId('minigame-cancel')).toBeInViewport();
  });

// The cipher by hand (view/minigames/cipher.ts): the arrow keys pick and turn a wheel, the key sends. The run reads
// only what the board says of itself (`minigame-cipher-status`: the tape, what it reads, the wheels, the sends left)
// and knows what an operator knows, the words a wire may carry; it never reads the board's seed or its solution.
const A = 'A'.charCodeAt(0);
const WORDS: string[] = (
  JSON.parse(
    readFileSync(new URL('../../../packages/content/data/balance.json', import.meta.url), 'utf8'),
  ) as { minigames: { cipher: { words: string[] } } }
).minigames.cipher.words;

interface Wire {
  tape: string;
  read: string;
  wheels: number[];
  left: number;
}

async function wire(page: Page): Promise<Wire> {
  const text = (await page.getByTestId('minigame-cipher-status').textContent()) ?? '';
  const m = /^([A-Z]+) > ([A-Z]+)\s+\[([\d ]+)\]\s+(\d+)\/\d+$/.exec(text.trim());
  expect(m, `the status line reads as a wire: ${text}`).not.toBeNull();
  return { tape: m![1]!, read: m![2]!, wheels: m![3]!.split(' ').map(Number), left: Number(m![4]) };
}

/** Where each wheel must stand for the tape to read `word`, or null when no setting of the wheels reads it. */
function wheelsFor(tape: string, word: string, wheels: number): number[] | null {
  if (word.length !== tape.length) return null;
  const key: number[] = [];
  for (let i = 0; i < tape.length; i++) {
    const turn = (tape.charCodeAt(i) - word.charCodeAt(i) + 26) % 26;
    const w = i % wheels;
    if (key[w] === undefined) key[w] = turn;
    else if (key[w] !== turn) return null;
  }
  return key.length === wheels ? key : null;
}

test('cipher: the wheels are turned by hand until the wire reads a word, and the key sends it', async ({
  page,
}) => {
  const board = await openBoard(page, 'cipher');
  const status = page.getByTestId('minigame-cipher-status');
  await expect(status).toHaveAttribute('data-state', 'open');
  const first = await wire(page);
  expect(first.tape).toMatch(new RegExp(`^[A-Z]{${first.tape.length}}$`));
  expect(first.read.charCodeAt(0)).toBeGreaterThanOrEqual(A);
  const settings = WORDS.map((word) => ({
    word,
    key: wheelsFor(first.tape, word, first.wheels.length),
  })).filter((s): s is { word: string; key: number[] } => s.key !== null);
  expect(settings.length, 'a word of the list reads off the tape').toBeGreaterThan(0);
  expect(settings.length, 'no more readings than sends').toBeLessThanOrEqual(first.left);

  for (const { word, key } of settings) {
    for (let w = 0; w < key.length; w++) {
      // Left to the first wheel, right to this one, then up a place at a time until it stands where the word needs.
      for (let i = 0; i < key.length; i++) await page.keyboard.press('ArrowLeft');
      for (let i = 0; i < w; i++) await page.keyboard.press('ArrowRight');
      const turns = (key[w]! - (await wire(page)).wheels[w]! + 26) % 26;
      for (let i = 0; i < turns; i++) await page.keyboard.press('ArrowUp');
    }
    // A wheel an earlier send proved right no longer turns: a word that needs it elsewhere is not the word.
    if ((await wire(page)).read !== word) continue;
    await page.getByTestId('minigame-cipher-act').click();
    if ((await status.getAttribute('data-state')) === 'clear') break;
  }
  await expect(status).toHaveAttribute('data-state', 'clear');
  // The board holds its last marks a moment, then sends the record of the sends; the rule replays it.
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
  await expect(board).toHaveCount(0);
});
