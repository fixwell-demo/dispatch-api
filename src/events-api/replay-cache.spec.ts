import { ReplayCache } from './replay-cache.js';

describe('ReplayCache', () => {
  let now = 0;
  const cache = (max?: number) => new ReplayCache<number>(() => now, max);

  beforeEach(() => {
    now = 0;
  });

  it('keeps the first value of an id', () => {
    const seen = cache();
    expect(seen.claim('a', 1)).toBeUndefined();
    expect(seen.claim('a', 2)).toBe(1);
    expect(seen.claim('b', 3)).toBeUndefined();
  });

  it('lets the value be replaced, the age of the id unchanged', () => {
    const seen = cache();
    seen.claim('a', 1);
    now = 300_000;
    seen.settle('a', 2);
    expect(seen.claim('a', 3)).toBe(2);
    now = 601_000;
    expect(seen.claim('a', 4)).toBeUndefined();
  });

  it('does not bring back an id by settling it', () => {
    const seen = cache();
    seen.settle('a', 1);
    expect(seen.claim('a', 2)).toBeUndefined();
  });

  // A signature can be accepted from 300 s before its timestamp to 300 s after.
  it('keeps it as long as a signature can be accepted, then drops it', () => {
    const seen = cache();
    seen.claim('a', 1);
    now = 600_999;
    expect(seen.claim('a', 2)).toBe(1);
    now = 601_000;
    expect(seen.claim('a', 3)).toBeUndefined();
  });

  it('can forget', () => {
    const seen = cache();
    seen.claim('a', 1);
    seen.forget('a');
    expect(seen.claim('a', 2)).toBeUndefined();
  });

  it('drops the oldest when full', () => {
    const seen = cache(2);
    seen.claim('a', 1);
    seen.claim('b', 2);
    seen.claim('c', 3);
    expect(seen.claim('b', 0)).toBe(2);
    expect(seen.claim('c', 0)).toBe(3);
    expect(seen.claim('a', 0)).toBeUndefined();
  });
});
