import { jest } from '@jest/globals';
import { closeWithGrace } from './close-with-grace.js';

describe('closeWithGrace', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('terminates what is left after the grace time', async () => {
    let finish = () => {};
    const terminate = jest.fn(() => finish());
    const closed = closeWithGrace(
      () => new Promise<void>((resolve) => (finish = resolve)),
      terminate,
      2000,
    );
    await jest.advanceTimersByTimeAsync(1999);
    expect(terminate).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await closed;
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('terminates nothing and leaves no timer after a prompt close', async () => {
    const terminate = jest.fn<() => void>();
    await closeWithGrace(async () => {}, terminate, 2000);
    expect(jest.getTimerCount()).toBe(0);
    expect(terminate).not.toHaveBeenCalled();
  });

  it('clears the timer when closing fails', async () => {
    const failing = () => Promise.reject(new Error('broken'));
    await expect(closeWithGrace(failing, () => {}, 2000)).rejects.toThrow();
    expect(jest.getTimerCount()).toBe(0);
  });
});
