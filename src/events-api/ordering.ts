const MAX_KEYS = 10_000;

/**
 * Keeps the events about one job in order: they take turns, and the time of the
 * last one applied is remembered. In memory: a restart or a reseed forgets it.
 */
export class EventOrdering {
  private readonly turns = new Map<string, Promise<unknown>>();
  // Re-inserted on each write, so the first is the one written longest ago.
  private readonly applied = new Map<string, { at: number; jobId: string }>();

  constructor(private readonly maxKeys = MAX_KEYS) {}

  /** Runs `work` once everything queued before it for this key has ended. */
  inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const run = (this.turns.get(key) ?? Promise.resolve()).then(work);
    const ended = run.then(
      () => undefined,
      () => undefined,
    );
    this.turns.set(key, ended);
    void ended.then(() => {
      if (this.turns.get(key) === ended) this.turns.delete(key);
    });
    return run;
  }

  last(key: string): { at: number; jobId: string } | undefined {
    return this.applied.get(key);
  }

  /** Drops what was applied for the keys of this scope, `"<scope> ..."`. */
  forget(scope: string): void {
    for (const key of this.applied.keys()) {
      if (key.startsWith(`${scope} `)) this.applied.delete(key);
    }
  }

  record(key: string, at: number, jobId: string): void {
    this.applied.delete(key);
    const oldest = this.applied.keys().next();
    if (this.applied.size >= this.maxKeys && !oldest.done) {
      this.applied.delete(oldest.value);
    }
    this.applied.set(key, { at, jobId });
  }
}
