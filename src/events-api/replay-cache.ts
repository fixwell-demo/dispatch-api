import { MAX_SKEW_SECONDS } from './signature.js';

/**
 * A signature is accepted from 300 s before its timestamp to 300 s after it,
 * whole seconds, so this outlasts any signature of an id already seen.
 */
const TTL_MS = (2 * MAX_SKEW_SECONDS + 1) * 1000;
const MAX_IDS = 10_000;

/**
 * What became of the events received lately, by id. In memory: a restart
 * forgets them.
 */
export class ReplayCache<T> {
  // Insertion order, which with one TTL is also the order of expiry.
  private readonly entries = new Map<string, { expiry: number; value: T }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxIds = MAX_IDS,
  ) {}

  /** The value the id already has; if none, it takes this one. */
  claim(id: string, value: T): T | undefined {
    const now = this.now();
    for (const [old, { expiry }] of this.entries) {
      if (expiry > now) break;
      this.entries.delete(old);
    }
    const known = this.entries.get(id);
    if (known) return known.value;
    const oldest = this.entries.keys().next();
    if (this.entries.size >= this.maxIds && !oldest.done) {
      this.entries.delete(oldest.value);
    }
    this.entries.set(id, { expiry: now + TTL_MS, value });
    return undefined;
  }

  /** Replaces the value of an id still held; its age stays. */
  settle(id: string, value: T): void {
    const entry = this.entries.get(id);
    if (entry) entry.value = value;
  }

  forget(id: string): void {
    this.entries.delete(id);
  }
}
