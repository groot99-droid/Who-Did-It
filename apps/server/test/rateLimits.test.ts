// R13.1 (A630, GDD 3.35 "Anti-cheat"): `RATE_LIMITS` is enforced where commands are queued.
import { describe, expect, it } from 'vitest';
import { C2S, RATE_BURST_S, RATE_LIMITS } from '@wdi/shared';
import { CommandQueue } from '../src/sim/Commands';

const seat = (sessionId: string) => ({ sessionId });

describe('the command queue holds each message type to its rate', () => {
  it('drops a flood of minigame.result past its rate and counts the drops by seat', () => {
    let ms = 0;
    const q = new CommandQueue(() => ms);
    const rate = RATE_LIMITS['minigame.result']!;
    const burst = rate * RATE_BURST_S;
    for (let i = 0; i < 50; i++) q.push(seat('a'), C2S.minigameResult, { i });
    expect(q.drain()).toHaveLength(burst);
    expect(q.dropped.get('a')).toBe(50 - burst);
    ms += 1000; // a second later, one second's worth more
    for (let i = 0; i < 50; i++) q.push(seat('a'), C2S.minigameResult, { i });
    expect(q.drain()).toHaveLength(rate);
  });

  it('keeps seats and types apart', () => {
    const q = new CommandQueue(() => 0);
    const rate = RATE_LIMITS['act.hold']! * RATE_BURST_S;
    for (let i = 0; i < rate; i++) {
      q.push(seat('a'), C2S.hold, {});
      q.push(seat('b'), C2S.hold, {});
      q.push(seat('a'), C2S.interact, {});
    }
    expect(q.drain()).toHaveLength(3 * rate);
    expect(q.dropped.size).toBe(0);
  });

  it('passes a steady sender at its rate', () => {
    let ms = 0;
    const q = new CommandQueue(() => ms);
    const rate = RATE_LIMITS['act.hold']!;
    for (let i = 0; i < 10 * rate; i++) {
      q.push(seat('a'), C2S.hold, {});
      ms += 1000 / rate;
    }
    expect(q.drain()).toHaveLength(10 * rate);
  });

  it('keeps only the newest input.move, however many arrive', () => {
    const q = new CommandQueue(() => 0);
    for (let i = 0; i < 100; i++) q.push(seat('a'), C2S.move, { i });
    expect(q.takeMoves().get('a')).toEqual({ i: 99 });
    expect(q.dropped.size).toBe(0);
  });
});
