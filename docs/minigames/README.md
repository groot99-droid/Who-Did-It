# Station games: the builder's contract

> Phase 1 of DECISIONS A620 wired twelve new mini-game kinds through every shared file and left each as a one-step
> placeholder. This file is the contract for the agent that builds one kind. The rules and numbers are `GDD.md` 3.35
> and `balance.json` `minigames.<kind>`; this file restates none of them.

> **Since A621 (the integration pass)** all twelve kinds are real games. What changed for a later builder: a widget
> holds no line of its own (every line is in `ui/copy/minigames.ts` and `UI.md` 14.64); it imports its rule's replay
> and maths from `@wdi/shared/rules` and repeats none of it; a skill widget may export `lost()` (the dialog deals a
> lost board again and sends nothing, unless the row is one round) and a served one `endHoldMs()` (the dialog keeps
> its last line back that long); `?minigame=<kind>&seed=<n>` names the deal; a kind's tuning numbers are in
> `balance.json`, never constants of its rule file.

> **Since A622** darts, knead, rake, peel and bell were rebuilt after the owner played them (a clear goal and a live
> readout on the board, no hurry unless timing is the game, difficulty that changes what the player meets). Each
> widget's status line carries its figures as `data-` attributes (named in `e2e/stations.spec.ts`, which plays all five
> by hand); the four-file rule of section 1 still holds, and the dialog now takes pointer events (`.wdi-m5b__modal` in
> `ui/styles.css`), which a canvas needs to hear a mouse or a touch. A hand-driven spec puts the world's Phaser loop to
> sleep first (`openLive`), or the widget's own frame runs about once a second on software WebGL.

## 1. What you own

For your kind `<kind>` you edit **four files and nothing else**:

| File | What it is |
|---|---|
| `packages/shared/src/rules/minigames/<kind>.ts` | the rule, pure: the board, the check, the outcome |
| `packages/shared/test/minigames/<kind>.test.ts` | its tests |
| `apps/client/src/view/minigames/<kind>.ts` | the widget |
| `apps/client/src/view/minigames/<kind>.test.ts` | its tests |

Everything else is shared and already wired for your kind: the protocol enum, `rules/minigames.ts`, the registries
(`rules/minigames/index.ts`, `view/minigames/registry.ts`), `bases.ts` and `util.ts`, the zod and `balance.json`, the
`stations` rows, the interactions and the scene props, the server (`sim/stations/Stations.ts`), the dialog, the
prompt, the copy (`ui/copy/minigames.ts`, `ui/copy/stations.ts`), `UI.md` 14.64, the two contract tests
(`packages/shared/test/minigameKinds.test.ts`, `view/minigames/stationWidgets.test.ts`) and the shared fixture
`packages/shared/test/stationBases.ts`. **If you need a change in any of them** (a balance number, a copy line, a
field on `minigameEnd`, a reward) ask the coordinator and keep working against what is there. Do not commit, push,
stash or switch branch. Do not edit another kind's files or any existing test.

## 2. The rule module

The exports keep their names and signatures; the `Public`, `Solution` and `Answer` types are yours to reshape.

```ts
import type { <Kind>Bases } from './bases';
import { type KindBoard, type Rng } from './util';

export interface <Kind>Public {}    // what the seat's client is sent: the board it draws
export type <Kind>Solution = ...;   // what the server keeps and `check` judges against
export interface <Kind>Answer {}    // the record of play

export function generate(difficulty: number, rng: Rng, b: <Kind>Bases): KindBoard<<Kind>Public, <Kind>Solution>;
export function check(s: <Kind>Solution, answer: unknown): boolean;
export function solve(s: <Kind>Solution): <Kind>Answer;
```

- `generate` draws only from `rng` (the server's stream for your kind, keyed by seat) and reads only `b` and
  `difficulty` (1 to 5; `extraSteps(difficulty)` of `util.ts` is the house rule: one step more per two levels above 1).
  The same rng gives the same board. Everything in `public` must survive `JSON.stringify`.
- `check` replays the record against the solution. It must refuse `null`, `{}`, a bare `{done: true}`, `{assist:
  true}`, an empty record, a record of another board and a list longer than `MAX_LIST`; it must never throw on a
  hostile payload. Times in a record are seconds since the board opened; `ascending`, `inBand`, `numList`, `intList`
  are in `util.ts`. Where a station row sets `boardS`, the server refuses an answer that arrives after it; your
  kind's `timeLimitS` is yours to put on the board and to hold a record's times to.
- `solve` returns a right record for a board. The contract tests, the server tests and the dev hook use it.

### The served kinds: `dice`, `cards`, `well`

These three also export

```ts
export function outcome(s: <Kind>Solution, moves: readonly number[]): ServedStep | null;
// ServedStep = { done: boolean; reveal: unknown; payoutMult: number }
```

- The answer is `{ moves: number[] }`, whole numbers. For `dice` and `cards` **`moves[0]` is the index of the stake**
  in `stakes`; the server takes that stake from the purse when the first move arrives, before it sends anything back.
- `outcome` must be a pure function of `(solution, moves)`. The server calls it with each longer record and only
  accepts a record that extends the last one, so a move can never be taken back. Return `null` for a record that is
  not a play of this board, `{done: false, reveal, payoutMult: 0}` for a step (`reveal` is what the record has turned
  up so far, and is sent to the seat), and `{done: true, reveal, payoutMult}` at the end. `payoutMult` is a multiple
  of the stake: 0 a loss, 1 a tie. The server caps it at `maxPayoutMult`.
- **Nothing hidden may be in `public` or in a `reveal` before the record has earned it.** The contract test checks
  that `public` is the same for every seed.
- `check(s, answer)` is "a finished play of this board", won or lost.
- `well`: the rule is the owner's and is complete (`well.ts`); do not change the bands, the price or the roll. Your
  work is the widget.

## 3. The widget

```ts
export const <kind>Game: MiniGameFactory = (host) => ({ answer, destroy, reveal? });
```

`host` (`view/minigames/registry.ts`): `root` (your slot in the dialog), `pub` (the server's `public`, cast to your
`Public` type), `skin` (`{station, pieces}` from the `stations` row: draw the station, never a fixed noun), `onDone()`,
and for a served kind `submit(answer)`.

- **Skill kinds.** Build the board from `host.pub`. Keep a model class (as `tap.ts` does) that records what the player
  did; when the model is done call `host.onDone()` once. The dialog then calls your `answer()`, sends it and closes.
  The Done control and "Step away" are the dialog's.
- **Served kinds.** Call `host.submit({moves})` with the record so far. The server's word arrives through your
  `reveal(end)` (`MiniGameEnd`: `done`, `won`, `reveal`, `scrip`, `items`, `line`). Show only what a reveal has told
  you. After a `done` reveal the dialog shows the last line and closes itself; do not call `onDone`.
- Drawing: `draw.ts` gives the stage (`createStage`, 160 by 100 art pixels, scaled with `nearest`), `box`, `COLORS`,
  `loop`. There is no mini-game atlas: draw labelled greyboxes as the six older widgets do.

The rules every widget keeps (`docs/round8/stations.md` 2):

1. Every action is a queued command the server consumes in `step()`: you only ever call `onDone` or `submit`.
2. Every outcome is rolled server-side on its own stream. A widget never rolls anything that matters.
3. No reward, record or line reveals a role, a cover or a private view.
4. Reduced motion is respected (`prefers-reduced-motion`: no spin, a settle), and the widget works by touch at
   1280x720 and on a phone: drag, scrub and tap, never hover or a right click; `touch-action: none` on what is dragged;
   `pointercancel` handled; full-size touch targets; the night theme as the older widgets.
5. The answer is a replayable record, never a bare "done".
6. Test ids: keep `minigame-<kind>-hint` and `minigame-<kind>-act` (the first control); add `minigame-<kind>-<name>`.

## 4. Numbers and copy you can use

Your numbers are `balance.json` `minigames.<kind>`, typed in `packages/shared/src/rules/minigames/bases.ts` (every
field is described there) and listed in GDD 3.35. In the rule they arrive as `b`; in the widget read
`balance.minigames.<kind>` or, better, put what the widget needs into `public`. In shared tests use
`TEST_STATION_BASES.<kind>` (`packages/shared/test/stationBases.ts`).

Copy: `minigame.<kind>.hint` and `minigame.<kind>.act` exist (`ui/copy/minigames.ts`; served kinds also have `.won`
and `.lost`), with `{station}` and `{piece}` filled from the skin (`{stake}` or `{price}` for the served kinds). A new
line is asked of the coordinator, who adds it there and in `UI.md` 14.64 (the deck test checks the two agree). No
line may contain the words the skin test bans (a fixed station noun of the older widgets).

Where your kind is played, what it pays and its limits are the `stations` rows of `minigames.json` (GDD 3.35's
table). They are not yours to edit.

## 5. Running it

- **In a browser, no server:** `pnpm --filter @wdi/client dev`, then `/Who-Did-It/?mock=1&minigame=<kind>`; start the
  party as the e2e does. The board opens at once and the hook judges the answer in place: the layer's root gets
  `data-minigame="ok"` or `"wrong"` (`"step"` for a served kind's step), and a served kind is answered by its own
  `outcome`, as the server would. Under the same flag, and only there, `window.__wdiMinigame.solve()` answers the
  open board with your `solve(solution)` record (a served kind's moves one at a time through `outcome`): the specs
  finish every board with it, so your `solve` must stay a right record whose every prefix `outcome` reads.
- **Unit tests:** `pnpm --filter @wdi/shared test` and `pnpm --filter @wdi/client test` (or `npx vitest run <file>`
  in the package). Both contract tests must stay green untouched.
- **The server path** is covered for every row by `apps/server/test/stations.test.ts`, which answers a board with
  your `solve`. Run `pnpm --filter @wdi/server exec vitest run test/stations.test.ts` after changing your rule.
- **e2e:** the pattern is `apps/client/e2e/m5b.spec.ts` ("opens a mini-game board and judges the answer") and
  `screens.spec.ts` (the lock-pick at 390x844 with touch and at 1280x720). The coordinator owns the spec files; hand
  it the steps for your kind. Chromium is pre-installed; never run `playwright install`; pass `--trace off`.
- Before you hand back: `pnpm lint && pnpm typecheck && pnpm test`.

## 6. The kinds

| Kind | Mode | Rule and test | Widget and test | The game to build |
|---|---|---|---|---|
| `dice` | wager | `rules/minigames/dice.ts` | `view/minigames/dice.ts` | throw `dice` dice against the house; hold and throw again up to `rerolls` times; `payoutBig` for the best hand |
| `cards` | wager | `cards.ts` | `cards.ts` | twenty-one: hit or stand to `target`, the house stands at `dealerStandsAt`, a natural pays `payoutBig` |
| `darts` | skill | `darts.ts` | `darts.ts` | aim anywhere, hold Steady to calm the hand's shake (one breath tank), let `throws` darts go; reach `targetScore` |
| `well` | luck | `well.ts` (complete) | `well.ts` | the coin, the needle's spin over the five bands, the settle |
| `knead` | skill | `knead.ts` | `knead.ts` | no clock: hold a ring and let go in the cycle's green zone, fold the way shown; smoothness 0 to 100; `spoilAt` tears lose |
| `rake` | skill | `rake.ts` | `rake.ts` | no clock: rake the bed level to the line in at most `strokes` strokes, then set `timbers` billets on fixed glowing spots |
| `peel` | skill | `peel.ts` | `peel.ts` | a row of `ovens`, one peel: set a loaf in each, walk back, pull each while golden; the average grade meets the pass mark |
| `fishing` | skill | `fishing.ts` | `fishing.ts` | wait for the bite, strike in the window, reel inside the tension band |
| `measure` | skill | `measure.ts` | `measure.ts` | pour `doses` to their marks on the scales |
| `bell` | skill | `bell.ts` | `bell.ts` | pull at the top of each swing to ring the hour's strokes; `maxWeak` weak pulls are forgiven |
| `safe` | skill | `safe.ts` | `safe.ts` | turn the dial, feel `wheels` wheels set |
| `cipher` | skill | `cipher.ts` | `cipher.ts` | a telegraph word under a shift; send it in clear |

Paths in the two middle columns are under `packages/shared/src/rules/minigames/` (tests under
`packages/shared/test/minigames/`) and `apps/client/src/view/minigames/` (tests beside the widget).
