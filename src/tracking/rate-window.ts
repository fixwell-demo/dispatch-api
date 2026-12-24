/**
 * At most `max` hits per key in each window that a key's first hit opens. Keys
 * whose window is over are swept, so memory follows the recent clients only.
 */
export class RateWindow {
  private readonly windows = new Map<string, { start: number; hits: number }>();
  private swept: number;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.swept = now();
  }

  /** Counts a hit; false when it is over the limit. */
  hit(key: string): boolean {
    const now = this.now();
    if (now - this.swept >= this.windowMs) this.sweep(now);
    const window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      this.windows.set(key, { start: now, hits: 1 });
      return true;
    }
    window.hits += 1;
    return window.hits <= this.max;
  }

  clear(): void {
    this.windows.clear();
  }

  get size(): number {
    return this.windows.size;
  }

  private sweep(now: number): void {
    this.swept = now;
    for (const [key, { start }] of this.windows) {
      if (now - start >= this.windowMs) this.windows.delete(key);
    }
  }
}
