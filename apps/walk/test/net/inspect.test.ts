import { describe, expect, it } from 'vitest';
import { promptWords } from '../../src/net/act';
import { INSPECT_REACH_PX, inspectLine, inspectLines, lookName, noticedLine } from '../../src/net/inspect';

describe('the inspect card', () => {
  it('names the look and lists the signs, health and purse', () => {
    const l = inspectLines({
      targetId: 'h1',
      lookId: 'baker',
      signs: ['inspect.sign.bloody', 'inspect.sign.unknownToThisBuild'],
      health: 'bruised',
      purse: 'heavy',
      light: true,
    });
    expect(l.title).toBe('The Baker');
    expect(l.signs).toEqual(['Blood on their clothes']);
    expect(l.facts).toEqual(['Bruised', 'A heavy purse', 'Carries a lit light']);
  });

  it('says there is no sign when none is readable', () => {
    const l = inspectLines({
      targetId: 'h',
      lookId: 'baker',
      signs: [],
      health: 'unhurt',
      purse: 'unknown',
      light: false,
    });
    expect(l.signs).toEqual(['No sign of trouble']);
    expect(l.facts).toEqual(['Unhurt', 'You cannot tell their purse']);
  });

  it('tells you who looked you over, or that someone did', () => {
    expect(noticedLine('baker')).toBe('The Baker looked you over');
    expect(noticedLine('nobody')).toBe('Someone looked you over');
    expect(lookName('nobody')).toBe('');
  });

  it('reads a hunch and refuses an unknown id', () => {
    expect(inspectLine('inspect.hunch.pockets')).toBe('Their glance went to your pockets.');
    expect(inspectLine('toString')).toBeNull();
  });

  it('prompts an inspect, in the server reach', () => {
    expect(promptWords({ kind: 'seat', id: 'h', x: 0, y: 0 })).toBe('E · Inspect');
    expect(INSPECT_REACH_PX).toBe(96);
  });
});
