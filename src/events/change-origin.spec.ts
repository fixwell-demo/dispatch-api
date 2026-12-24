import { changedBy, currentOrigin } from './change-origin.js';

describe('change origin', () => {
  it('is the API unless told otherwise', () => {
    expect(currentOrigin()).toBe('api');
  });

  it('is what the effect runs as, in what it awaits too', async () => {
    const seen = await changedBy('simulator', async () => {
      await Promise.resolve();
      return currentOrigin();
    });
    expect(seen).toBe('simulator');
    expect(currentOrigin()).toBe('api');
  });

  it('does not stick to a context that outlives the effect', async () => {
    let later: () => string = () => '';
    await changedBy('event', async () => {
      const { AsyncResource } = await import('node:async_hooks');
      later = AsyncResource.bind(() => currentOrigin());
    });
    expect(later()).toBe('api');
  });
});
