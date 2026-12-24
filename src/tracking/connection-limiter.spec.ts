import { ConnectionLimiter } from './connection-limiter.js';

describe('ConnectionLimiter', () => {
  it('refuses above the limit, per address', () => {
    const limiter = new ConnectionLimiter(2);
    expect(limiter.acquire('a')).toBeDefined();
    expect(limiter.acquire('a')).toBeDefined();
    expect(limiter.acquire('a')).toBeUndefined();
    expect(limiter.acquire('b')).toBeDefined();
    expect(limiter.count('a')).toBe(2);
    expect(limiter.count('b')).toBe(1);
  });

  it('frees a slot on release, once', () => {
    const limiter = new ConnectionLimiter(2);
    const release = limiter.acquire('a');
    limiter.acquire('a');
    release?.();
    release?.();
    expect(limiter.count('a')).toBe(1);
    expect(limiter.acquire('a')).toBeDefined();
    expect(limiter.acquire('a')).toBeUndefined();
  });

  it('forgets an address with nothing left', () => {
    const limiter = new ConnectionLimiter(1);
    limiter.acquire('a')?.();
    expect(limiter.size).toBe(0);
  });
});
