// BUILDER-OWNED (docs/minigames/README.md): the `dice` widget's own tests. The contract every widget keeps is in
// `stationWidgets.test.ts`, which the builder does not edit.
import { describe, expect, it } from 'vitest';
import balance from '@wdi/content/data/balance.json';
import { generateMinigame, mulberry32, stationOutcome, type MinigameBases } from '@wdi/shared/rules';
import type { DicePublic, DiceReveal } from '@wdi/shared/rules';
import { DiceModel, dieRect } from './dice';
import { ART_W } from './draw';
import type { MiniGameEnd } from './registry';

const bases: MinigameBases = balance.minigames;
const spec = balance.minigames.dice;
const FULL = (1 << spec.dice) - 1;

/** A board and a stand-in for the server: it reads a sent record as `Stations.ts` does and answers the model. */
function table(seed = 4, difficulty = 1) {
  const puzzle = generateMinigame('dice', difficulty, mulberry32(seed), bases);
  const model = new DiceModel(puzzle.public as DicePublic);
  let read: number[] = [];
  const serve = (answer: { moves: number[] } | null): MiniGameEnd | null => {
    if (!answer) return null;
    const { moves } = answer;
    const grows = moves.length > read.length && read.every((m, i) => moves[i] === m);
    const step = grows ? stationOutcome('dice', puzzle.solution, moves) : null;
    if (!step) return null;
    read = moves;
    const end = { done: step.done, won: step.payoutMult > 0, reveal: step.reveal };
    model.told(end);
    return end;
  };
  return { puzzle, model, serve };
}

describe('the dice widget', () => {
  it('lays the stake it was set to and shows the first throw only when the server says so', () => {
    const { model, serve } = table();
    expect(model.phase).toBe('stake');
    expect(model.last).toBeNull();
    model.chooseStake(2);
    expect(model.stakeScrip).toBe(spec.stakes[2]);
    model.chooseStake(99);
    expect(model.stake).toBe(spec.stakes.length - 1);
    const sent = model.throwDice()!;
    expect(sent.moves).toEqual([spec.stakes.length - 1]);
    // Sent, not answered: nothing is shown and nothing more can be sent.
    expect(model.phase).toBe('wait');
    expect(model.last).toBeNull();
    expect(model.throwDice()).toBeNull();
    expect(model.stand()).toBeNull();
    const end = serve(sent)!;
    expect(end.done).toBe(false);
    expect(model.phase).toBe('play');
    expect(model.last!.mine).toHaveLength(spec.dice);
    expect(model.last!.left).toBe(spec.rerolls);
    // The stake cannot be changed once it is laid.
    model.chooseStake(0);
    expect(model.stake).toBe(spec.stakes.length - 1);
  });

  it('keeps the dice tapped, throws the others and tells which ones tumbled', () => {
    const { model, serve } = table(9);
    serve(model.throwDice());
    const first = [...model.last!.mine];
    model.toggle(0);
    model.toggle(2);
    expect(model.held).toBe(0b101);
    model.toggle(2);
    expect(model.held).toBe(0b001);
    expect(model.isHeld(0)).toBe(true);
    const sent = model.throwDice()!;
    expect(sent.moves).toEqual([0, 0b001]);
    const step = stationOutcome('dice', table(9).puzzle.solution, sent.moves)!;
    const end = { done: step.done, won: false, reveal: step.reveal };
    // The dice that were not kept are the ones the board tumbles.
    expect(model.told(end)).toBe(FULL & ~0b001);
    expect(model.last!.mine[0]).toBe(first[0]);
    expect(model.last!.throws).toBe(2);
    // The kept die stays marked for the next throw.
    expect(model.held).toBe(0b001);
    expect(model.houseThrows).toBe(2 + (table().puzzle.public as DicePublic).houseExtra);
  });

  it('stands on the hand as it lies and ends on the last word', () => {
    const { model, serve, puzzle } = table(12);
    serve(model.throwDice());
    const lies = [...model.last!.mine];
    const end = serve(model.stand())!;
    expect(end.done).toBe(true);
    expect(model.phase).toBe('done');
    expect(model.answer().moves).toEqual([0, FULL]);
    const r = model.last!;
    expect(r.mine).toEqual(lies);
    expect(r.house!.length).toBeGreaterThanOrEqual(1);
    expect(r.house!.length).toBeLessThanOrEqual(1 + (puzzle.public as DicePublic).houseExtra);
    expect(['big', 'win', 'push', 'loss']).toContain(r.result);
    // A finished board sends nothing more.
    expect(model.throwDice()).toBeNull();
    expect(model.stand()).toBeNull();
    model.toggle(0);
    expect(model.held).toBe(0);
  });

  it('ends by itself with the last throw, and every record it sends extends the last', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { model, serve } = table(seed, 1 + (seed % 5));
      model.chooseStake(seed % spec.stakes.length);
      let end = serve(model.throwDice())!;
      let sends = 1;
      while (!end.done) {
        if (seed % 3 === 0) model.toggle(seed % spec.dice);
        const sent = seed % 7 === 0 ? model.stand() : model.throwDice();
        // The stand-in refuses a record that does not extend the last, as the server does.
        end = serve(sent)!;
        expect(end, `seed ${seed}`).not.toBeNull();
        sends++;
      }
      expect(sends).toBeLessThanOrEqual(1 + spec.rerolls);
      expect(model.phase).toBe('done');
      expect(model.last!.left).toBe(0);
      expect((model.end!.reveal as DiceReveal).result).toBeTruthy();
    }
  });

  it('throwing with every die kept is a stand', () => {
    const { model, serve } = table(5);
    serve(model.throwDice());
    for (let i = 0; i < spec.dice; i++) model.toggle(i);
    const end = serve(model.throwDice())!;
    expect(end.done).toBe(true);
    expect(model.last!.throws).toBe(1);
  });

  it('forgets a record that got no word back, and shows no die it was not told', () => {
    const { model, serve } = table();
    model.chooseStake(2);
    model.throwDice();
    expect(model.phase).toBe('wait');
    model.unlock();
    expect(model.phase).toBe('stake');
    expect(model.last).toBeNull();
    // A smaller stake can be laid in its place.
    model.chooseStake(0);
    serve(model.throwDice());
    expect(model.answer().moves).toEqual([0]);
    // Once the stake is laid a record is never forgotten: the controls wait for the server's word.
    model.throwDice();
    model.unlock();
    expect(model.phase).toBe('wait');
    serve({ moves: model.answer().moves });
    expect(model.phase).not.toBe('wait');
    // A last word with nothing in it (the board ran out of time) ends the board and shows no house.
    model.told({ done: true, won: false });
    expect(model.phase).toBe('done');
    expect(model.last!.house).toBeUndefined();
  });

  it("reads a late word against the stake it sent, so the next record still extends the server's", () => {
    const { model, puzzle } = table(3);
    const sent = model.throwDice()!;
    model.unlock();
    // The word for the stake arrives after the controls were freed.
    const step = stationOutcome('dice', puzzle.solution, sent.moves)!;
    model.told({ done: false, won: false, reveal: step.reveal });
    expect(model.phase).toBe('play');
    expect(model.stand()!.moves).toEqual([0, FULL]);
  });

  it('moves the mark along the stakes, then along the dice', () => {
    const { model, serve } = table();
    model.step(1);
    expect(model.stake).toBe(1);
    model.step(-5);
    expect(model.stake).toBe(0);
    serve(model.throwDice());
    model.step(-1);
    expect(model.cursor).toBe(spec.dice - 1);
    model.step(1);
    expect(model.cursor).toBe(0);
    model.toggle(model.cursor);
    expect(model.held).toBe(1);
    model.toggle(spec.dice);
    expect(model.held).toBe(1);
  });

  it('lays the dice inside the stage with a thumb of room each', () => {
    for (const n of [1, 3, 5]) {
      const rects = Array.from({ length: n }, (_, i) => dieRect(i, n));
      expect(rects[0]!.x).toBeGreaterThanOrEqual(0);
      expect(rects[n - 1]!.x + rects[n - 1]!.w).toBeLessThanOrEqual(ART_W);
      for (let i = 1; i < n; i++)
        expect(rects[i]!.x).toBeGreaterThanOrEqual(rects[i - 1]!.x + rects[i - 1]!.w);
    }
    // Three dice: each 28 art pixels, 60 CSS pixels on a phone that shows the stage 340 wide.
    expect(dieRect(0, 3).w).toBe(28);
  });
});
