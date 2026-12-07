import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createParty } from './fixtures/party';

// GDD 3.35 (A620) on the ?mock=1 world feed: `?minigame=<kind>` opens a station kind's board without a server and
// judges the answer in place (a served kind is read by its own `outcome`, as the server would). Every kind is a game
// of its own, so nothing here assumes what a widget's controls are: a board is checked for what the dialog and the
// contract promise (its kind, its task line, its hint, a first control, a phone's width), then finished through the
// hook's `window.__wdiMinigame.solve()`, which answers it with the rule module's own `solve(solution)` record. One
// kind, the cipher, is also played by hand through its real controls, and so are nine more at the end of the file
// (A621), each on a named deal (`&seed=`) so the board is the same every run. SHARED FILE (docs/minigames/README.md 5).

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
async function openBoard(page: Page, kind: string, seed?: number) {
  await toWorld(page, `&minigame=${kind}${seed === undefined ? '' : `&seed=${seed}`}`);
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

// ---- The other kinds by hand (A621) ----
// Each is played through its widget's real controls on a named deal, reading only what the board says of itself
// (the `data-` figures on its status line, which a screen reader's line carries too), never the solution. The two
// that are a matter of frames (fishing, measure) are worked inside the page, a frame at a time, through the
// widget's own listeners: a hand outside the page is a frame or two late for a strike. A lost skill board is dealt
// again and not sent (GDD 3.35), so each of these ends only on the rule's `ok`.

/** The `data-` figures and the text of a status line. */
const figures = (page: Page, id: string): Promise<Record<string, string | undefined> & { text: string }> =>
  page.getByTestId(id).evaluate((el) => ({ ...(el as HTMLElement).dataset, text: el.textContent ?? '' }));

/** Waits, a frame at a time, until the status line `id` has `key` among `values`. */
const until = (page: Page, id: string, key: string, values: string[], timeout = 15_000) =>
  page.waitForFunction(
    ([testId, k, vs]) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${testId as string}"]`);
      return el !== null && (vs as string[]).includes(el.dataset[k as string] ?? '');
    },
    [id, key, values] as const,
    { polling: 'raf', timeout },
  );

/** Two frames on: a status line follows its board on the frame after a key. */
const settled = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

async function judgedOk(page: Page, board: ReturnType<Page['getByTestId']>) {
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
  await expect(board).toHaveCount(0);
}

test('dice by hand: a stake is laid with the throw, and standing ends the game', async ({ page }) => {
  const board = await openBoard(page, 'dice', 3);
  const stage = page.getByTestId('minigame-dice-stage');
  await expect(stage).toHaveAttribute('data-phase', 'stake');
  await expect(page.getByTestId('minigame-dice-stand')).toBeHidden();
  await page.getByTestId('minigame-dice-act').click();
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'step');
  await expect(stage).toHaveAttribute('data-phase', 'play');
  // The dice as they lie, the hand's name off the deck, the throws left and the house's throws.
  await expect(page.getByTestId('minigame-dice-status')).toHaveText(
    /^\d \d \d {2}(SET|RUN|PAIR|PIPS) {2}2\/2 {2}x2$/,
  );
  await page.getByTestId('minigame-dice-stand').click();
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
  await expect(page.getByTestId('minigame-dice-told')).not.toBeEmpty();
  await expect(board).toHaveAttribute('data-state', 'done');
  await expect(board).toHaveCount(0);
});

test('cards by hand: two cards are dealt for the stake, and standing turns the house', async ({ page }) => {
  // Seed 7 deals a natural, which is shown to the house by itself; seed 3 leaves the stand to the hand.
  const board = await openBoard(page, 'cards', 3);
  const stage = page.getByTestId('minigame-cards-stage');
  await page.getByTestId('minigame-cards-act').click();
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'step');
  await expect(stage).toHaveAttribute('data-cards', '2');
  expect(Number(await stage.getAttribute('data-total'))).toBeLessThan(21);
  await expect(page.getByTestId('minigame-cards-act')).toHaveText('Another card');
  await page.getByTestId('minigame-cards-stand').click();
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
  await expect(page.getByTestId('minigame-cards-told')).not.toBeEmpty();
  await expect(board).toHaveAttribute('data-state', 'done');
  await expect(board).toHaveCount(0);
});

test('bell by hand: Space is held on each swing until the hour is rung', async ({ page }) => {
  const board = await openBoard(page, 'bell', 7);
  const id = 'minigame-bell-count';
  for (let pull = 0; pull < 12; pull++) {
    const now = await figures(page, id).catch(() => null);
    if (now === null || now.state !== 'play') break;
    await until(page, id, 'swing', ['1']);
    await page.keyboard.down(' ');
    // A held pull lets itself go at the rope's end: the line changes when the stroke sounds.
    await page
      .waitForFunction(
        ([testId, was]) => document.querySelector(`[data-testid="${testId!}"]`)?.textContent !== was,
        [id, now.text] as const,
        { polling: 'raf', timeout: 5_000 },
      )
      .catch(() => undefined);
    await page.keyboard.up(' ');
  }
  await judgedOk(page, board);
});

test('safe by hand: the dial is turned by key until each wheel is felt, and turning back sets it', async ({
  page,
}) => {
  const board = await openBoard(page, 'safe', 7);
  const id = 'minigame-safe-mark';
  const key = (way: number) => page.keyboard.press(way > 0 ? 'ArrowRight' : 'ArrowLeft');
  let way = 1;
  for (let wheel = 0; wheel < 6; wheel++) {
    let now = await figures(page, id).catch(() => null);
    if (now === null || now.state !== 'play') break;
    // Sweep a mark at a time until the gate sits deep under the hand.
    for (let i = 0; i < 90 && !(now.feel === '2' && Number(now.way) === way); i++) {
      await key(way);
      await settled(page);
      now = await figures(page, id);
    }
    expect(now.feel, 'a gate is felt within two laps').toBe('2');
    const set = Number(now.set);
    // No stop is faster than a hand; then the first mark the other way is the stop.
    await page.waitForTimeout(350);
    way = -way;
    await key(way);
    await settled(page).catch(() => undefined);
    const after = await figures(page, id).catch(() => null);
    if (after !== null && after.state === 'play') expect(Number(after.set)).toBe(set + 1);
  }
  await judgedOk(page, board);
});

test('knead by hand: each push is let go in its window and folded back the other way', async ({ page }) => {
  const board = await openBoard(page, 'knead', 7);
  const id = 'minigame-knead-status';
  const KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
  for (let stroke = 0; stroke < 16; stroke++) {
    const now = await figures(page, id).catch(() => null);
    if (now === null || now.phase !== 'push') break;
    await page.keyboard.down(' ');
    await until(page, id, 'ready', ['1']);
    await page.keyboard.up(' ');
    await until(page, id, 'phase', ['fold', 'push', 'kneaded']).catch(() => undefined);
    const held = await figures(page, id).catch(() => null);
    if (held?.phase !== 'fold') continue;
    await expect(page.getByTestId(id)).toContainText('Fold it back over.');
    await page.keyboard.press(KEYS[(Number(held.side) + 2) % 4]!);
    await until(page, id, 'phase', ['push', 'kneaded']).catch(() => undefined);
  }
  await judgedOk(page, board);
});

test('peel by hand: the loaves go in together and each comes out in its band', async ({ page }) => {
  const board = await openBoard(page, 'peel', 7);
  // The peel is played inside the page, a frame at a time, through the widget's own key listeners, like fishing and
  // measure below: a hand outside the page pays a frame or more per key, and on a slow runner the walk to a place
  // (up to five keys) outlasts the baked band. Each frame reads only the status line's figures and acts at most
  // once, then lets two frames pass so the line shows what the key did (a move the peel refused inside its gap
  // leaves the board as it was, and is tried again).
  const played = await page.evaluate(
    () =>
      new Promise<{ end: string; allIn: boolean }>((resolve) => {
        const st = document.querySelector<HTMLElement>('[data-testid="minigame-peel-status"]')!;
        const key = (k: string) =>
          window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        const select = (slot: number, places: number) => {
          for (let i = 0; i < places; i++) key('ArrowLeft');
          for (let i = 0; i < slot; i++) key('ArrowRight');
        };
        let allIn = false;
        let hold = 0;
        const frame = () => {
          // The last loaf wins the board, and the dialog takes the status line away soon after.
          if (!st.isConnected) return resolve({ end: 'gone', allIn });
          const d = st.dataset;
          if (d.phase !== 'play') return resolve({ end: d.phase ?? 'gone', allIn });
          if (hold > 0) {
            hold -= 1;
            return void requestAnimationFrame(frame);
          }
          const states = (d.states ?? '').split(',');
          if (Number(d.bench) === 0 && !states.includes('empty')) allIn = true;
          const baked = states.indexOf('baked');
          const empty = states.indexOf('empty');
          if (baked >= 0) {
            // A loaf in its band comes out at once.
            select(baked, states.length);
            key('ArrowDown');
            hold = 2;
          } else if (Number(d.bench) > 0 && empty >= 0) {
            // Every loaf goes in, a breath apart (the peel does one thing at a time).
            select(empty, states.length);
            key('ArrowUp');
            hold = 2;
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
  expect(played.allIn).toBe(true);
  expect(['gone', 'baked']).toContain(played.end);
  await judgedOk(page, board);
});

test('rake by hand: the bed is swept flat at the level, then each billet is let go on the glow', async ({
  page,
}) => {
  const board = await openBoard(page, 'rake', 7);
  const id = 'minigame-rake-status';
  await expect(page.getByTestId(id)).toHaveText('Rake the bed flat.');
  const heaps = ((await figures(page, id)).heaps ?? '').split(',').map(Number);
  const level = heaps.reduce((a, x) => a + x, 0) / heaps.length;
  // The head comes down to the level (a key lowers it 0.03), then sweeps to the far end and back.
  for (let i = 0; i < Math.round((1 - level) / 0.03); i++) await page.keyboard.press('ArrowDown');
  // Once the bed lies flat the same keys carry the billet, so the sweep stops on the stroke that levels it.
  const span = heaps.length - 1;
  for (let i = 0; i < 8 * span && (await figures(page, id)).phase === 'rake'; i++) {
    await page.keyboard.press(i % (2 * span) < span ? 'ArrowRight' : 'ArrowLeft');
    await settled(page);
  }
  await until(page, id, 'phase', ['set']);
  await expect(page.getByTestId(id)).toHaveText('0 of 3 set, 2 to spare');
  // The billet hangs over the middle of the bed: it is let go while the glow lies under it.
  for (let drop = 0; drop < 5; drop++) {
    const now = await figures(page, id).catch(() => null);
    if (now === null || now.phase !== 'set') break;
    await page.waitForFunction(
      (testId) => {
        const glow = Number(document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.dataset.glow);
        return glow > 0.3 && glow < 0.45;
      },
      id,
      { polling: 'raf', timeout: 10_000 },
    );
    await page.keyboard.press(' ');
    await page.waitForTimeout(450);
  }
  await judgedOk(page, board);
});

test('fishing by hand: a cast at the shoal, a strike on the bite, and the reel kept in the band', async ({
  page,
}) => {
  const board = await openBoard(page, 'fishing', 7);
  const outcome = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const st = document.querySelector<HTMLElement>('[data-testid="minigame-fishing-status"]')!;
        const key = (type: string) =>
          window.dispatchEvent(new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }));
        const frame = () => {
          const d = st.dataset;
          if (!st.isConnected || d.outcome !== 'play') return resolve(d.outcome ?? 'gone');
          const [lo, hi] = (d.shoal ?? '').split(',').map(Number) as [number, number];
          const [bandLo, bandHi] = (d.band ?? '').split(',').map(Number) as [number, number];
          const power = Number(d.power);
          const tension = Number(d.tension);
          if (d.phase === 'idle') key('keydown');
          else if (d.phase === 'swing') {
            if (power >= lo + 0.02 && power <= hi - 0.02) key('keyup');
          } else if (d.phase === 'wait') {
            if (d.bite === 'true') {
              key('keydown');
              key('keyup');
            }
          } else if (tension >= bandLo && tension <= bandHi) {
            key('keydown');
            key('keyup');
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
  expect(outcome).toBe('landed');
  await judgedOk(page, board);
});

test('measure by hand: each line is taken down, weighed, poured level and tipped in', async ({ page }) => {
  const board = await openBoard(page, 'measure', 7);
  const outcome = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const q = (name: string) =>
          document.querySelector<HTMLElement>(`[data-testid="minigame-measure-${name}"]`);
        const st = q('status')!;
        const weights = [...document.querySelectorAll('[data-testid^="minigame-measure-weight-"]')].map((b) =>
          parseInt(b.textContent ?? '', 10),
        );
        const key = (type: string, k: string) =>
          window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
        // The fewest weights that stand for a measure: 1 the left pan, 2 the right pan beside the powder.
        const placesFor = (drams: number): number[] => {
          let best: number[] | null = null;
          for (let code = 0; code < 3 ** weights.length; code++) {
            const places = weights.map((_, i) => Math.floor(code / 3 ** i) % 3);
            const net = weights.reduce((a, w, i) => a + (places[i] === 1 ? w : places[i] === 2 ? -w : 0), 0);
            if (net !== drams) continue;
            if (!best || places.filter(Boolean).length < best.filter(Boolean).length) best = places;
          }
          return best ?? [];
        };
        const placeOf = (i: number): number => {
          const label = q(`weight-${i}`)?.textContent ?? '';
          return label.includes('left') ? 1 : label.includes('right') ? 2 : 0;
        };
        let pouring = false;
        const frame = () => {
          const d = st.dataset;
          if (!st.isConnected || d.outcome !== 'play') return resolve(d.outcome ?? 'gone');
          const [jar, drams] = (d.need ?? '').split(':').map(Number) as [number, number];
          const off = Number(d.off);
          if (pouring) {
            if (off >= -0.02) {
              key('keyup', ' ');
              pouring = false;
            }
          } else if (Number(d.poured) > 0 && off > 0.04) key('keydown', 'Backspace');
          else if (d.level === 'true') key('keydown', 'Enter');
          else if (Number(d.jar) !== jar) key('keydown', 'ArrowRight');
          else {
            const places = placesFor(drams);
            const i = places.findIndex((place, k) => placeOf(k) !== place);
            if (i >= 0) key('keydown', String(i + 1));
            else {
              key('keydown', ' ');
              pouring = true;
            }
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
  expect(outcome).toBe('mixed');
  await judgedOk(page, board);
});

test('a lost skill board is dealt again and not sent, and the same board can still be won', async ({
  page,
}) => {
  const board = await openBoard(page, 'knead', 7);
  const id = 'minigame-knead-status';
  // Rushed pushes tear the dough: one tear more than the board forgives loses it.
  for (let i = 0; i < 6 && (await figures(page, id)).phase !== 'torn'; i++) {
    await page.keyboard.down('Enter');
    await page.waitForTimeout(40);
    await page.keyboard.up('Enter');
    await settled(page);
  }
  await expect(page.getByTestId(id)).toHaveText('It has torn through.');
  await expect(board).toHaveAttribute('data-state', 'again');
  await expect(page.getByTestId('minigame-status')).toHaveText('Spoiled. From the top.');
  // Nothing was judged, and the board comes back whole.
  await expect(board).toHaveAttribute('data-state', 'play');
  expect(await page.getByTestId('m5b').getAttribute('data-minigame')).toBeNull();
  await expect(page.getByTestId(id)).toHaveText('0 of 6 folded');
  expect(await solve(page)).toBe(true);
  await judgedOk(page, board);
});

test('well by hand: the coin is paid at the drop, and the band is named only when the needle rests', async ({
  page,
}) => {
  const board = await openBoard(page, 'well', 7);
  const stage = page.getByTestId('minigame-well-board');
  await expect(page.getByTestId('minigame-well-band-luck')).toHaveText('10% Luck');
  await page.getByTestId('minigame-well-act').click();
  // The record is read at once; the dialog keeps the word back while the needle swings.
  await expect(page.getByTestId('m5b')).toHaveAttribute('data-minigame', 'ok');
  await expect(board).toHaveAttribute('data-state', 'play');
  await expect(page.getByTestId('minigame-well-told')).toBeEmpty();
  expect(await stage.getAttribute('data-band')).toBeNull();
  await expect(stage).toHaveAttribute('data-phase', 'rest');
  await expect(stage).toHaveAttribute('data-band', /^(luck|coinBack|rareItem|nothing|loitering)$/);
  await expect(page.getByTestId('minigame-well-told')).not.toBeEmpty();
  await expect(board).toHaveAttribute('data-state', 'done');
  await expect(board).toHaveCount(0);
});
