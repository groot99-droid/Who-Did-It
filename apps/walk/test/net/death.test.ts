import { describe, expect, it } from 'vitest';
import { deathKind, deathView, lineCause } from '../../src/net/death';

const names = new Map([
  ['s1', 'Ada'],
  ['s2', 'Bram'],
]);

describe('your own death', () => {
  it('makes a ghost who sees every role, by name', () => {
    const m = { sceneId: 'overworld', cause: 'knife' as const, roles: { s2: 'baker', s1: 'detective' } };
    expect(deathKind(m)).toBe('ghost');
    const v = deathView(m, names, 'HollowMere');
    expect(v.title).toBe('You are a ghost');
    expect(v.roles).toEqual([
      ['Ada', 'Detective'],
      ['Bram', 'Baker'],
    ]);
  });

  it('puts a death with no roles on the line, saying how and where', () => {
    const m = { sceneId: 'forest', cause: 'wolf' as const, roles: {} };
    expect(deathKind(m)).toBe('line');
    const v = deathView(m, names, 'the Forest');
    expect(v.title).toBe('On the line');
    expect(v.lines[0]).toBe('A wolf took you in the Forest.');
    expect(v.roles).toEqual([]);
  });

  it("names no role to the martyr's shade", () => {
    const m = { sceneId: 'overworld', cause: 'knife' as const, roles: { s1: 'detective' }, shade: true };
    expect(deathKind(m)).toBe('shade');
    expect(deathView(m, names, 'x').roles).toEqual([]);
  });

  it('falls back to the plain line', () => {
    expect(lineCause('knife', 'HollowMere')).toBe('You fell by day.');
    expect(lineCause('shot', undefined)).toBe('You fell by day.');
  });
});
