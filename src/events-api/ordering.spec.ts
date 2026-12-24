import { EventOrdering } from './ordering.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('EventOrdering', () => {
  it('runs the work of one key one at a time, failures included', async () => {
    const ordering = new EventOrdering();
    const seen: string[] = [];
    const work = (name: string, ms: number) => async () => {
      seen.push(`${name} starts`);
      await pause(ms);
      seen.push(`${name} ends`);
      if (name === 'a') throw new Error('broken');
      return name;
    };
    const first = ordering.inTurn('k', work('a', 20));
    const second = ordering.inTurn('k', work('b', 1));
    const other = ordering.inTurn('other', work('c', 1));
    await expect(first).rejects.toThrow('broken');
    await expect(second).resolves.toBe('b');
    await expect(other).resolves.toBe('c');
    expect(seen).toEqual([
      'a starts',
      'c starts',
      'c ends',
      'a ends',
      'b starts',
      'b ends',
    ]);
  });

  it('remembers the last one applied, the longest unwritten dropped', () => {
    const ordering = new EventOrdering(2);
    ordering.record('a', 1, 'j1');
    ordering.record('b', 2, 'j2');
    ordering.record('a', 3, 'j1');
    ordering.record('c', 4, 'j3');
    expect(ordering.last('a')).toEqual({ at: 3, jobId: 'j1' });
    expect(ordering.last('b')).toBeUndefined();
    expect(ordering.last('c')).toEqual({ at: 4, jobId: 'j3' });
  });

  it('forgets the jobs of one company', () => {
    const ordering = new EventOrdering();
    ordering.record('c1 FW-1', 1, 'j1');
    ordering.record('c1 FW-2', 2, 'j2');
    ordering.record('c10 FW-1', 3, 'j3');
    ordering.forget('c1');
    expect(ordering.last('c1 FW-1')).toBeUndefined();
    expect(ordering.last('c1 FW-2')).toBeUndefined();
    expect(ordering.last('c10 FW-1')).toEqual({ at: 3, jobId: 'j3' });
  });
});
