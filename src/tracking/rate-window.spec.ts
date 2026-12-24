import { RateWindow } from './rate-window.js';

describe('RateWindow', () => {
  let now: number;
  let window: RateWindow;

  beforeEach(() => {
    now = 1_000_000;
    window = new RateWindow(2, 10_000, () => now);
  });

  it('allows the limit per key and window', () => {
    expect([window.hit('a'), window.hit('a'), window.hit('a')]).toEqual([
      true,
      true,
      false,
    ]);
    expect(window.hit('b')).toBe(true);
    now += 9999;
    expect(window.hit('a')).toBe(false);
    now += 1;
    expect(window.hit('a')).toBe(true);
  });

  it('sweeps the keys whose window is over', () => {
    for (let i = 0; i < 100; i++) window.hit(`client ${i}`);
    expect(window.size).toBe(100);
    now += 10_000;
    window.hit('another');
    expect(window.size).toBe(1);
  });

  it('forgets everything when cleared', () => {
    window.hit('a');
    window.hit('a');
    window.clear();
    expect(window.hit('a')).toBe(true);
  });
});
