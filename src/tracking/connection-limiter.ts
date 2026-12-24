/** How many connections each client address holds at once. */
export class ConnectionLimiter {
  private readonly counts = new Map<string, number>();

  constructor(readonly max: number) {}

  /**
   * Takes a slot and returns what gives it back, which is safe to call twice;
   * undefined when the address has none left.
   */
  acquire(address: string): (() => void) | undefined {
    const count = this.count(address);
    if (count >= this.max) return undefined;
    this.counts.set(address, count + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const left = this.count(address) - 1;
      if (left > 0) this.counts.set(address, left);
      else this.counts.delete(address);
    };
  }

  count(address: string): number {
    return this.counts.get(address) ?? 0;
  }

  /** Addresses with a connection. */
  get size(): number {
    return this.counts.size;
  }
}
